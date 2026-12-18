// Real-time voice brain: Gemini Live over a raw BidiGenerateContent WebSocket,
// mic in at 16 kHz PCM, audio out at 24 kHz PCM. Raw protocol (no SDK) so every close code/reason surfaces.
import { MicCapture, PcmPlayer, int16ToBase64 } from './audio'
import type { VoiceConfig, VoiceState, VoiceStatus } from '@shared/types'
import { LIVE_WS_URL, liveCloseText, liveRetryable } from '@shared/providers'
import { ThinkingHum } from './thinkingHum'
import { detectLanguage, languageNote, type Lang } from '@shared/language'
import { Cooldown, SpeechGate, UtteranceCutter, isQuotaClose } from '@shared/voiceQuota'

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

/** silence (no user speech, no Luna audio, no pending tool) before the socket closes: idle audio costs quota */
const IDLE_MS = 25_000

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
  /** reconnect backoff after 429 / 1011: no retry storms */
  readonly cooldown = new Cooldown()
  /** only speech (plus pre-roll and a short tail) is streamed, never silence */
  private gate = new SpeechGate<Int16Array>()
  /** quota fallback: local mic cutting, transcription, text brain, neural / system voice */
  fallback = false
  private cutter = new UtteranceCutter()
  private fbBusy = false
  private sessionStart = 0
  /** live = Gemini Live native audio; groq = Whisper + text brain + read-aloud voice */
  engine: 'live' | 'groq' = 'live'
  /** offline speech-to-text (Vosk), used in fallback when there is no Groq key */
  transcribeLocal: ((pcm: Int16Array) => Promise<string>) | null = null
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

  /** Quota spent: start (or extend) the cooldown, tell main, never retry right away. */
  private quotaHit(code: number): string {
    const until = this.cooldown.hit()
    window.luna.voiceQuota(until)
    return `Gemini Live quota hit (code ${code || 429}). Local voice now; Live retries after ${this.cooldown.left()}s.`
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
    // Groq engine: Whisper -> active text brain -> chosen read-aloud voice, no Gemini Live at all
    if (this.engine === 'groq') {
      this.enterFallback('')
      if (firstText) void this.fallbackTurn(firstText)
      return
    }
    if (this.cooldown.active()) {
      this.enterFallback(`Gemini Live cooling down (${this.cooldown.left()}s). Local voice mode.`)
      if (firstText) void this.fallbackTurn(firstText)
      return
    }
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
    let quota = 0
    for (const model of cfg.models?.length ? cfg.models : [cfg.model]) {
      const r = await this.open(cfg.apiKey, model, setup)
      if (r.ok) {
        this.model = model
        break
      }
      lastErr = liveCloseText(r.code, r.reason)
      console.warn(`[voice] ${model}: ${lastErr}`)
      // a spent quota is shared by every Live model: trying the next one is just another 429
      if (isQuotaClose(r.code, r.reason)) {
        quota = r.code || 429
        break
      }
      if (this.closing || !liveRetryable(r.code, r.reason)) break
    }
    if (!this.ws) {
      if (this.closing) return this.setStatus('off')
      if (quota) {
        this.enterFallback(this.quotaHit(quota))
        if (firstText) void this.fallbackTurn(firstText)
        return
      }
      this.setStatus('error', lastErr)
      this.ev.error(`Gemini Live: ${lastErr}`)
      return
    }
    if (this.closing) {
      this.ws.close(1000)
      this.ws = null
      return this.setStatus('off')
    }

    this.sessionStart = Date.now()
    this.gate.reset()
    await this.startMic()
    this.touch()
    this.setStatus('listening')
    this.startIdleTimer()

    if (reason === 'wake') {
      this.sendText(
        '[System] The user just said "Hey Luna". Greet them in one short, natural, varied sentence (time of day, something you remember, or a playful remark), then listen. Never reuse an earlier greeting.'
      )
    }
    if (firstText) this.sendText(firstText)
  }

  private async startMic(): Promise<void> {
    this.mic.onChunk = (c) => this.onMic(c.pcm, c.rms)
    if (this.mic.active) return
    try {
      await this.mic.start()
    } catch (e) {
      this.ev.error(`Microphone unavailable: ${(e as Error).message}`)
    }
  }

  /** 25 s with nobody talking: close the session and hand the mic back to the wake word. */
  private startIdleTimer(): void {
    window.clearInterval(this.idleTimer)
    this.idleTimer = window.setInterval(() => {
      if (!this.live || this.player.playing || this.awaiting || this.fbBusy || this.gate.open || this.cutter.active) return
      if (Date.now() - this.lastActivity > IDLE_MS) {
        this.stop()
        window.luna.voiceIdle()
      }
    }, 1000)
  }

  // ---------- quota fallback: local mic -> transcription -> text brain -> neural / system voice ----------

  private enterFallback(why: string): void {
    if (why) console.warn('[voice]', why)
    this.fallback = true
    this.cutter.reset()
    void this.startMic()
    this.touch()
    this.setStatus('listening', why)
    this.startIdleTimer()
  }

  private async fallbackHear(pcm: Int16Array): Promise<void> {
    this.fbBusy = true
    this.awaiting = true
    this.hum.begin()
    try {
      const r = await window.luna.transcribe(int16ToBase64(pcm))
      let text = r.ok ? (r.text ?? '') : ''
      if (!r.ok && this.transcribeLocal) text = await this.transcribeLocal(pcm).catch(() => '')
      if (this.fallback && text.trim()) await this.fallbackTurn(text.trim())
    } finally {
      this.fbBusy = false
      this.awaiting = false
      this.hum.end()
      this.touch()
    }
  }

  private async fallbackTurn(text: string): Promise<void> {
    this.touch()
    this.lang = detectLanguage(text) ?? this.lang
    this.ev.transcript('user', text, true)
    window.luna.addTurn('user', text)
    this.awaiting = true
    this.hum.begin()
    const r = await window.luna.fallbackTurn(text)
    this.awaiting = false
    this.hum.end()
    if (!this.fallback) return
    if (!r.ok || !r.text) {
      this.ev.error(`Fallback brain: ${r.error ?? 'no answer'}`)
      return
    }
    if (r.mood) this.ev.mood(r.mood, 0.6)
    this.ev.transcript('luna', r.text, true)
    window.luna.addTurn('luna', r.text)
    if (r.sources?.length) this.ev.sources?.(r.sources, [])
    await this.speakFallback(r.text)
  }

  private async speakFallback(text: string): Promise<void> {
    const detail = this.detail
    this.setStatus('speaking', detail)
    const r = await window.luna.tts(text)
    if (this.fallback && r.ok && r.pcm) {
      this.player.stop()
      this.player.enqueue(r.pcm)
      while (this.fallback && this.player.playing) await new Promise((res) => setTimeout(res, 120))
    } else if (this.fallback) await systemSpeak(text, this.lang)
    this.cutter.reset() // drop any echo of her own voice
    this.touch()
    if (this.fallback) this.setStatus('listening', detail)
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
        // quota ran out mid-conversation: keep talking locally instead of failing or reconnecting
        if (unexpected && isQuotaClose(e.code, e.reason)) {
          this.enterFallback(this.quotaHit(e.code))
          return
        }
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
    if (this.fallback) {
      if (this.status === 'speaking' || this.fbBusy) return
      if (rms > 0.02) this.touch()
      const utt = this.cutter.push(pcm, rms)
      if (utt) void this.fallbackHear(utt)
      return
    }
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
    const g = this.gate.push(pcm, rms)
    for (const c of g.send) this.wsSend({ realtimeInput: { audio: { data: int16ToBase64(c), mimeType: 'audio/pcm;rate=16000' } } })
    // tells the server the mic went quiet, so its VAD closes the turn without more silent audio
    if (g.end) this.wsSend({ realtimeInput: { audioStreamEnd: true } })
  }

  sendText(text: string): void {
    if (this.fallback) {
      void this.fallbackTurn(text)
      return
    }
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
    this.fallback = false
    this.cutter.reset()
    this.gate.reset()
    window.speechSynthesis?.cancel()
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
    // a healthy session (2+ min without a quota close) resets the backoff
    if (ws && Date.now() - this.sessionStart > 120_000) this.cooldown.clear()
    this.teardown()
    try {
      ws?.close(1000)
    } catch {
      // ignore
    }
    this.setStatus('off')
  }
}

/** Windows voice for the quota fallback when no neural voice key is set. */
function systemSpeak(text: string, lang: Lang | null): Promise<void> {
  const synth = window.speechSynthesis
  if (!synth) return Promise.resolve()
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text)
    const voices = synth.getVoices()
    const want = lang === 'Hindi' ? 'hi' : lang === 'Odia' ? 'or' : 'en'
    u.voice = voices.find((v) => v.lang.startsWith(want) && /female|zira|heera|kalpana|aria|jenny/i.test(v.name)) ?? voices.find((v) => v.lang.startsWith(want)) ?? voices.find((v) => v.lang.startsWith('en')) ?? null
    const done = (): void => {
      window.clearTimeout(cap)
      resolve()
    }
    const cap = window.setTimeout(done, 4000 + text.length * 120)
    u.onend = done
    u.onerror = done
    synth.cancel()
    synth.speak(u)
  })
}
