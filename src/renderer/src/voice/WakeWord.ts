// Always-listen "Hey Luna" detector, 100% local (Vosk WASM, grammar-restricted).
// An energy gate keeps CPU near zero: audio only reaches the recognizer around speech.
import type { Model } from 'vosk-browser'
import type { WakeState } from '@shared/types'
import { MicCapture } from './audio'

const GRAMMAR = JSON.stringify(['hey luna', 'luna', 'hi luna', 'hello luna', 'okay luna', '[unk]'])

export class WakeWord {
  state: WakeState = 'off'
  detail = ''
  onWake: () => void = () => {}
  onState: () => void = () => {}

  private model: Model | null = null
  private rec: InstanceType<Model['KaldiRecognizer']> | null = null
  private mic = new MicCapture()
  private preroll: Float32Array[] = []
  private hangover = 0
  private cooldownUntil = 0
  private wanted = false

  private set(s: WakeState, detail = ''): void {
    this.state = s
    this.detail = detail
    this.onState()
  }

  async start(): Promise<void> {
    this.wanted = true
    if (this.mic.active || this.state === 'downloading' || this.state === 'loading') return
    try {
      await this.loadModel()
      if (!this.rec) {
        this.rec = new this.model!.KaldiRecognizer(16000, GRAMMAR)
        this.rec.on('result', (msg) => {
          const text = ((msg as unknown as { result?: { text?: string } }).result?.text ?? '').toLowerCase()
          if (/\bluna\b/.test(text) && Date.now() > this.cooldownUntil) {
            this.cooldownUntil = Date.now() + 3000
            this.onWake()
          }
        })
      }
      this.mic.onChunk = ({ pcm, rms }) => this.feed(pcm, rms)
      if (!this.wanted) return this.set('off')
      await this.mic.start()
      if (!this.wanted) {
        this.mic.stop()
        return this.set('off')
      }
      this.set('listening')
    } catch (e) {
      const msg = (e as Error).message || String(e)
      console.warn('[wake] failed:', msg)
      this.set('error', /permission|notallowed/i.test(msg) ? 'microphone permission denied' : msg)
    }
  }

  private async loadModel(): Promise<void> {
    if (this.model) return
    let url = await window.luna.wakeModelUrl()
    if (!url) {
      this.set('downloading', '0%')
      const off = window.luna.onWakeProgress(({ received, total }) =>
        this.set('downloading', total ? `${Math.round((received / total) * 100)}%` : `${(received / 1048576).toFixed(1)} MB`)
      )
      const r = await window.luna.downloadWakeModel()
      off()
      if (!r.ok) throw new Error(`model download failed: ${String(r.error)}`)
      url = await window.luna.wakeModelUrl()
      if (!url) throw new Error('model missing after download')
    }
    this.set('loading', 'loading speech model')
    const { createModel } = await import('vosk-browser')
    this.model = await createModel(url, -1)
    if (this.state === 'loading') this.set('off')
  }

  /** Offline English speech-to-text with the same Vosk model (voice fallback without a Groq key). */
  async transcribe(pcm: Int16Array): Promise<string> {
    await this.loadModel()
    const rec = new this.model!.KaldiRecognizer(16000)
    const parts: string[] = []
    return new Promise((resolve) => {
      let idle = 0
      const finish = (): void => {
        window.clearTimeout(idle)
        window.clearTimeout(cap)
        try {
          rec.remove()
        } catch {
          // already freed
        }
        resolve(parts.join(' ').trim())
      }
      const cap = window.setTimeout(finish, 6000)
      rec.on('result', (msg) => {
        const t = ((msg as unknown as { result?: { text?: string } }).result?.text ?? '').trim()
        if (t) parts.push(t)
        window.clearTimeout(idle)
        idle = window.setTimeout(finish, 400)
      })
      const f = new Float32Array(pcm.length)
      for (let i = 0; i < pcm.length; i++) f[i] = pcm[i] / 32768
      rec.acceptWaveformFloat(f, 16000)
      rec.retrieveFinalResult()
    })
  }

  private feed(pcm: Int16Array, rms: number): void {
    const f = new Float32Array(pcm.length)
    for (let i = 0; i < pcm.length; i++) f[i] = pcm[i] / 32768
    const speech = rms > 0.012
    if (speech) this.hangover = 8 // ~800 ms after speech stops
    if (speech || this.hangover > 0) {
      for (const p of this.preroll) this.rec?.acceptWaveformFloat(p, 16000)
      this.preroll = []
      this.rec?.acceptWaveformFloat(f, 16000)
      this.hangover--
      if (this.hangover === 0) this.rec?.retrieveFinalResult()
    } else {
      this.preroll.push(f)
      if (this.preroll.length > 3) this.preroll.shift()
    }
  }

  /** Clears an error so the next start retries. */
  reset(): void {
    this.stop()
    this.set('off')
  }

  /** Soft two-note chime played on detection. */
  static chime(): void {
    try {
      const ctx = new AudioContext()
      const t = ctx.currentTime
      for (const [i, f] of [880, 1318.5].entries()) {
        const o = ctx.createOscillator()
        const g = ctx.createGain()
        o.type = 'sine'
        o.frequency.value = f
        g.gain.setValueAtTime(0, t + i * 0.11)
        g.gain.linearRampToValueAtTime(0.12, t + i * 0.11 + 0.02)
        g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.11 + 0.35)
        o.connect(g).connect(ctx.destination)
        o.start(t + i * 0.11)
        o.stop(t + i * 0.11 + 0.4)
      }
      window.setTimeout(() => void ctx.close(), 800)
    } catch {
      // no audio device
    }
  }

  /** Releases the microphone completely. */
  stop(): void {
    this.wanted = false
    this.mic.stop()
    this.preroll = []
    if (this.state === 'listening' || this.state === 'loading') this.set('off')
  }
}
