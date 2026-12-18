// Always-listen "Hey Luna" detector, 100% local (Vosk WASM, grammar-restricted).
// An energy gate keeps CPU near zero: audio only reaches the recognizer around speech.
import type { Model } from 'vosk-browser'
import { MicCapture } from './audio'

const GRAMMAR = JSON.stringify(['hey luna', 'luna', 'hi luna', 'hello luna', 'okay luna', '[unk]'])

export class WakeWord {
  state: 'off' | 'loading' | 'ready' | 'missing-model' | 'error' = 'off'
  onWake: () => void = () => {}
  onState: () => void = () => {}

  private model: Model | null = null
  private rec: InstanceType<Model['KaldiRecognizer']> | null = null
  private mic = new MicCapture()
  private preroll: Float32Array[] = []
  private hangover = 0
  private cooldownUntil = 0

  private set(s: WakeWord['state']): void {
    this.state = s
    this.onState()
  }

  async start(): Promise<void> {
    if (this.mic.active) return
    try {
      if (!this.model) {
        const url = await window.luna.wakeModelUrl()
        if (!url) {
          this.set('missing-model')
          return
        }
        this.set('loading')
        const { createModel } = await import('vosk-browser')
        this.model = await createModel(url, -1)
      }
      if (!this.rec) {
        this.rec = new this.model.KaldiRecognizer(16000, GRAMMAR)
        this.rec.on('result', (msg) => {
          const text = ((msg as unknown as { result?: { text?: string } }).result?.text ?? '').toLowerCase()
          if (/\bluna\b/.test(text) && Date.now() > this.cooldownUntil) {
            this.cooldownUntil = Date.now() + 3000
            this.onWake()
          }
        })
      }
      this.mic.onChunk = ({ pcm, rms }) => this.feed(pcm, rms)
      await this.mic.start()
      this.set('ready')
    } catch (e) {
      console.warn('[wake] failed:', (e as Error).message)
      this.set('error')
    }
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

  /** Releases the microphone completely. */
  stop(): void {
    this.mic.stop()
    this.preroll = []
    if (this.state !== 'missing-model' && this.state !== 'error') this.set('off')
  }
}
