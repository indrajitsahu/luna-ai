// Real-time voice brain: Gemini Live over WebSocket, mic in at 16 kHz, audio out at 24 kHz.
import { GoogleGenAI, Modality, type LiveServerMessage, type Session } from '@google/genai'
import { MicCapture, PcmPlayer, int16ToBase64 } from './audio'
import type { VoiceConfig, VoiceState, VoiceStatus } from '@shared/types'

const IDLE_MS = 90_000

export interface LiveVoiceEvents {
  state(s: VoiceState): void
  mood(mood: string, intensity: number): void
  transcript(from: 'user' | 'luna', text: string, final: boolean): void
  userSpeech(): void
  error(msg: string): void
}

export class LiveVoice {
  status: VoiceStatus = 'off'
  bridge = { on: false, turns: 0, max: 4 }
  interview = false
  wake: VoiceState['wake'] = 'off'
  readonly player = new PcmPlayer()
  /** extra tool handlers living in the renderer (diagram, vision...) */
  localTools: Record<string, (args: Record<string, unknown>) => Promise<Record<string, unknown>>> = {}

  private session: Session | null = null
  private mic = new MicCapture()
  private lastActivity = 0
  private idleTimer = 0
  private userText = ''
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
    this.ev.state({ status: this.status, bridge: this.bridge.on, interview: this.interview, wake: this.wake, detail: this.detail })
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
    try {
      const ai = new GoogleGenAI({ apiKey: cfg.apiKey })
      this.closing = false
      this.session = await ai.live.connect({
        model: cfg.model,
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: cfg.voice } } },
          systemInstruction: cfg.systemInstruction,
          tools: cfg.tools as never,
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          contextWindowCompression: { slidingWindow: {} }
        },
        callbacks: {
          onopen: () => {},
          onmessage: (m: LiveServerMessage) => this.onMessage(m),
          onerror: (e: ErrorEvent) => {
            this.ev.error(e.message || 'Gemini Live error')
            this.setStatus('error', e.message || 'connection error')
          },
          onclose: (e: CloseEvent) => {
            const unexpected = !this.closing
            this.teardown()
            if (unexpected && e.reason) {
              this.ev.error(`Gemini Live closed: ${e.reason}`)
              this.setStatus('error', e.reason)
            }
          }
        }
      })
    } catch (e) {
      const msg = (e as Error).message
      this.setStatus('error', msg)
      this.ev.error(msg)
      return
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

  private touch(): void {
    this.lastActivity = Date.now()
  }

  private onMic(pcm: Int16Array, rms: number): void {
    if (!this.session) return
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
    try {
      this.session.sendRealtimeInput({ audio: { data: int16ToBase64(pcm), mimeType: 'audio/pcm;rate=16000' } })
    } catch {
      // socket closing
    }
  }

  sendText(text: string): void {
    if (!this.session) return
    this.touch()
    this.session.sendClientContent({ turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true })
  }

  /** Send a JPEG frame (screen watch / read screen). */
  sendImage(base64Jpeg: string): void {
    if (!this.session) return
    this.session.sendRealtimeInput({ video: { data: base64Jpeg, mimeType: 'image/jpeg' } })
  }

  private onMessage(m: LiveServerMessage): void {
    const sc = m.serverContent
    if (sc) {
      if (sc.interrupted) {
        this.player.stop()
        this.ev.userSpeech()
      }
      for (const part of sc.modelTurn?.parts ?? []) {
        const d = part.inlineData
        if (d?.data && d.mimeType?.startsWith('audio/')) {
          this.player.enqueue(d.data)
          if (this.status !== 'speaking') this.setStatus('speaking')
          this.touch()
        }
      }
      if (sc.inputTranscription?.text) {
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
        return { id: c.id, name, response }
      })
    )
    try {
      this.session?.sendToolResponse({ functionResponses: responses })
    } catch {
      // session closed
    }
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
          instruction: `Bridge active (max ${this.bridge.max} turns). Say out loud now: "Alexa, ${String(args.request ?? '')}"${args.language === 'hindi' ? ' in Hindi' : ''}. Then stay silent and listen to Alexa. Reply to Alexa only if needed.`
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
  }

  private teardown(): void {
    window.clearInterval(this.idleTimer)
    this.mic.stop()
    this.player.stop()
    this.flushTurn()
    this.session = null
    this.bridge.on = false
    if (this.status !== 'error') this.setStatus('off')
    else this.emitState()
  }

  stop(): void {
    this.closing = true
    const s = this.session
    this.teardown()
    try {
      s?.close()
    } catch {
      // ignore
    }
    this.setStatus('off')
  }
}
