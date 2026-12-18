// Real-time voice brain: Gemini Live over a raw BidiGenerateContent WebSocket,
// mic in at 16 kHz PCM, audio out at 24 kHz PCM. Raw protocol (no SDK) so every close code/reason surfaces.
import { MicCapture, PcmPlayer, int16ToBase64 } from './audio'
import type { VoiceConfig, VoiceState, VoiceStatus } from '@shared/types'
import { LIVE_WS_URL, liveCloseText, liveRetryable } from '@shared/providers'
import { ThinkingHum } from './thinkingHum'
import { detectLanguage, languageNote, type Lang } from '@shared/language'

interface LiveServerMessage {
  setupComplete?: object
  serverContent?: {
    interrupted?: boolean
    turnComplete?: boolean
    generationComplete?: boolean
    modelTurn?: { parts?: { inlineData?: { data?: string; mimeType?: string }; text?: string }[] }
    inputTranscription?: { text?: string }
    outputTranscription?: { text?: string }
    groundingMetadata?: { groundingChunks?: { web?: { uri?: string; title?: string } }[]; webSearchQueries?: string[] }
  }
  toolCall?: { functionCalls?: { id?: string; name?: string; args?: Record<string, unknown> }[] }
  goAway?: object
}

const SETUP_TIMEOUT = 12_000
/** Alexa only listens for a few seconds: every line to her must fit in that window. */
export const ALEXA_BREVITY =
  'While talking to Alexa: each line you say to her must take about 3-5 seconds (under 12 words), start with "Alexa," and be one crisp, direct request in English (or Hindi if asked). No greetings, filler or explanations to Alexa. When you speak to the user again, talk normally.'
const decoder = new TextDecoder()

const IDLE_MS = 90_000

export interface LiveVoiceEvents {
  state(s: VoiceState): void
  mood(mood: string, intensity: number): void
  transcript(from: 'user' | 'luna', text: string, final: boolean): void
  userSpeech(): void
  error(msg: string): void
  /** Google Search grounding was used for this answer */
  sources?(list: { title: string; uri: string }[], queries: string[]): void
}

export class LiveVoice {
  status: VoiceStatus = 'off'
  bridge = { on: false, turns: 0, max: 4 }
  interview = false
  wake: VoiceState['wake'] = 'off'
  readonly player = new PcmPlayer()
  readonly hum = new ThinkingHum()
  /** the user said something (or a tool is running) and Luna has not started answering yet */
  private awaiting = false
  /** latest mic loudness (RMS), read by the pet's audio wave */
  micLevel = 0
  /** Google Search grounding collected over the current turn, reported once at its end */
  private grounding = { sources: new Map<string, { title: string; uri: string }>(), queries: new Set<string>() }
  /** extra tool handlers living in the renderer (diagram, vision...) */
  localTools: Record<string, (args: Record<string, unknown>) => Promise<Record<string, unknown>>> = {}

  private ws: WebSocket | null = null
  model = ''
  private mic = new MicCapture()
  private lastActivity = 0
  private idleTimer = 0
  private userText = ''
  /** language of the user's latest words, carried into every tool result */
  private lang: Lang | null = null
  private lunaText = ''
  private loudFrames = 0
  private connecting: Promise<void> | null = null
  private closing = false
  private detail = ''

  constructor(private ev: LiveVoiceEvents) {}

  private setStatus(s: VoiceStatus, detail = ''): void {
    this.status = s
    this.detail = detail
    this.emitState()
  }

  emitState(): void {
    this.ev.state({ status: this.status, bridge: this.bridge.on, interview: this.interview, wake: this.wake, detail: this.detail, model: this.model })
  }

  get live(): boolean {
    return this.status === 'listening' || this.status === 'speaking'
  }

  async start(reason: 'wake' | 'hotkey' | 'click' | 'text', firstText?: string): Promise<void> {
    if (this.live) {
      if (firstText) this.sendText(firstText)
      return
    }
    if (this.connecting) return this.connecting
    this.connecting = this.connect(reason, firstText).finally(() => {
      this.connecting = null
    })
    return this.connecting
  }

  private async connect(reason: string, firstText?: string): Promise<void> {
    this.setStatus('connecting')
    const cfg = (await window.luna.getVoiceConfig()) as VoiceConfig | { error: string }
    if ('error' in cfg) {
      this.setStatus('error', cfg.error)
      this.ev.error(cfg.error)
      return
    }
    this.bridge.max = cfg.alexaMaxTurns
    this.closing = false
    const setup = {
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: cfg.voice } } }
      },
      systemInstruction: { parts: [{ text: cfg.systemInstruction }] },
      tools: cfg.tools,
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      contextWindowCompression: { slidingWindow: {} }
    }
    let lastErr = 'no Live model available'
    for (const model of cfg.models?.length ? cfg.models : [cfg.model]) {
      const r = await this.open(cfg.apiKey, model, setup)
      if (r.ok) {
        this.model = model
        break
      }
      lastErr = liveCloseText(r.code, r.reason)
      console.warn(`[voice] ${model}: ${lastErr}`)
      if (this.closing || !liveRetryable(r.code, r.reason)) break
    }
    if (!this.ws) {
      if (this.closing) return this.setStatus('off')
      this.setStatus('error', lastErr)
      this.ev.error(`Gemini Live: ${lastErr}`)
      return
    }
    if (this.closing) {
      this.ws.close(1000)
      this.ws = null
      return this.setStatus('off')
    }

    this.mic.onChunk = (c) => this.onMic(c.pcm, c.rms)
    try {
      await this.mic.start()
    } catch (e) {
      this.ev.error(`Microphone unavailable: ${(e as Error).message}`)
    }
    this.touch()
    this.setStatus('listening')
    window.clearInterval(this.idleTimer)
    this.idleTimer = window.setInterval(() => {
      if (this.live && !this.player.playing && Date.now() - this.lastActivity > IDLE_MS) {
        this.stop()
        window.luna.voiceIdle()
      }
    }, 5000)

    if (reason === 'wake') {
      this.sendText(
        '[System] The user just said "Hey Luna". Greet them in one short, natural, varied sentence (time of day, something you remember, or a playful remark), then listen. Never reuse an earlier greeting.'
      )
    }
    if (firstText) this.sendText(firstText)
  }

  /** Opens the socket and resolves once setupComplete arrives (or with the close code/reason). */
  private open(apiKey: string, model: string, setup: Record<string, unknown>): Promise<{ ok: boolean; code: number; reason: string }> {
    return new Promise((resolve) => {
      const ws = new WebSocket(`${LIVE_WS_URL}?key=${encodeURIComponent(apiKey)}`)
      ws.binaryType = 'arraybuffer'
      let settled = false
      const settle = (r: { ok: boolean; code: number; reason: string }): void => {
        if (settled) return
        settled = true
        window.clearTimeout(timer)
        resolve(r)
      }
      const timer = window.setTimeout(() => {
        settle({ ok: false, code: 0, reason: `no setupComplete within ${SETUP_TIMEOUT / 1000}s` })
        ws.close()
      }, SETUP_TIMEOUT)
      ws.onopen = () => ws.send(JSON.stringify({ setup: { ...setup, model: `models/${model}` } }))
      ws.onmessage = (e: MessageEvent) => {
        let m: LiveServerMessage
        try {
          m = JSON.parse(typeof e.data === 'string' ? e.data : decoder.decode(e.data as ArrayBuffer))
        } catch {
          return
        }
        if (!settled) {
          if (m.setupComplete) {
            this.ws = ws
            settle({ ok: true, code: 0, reason: '' })
          }
          return
        }
        if (this.ws === ws) this.onMessage(m)
      }
      ws.onclose = (e: CloseEvent) => {
        if (!settled) return settle({ ok: false, code: e.code, reason: e.reason })
        if (this.ws !== ws) return
        const unexpected = !this.closing
        this.teardown()
        if (unexpected && e.code !== 1000) {
          const msg = liveCloseText(e.code, e.reason)
          console.warn('[voice] closed:', msg)
          this.ev.error(`Gemini Live closed: ${msg}`)
          this.setStatus('error', msg)
        }
      }
    })
  }

  private wsSend(msg: Record<string, unknown>): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg))
  }

  /** Clears a stale error (e.g. after a new key is saved) so the next talk starts fresh. */
  clearError(): void {
    if (this.status === 'error') this.setStatus('off')
  }

  private touch(): void {
    this.lastActivity = Date.now()
  }

  private onMic(pcm: Int16Array, rms: number): void {
    this.micLevel = rms
    if (!this.ws) return
    const playing = this.player.playing
    // Alexa bridge runs half-duplex so Luna never hears her own voice as Alexa's reply
    if (this.bridge.on && playing) return
    // local barge-in: clearly loud speech while Luna talks cuts her audio instantly
    if (playing && !this.bridge.on) {
      this.loudFrames = rms > 0.06 ? this.loudFrames + 1 : 0
      if (this.loudFrames >= 2) {
        this.player.stop()
        this.loudFrames = 0
        this.ev.userSpeech()
      }
    }
    if (rms > 0.02) this.touch()
    // thinking hum: the user stopped talking and no answer audio yet; their voice cancels it
    if (this.awaiting && !playing) {
      if (rms > 0.035) this.hum.end()
      else this.hum.begin()
    }
    this.wsSend({ realtimeInput: { audio: { data: int16ToBase64(pcm), mimeType: 'audio/pcm;rate=16000' } } })
  }

  sendText(text: string): void {
    if (!this.ws) return
    this.touch()
    this.wsSend({ clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true } })
  }

  /** Send a JPEG frame (screen watch / read screen). */
  sendImage(base64Jpeg: string): void {
    this.wsSend({ realtimeInput: { video: { data: base64Jpeg, mimeType: 'image/jpeg' } } })
  }

  private onMessage(m: LiveServerMessage): void {
    const sc = m.serverContent
    if (sc) {
      const g = sc.groundingMetadata
      for (const c of g?.groundingChunks ?? []) if (c.web?.uri) this.grounding.sources.set(c.web.title || c.web.uri, { title: c.web.title ?? '', uri: c.web.uri })
      for (const q of g?.webSearchQueries ?? []) this.grounding.queries.add(q)
      if (sc.interrupted) {
        this.awaiting = false
        this.hum.end()
        this.player.stop()
        this.ev.userSpeech()
      }
      for (const part of sc.modelTurn?.parts ?? []) {
        const d = part.inlineData
        if (d?.data && d.mimeType?.startsWith('audio/')) {
          if (this.awaiting || this.hum.active) {
            this.awaiting = false
            this.hum.end()
          }
          this.player.enqueue(d.data)
          if (this.status !== 'speaking') this.setStatus('speaking')
          this.touch()
        }
      }
      if (sc.inputTranscription?.text) {
        this.awaiting = true
        this.userText += sc.inputTranscription.text
        this.ev.transcript('user', this.userText, false)
        this.touch()
      }
      if (sc.outputTranscription?.text) {
        this.lunaText += sc.outputTranscription.text
        this.ev.transcript('luna', this.lunaText, false)
      }
      if (sc.turnComplete || sc.generationComplete) this.flushTurn()
      if (sc.turnComplete) {
        this.awaiting = false
        this.hum.end()
        if (this.grounding.sources.size || this.grounding.queries.size) {
          this.ev.sources?.([...this.grounding.sources.values()], [...this.grounding.queries])
          this.grounding = { sources: new Map(), queries: new Set() }
        }
      }
      if (sc.turnComplete) {
        window.setTimeout(() => {
          if (this.status === 'speaking' && !this.player.playing) this.setStatus('listening')
        }, 300)
        if (this.bridge.on) {
          this.bridge.turns++
          if (this.bridge.turns >= this.bridge.max) {
            this.bridge.on = false
            this.emitState()
            this.sendText(
              `[System] Alexa bridge limit of ${this.bridge.max} turns reached. Stop addressing Alexa now and briefly tell the user what happened.`
            )
          }
        }
      }
    }
    if (m.toolCall?.functionCalls?.length) void this.onToolCalls(m.toolCall.functionCalls)
    if (m.goAway) this.ev.error('Gemini Live session ending soon (server limit); it will reconnect on next talk.')
  }

  private flushTurn(): void {
    if (this.userText.trim()) {
      this.lang = detectLanguage(this.userText) ?? this.lang
      this.ev.transcript('user', this.userText.trim(), true)
      window.luna.addTurn('user', this.userText.trim())
    }
    if (this.lunaText.trim()) {
      this.ev.transcript('luna', this.lunaText.trim(), true)
      window.luna.addTurn('luna', this.lunaText.trim())
    }
    this.userText = ''
    this.lunaText = ''
  }

  private async onToolCalls(calls: { id?: string; name?: string; args?: Record<string, unknown> }[]): Promise<void> {
    // mood changes are instant; anything else is a real wait worth humming through
    if (calls.some((c) => c.name !== 'set_pet_mood')) {
      this.awaiting = true
      this.hum.begin()
    }
    const responses = await Promise.all(
      calls.map(async (c) => {
        const name = c.name ?? ''
        const args = c.args ?? {}
        let response: Record<string, unknown>
        try {
          response = await this.runTool(name, args)
        } catch (e) {
          response = { ok: false, error: (e as Error).message }
        }
        if (name !== 'set_pet_mood' && !this.bridge.on) response = { ...response, reply_language: languageNote(detectLanguage(this.userText) ?? this.lang) }
        return { id: c.id, name, response }
      })
    )
    this.wsSend({ toolResponse: { functionResponses: responses } })
  }

  private async runTool(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    switch (name) {
      case 'set_pet_mood':
        this.ev.mood(String(args.mood ?? 'happy'), Number(args.intensity ?? 0.6))
        return { ok: true }
      case 'start_alexa_bridge':
        this.bridge = { on: true, turns: 0, max: this.bridge.max }
        this.emitState()
        return {
          ok: true,
          instruction: `Bridge active (max ${this.bridge.max} turns). Say out loud now: "Alexa, ${String(args.request ?? '')}"${args.language === 'hindi' ? ' in Hindi' : ''}. Then stay silent and listen to Alexa. Reply to Alexa only if needed. ${ALEXA_BREVITY}`
        }
      case 'end_alexa_bridge':
        this.setBridge(false)
        return { ok: true }
      case 'start_mock_interview':
        this.interview = true
        this.emitState()
        break
      case 'end_mock_interview':
        this.interview = false
        this.emitState()
        break
    }
    if (this.localTools[name]) return this.localTools[name](args)
    return (await window.luna.runTool(name, args)) as Record<string, unknown>
  }

  setBridge(on: boolean): void {
    this.bridge = { on, turns: 0, max: this.bridge.max }
    this.emitState()
    if (on) this.note(`[System] Alexa bridge on. ${ALEXA_BREVITY}`)
  }

  /** Adds context to the live session without asking for a reply (style changes, bridge rules). */
  note(text: string): void {
    this.wsSend({ clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: false } })
  }

  private teardown(): void {
    this.awaiting = false
    this.hum.end()
    window.clearInterval(this.idleTimer)
    this.mic.stop()
    this.player.stop()
    this.flushTurn()
    this.ws = null
    this.bridge.on = false
    if (this.status !== 'error') this.setStatus('off')
    else this.emitState()
  }

  /** Reopen the session so a new voice/model applies to the very next sentence. */
  async reconnect(note?: string): Promise<void> {
    if (!this.live && this.status !== 'connecting') return
    if (this.connecting) await this.connecting
    this.stop()
    await this.start('click', note)
  }

  stop(): void {
    this.closing = true
    const ws = this.ws
    this.teardown()
    try {
      ws?.close(1000)
    } catch {
      // ignore
    }
    this.setStatus('off')
  }
}
