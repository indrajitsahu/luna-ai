// Soft human "hmm... mm-hmm..." while Luna waits on a tool, a search or a slow answer.
// The clip is Luna's own TTS voice humming (made once per voice and cached by the main process),
// played quietly with gentle fades and a natural pause between hums. No synth: no clip, no hum.

const DELAY_MS = 550
const FADE_IN = 0.25
const FADE_OUT = 0.12
const VOLUME = 0.22
const RATE = 24000
const RETRY_MS = 5 * 60_000

export class ThinkingHum {
  enabled = true
  private ctx: AudioContext | null = null
  private clip: AudioBuffer | null = null
  private loading: Promise<void> | null = null
  private failedAt = 0
  private key = ''
  private out: GainNode | null = null
  private srcs: AudioBufferSourceNode[] = []
  private next = 0
  private pending = 0

  /** Fetch the hum for the current voice ahead of time; a new key (voice changed) drops the old clip. */
  prime(key: string): void {
    if (key !== this.key) {
      this.key = key
      this.clip = null
      this.loading = null
      this.failedAt = 0
    }
    if (this.enabled) void this.load()
  }

  /** Ask for the hum; it only becomes audible if the wait lasts longer than 550 ms. */
  begin(): void {
    if (!this.enabled || this.out || this.pending) return
    void this.load()
    this.pending = window.setTimeout(() => {
      this.pending = 0
      this.play()
    }, DELAY_MS)
  }

  /** Fade out in 120 ms (Luna started speaking, the user spoke, or the turn ended). */
  end(): void {
    window.clearTimeout(this.pending)
    this.pending = 0
    window.clearTimeout(this.next)
    const ctx = this.ctx
    const out = this.out
    if (!ctx || !out) return
    const t = ctx.currentTime
    out.gain.cancelScheduledValues(t)
    out.gain.setValueAtTime(out.gain.value, t)
    out.gain.linearRampToValueAtTime(0, t + FADE_OUT)
    const srcs = this.srcs
    this.srcs = []
    this.out = null
    window.setTimeout(() => {
      for (const s of srcs) {
        try {
          s.stop()
        } catch {
          // already ended
        }
      }
      out.disconnect()
    }, FADE_OUT * 1000 + 30)
  }

  get active(): boolean {
    return !!this.out || !!this.pending
  }

  private load(): Promise<void> {
    if (this.clip) return Promise.resolve()
    if (this.failedAt && Date.now() - this.failedAt < RETRY_MS) return Promise.resolve()
    const key = this.key
    this.loading ??= window.luna
      .humClip()
      .then((r) => {
        if (key !== this.key) return
        if (r.ok && r.pcm) this.clip = this.shape(r.pcm)
        if (!this.clip) this.failedAt = Date.now()
      })
      .catch(() => {
        this.failedAt = Date.now()
      })
      .finally(() => {
        if (!this.clip) this.loading = null
      })
    return this.loading
  }

  /** PCM16 -> trimmed, peak-normalised buffer with soft 80 ms / 180 ms edges. */
  private shape(b64: string): AudioBuffer | null {
    const bin = atob(b64)
    const n = bin.length >> 1
    const x = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      const v = bin.charCodeAt(i * 2) | (bin.charCodeAt(i * 2 + 1) << 8)
      x[i] = (v >= 0x8000 ? v - 0x10000 : v) / 32768
    }
    let a = 0
    let b = n - 1
    while (a < n && Math.abs(x[a]) < 0.01) a++
    while (b > a && Math.abs(x[b]) < 0.01) b--
    if (b - a < RATE * 0.3) return null
    // keep it a short 2-3 s hum; the fade-out below softens the cut
    const y = x.slice(a, Math.min(b + 1, a + RATE * 3))
    let peak = 0
    for (const v of y) peak = Math.max(peak, Math.abs(v))
    const g = peak > 0 ? 0.9 / peak : 1
    const fi = Math.round(RATE * 0.08)
    const fo = Math.round(RATE * 0.18)
    for (let i = 0; i < y.length; i++) {
      const env = Math.min(1, i / fi, (y.length - 1 - i) / fo)
      y[i] *= g * env * env
    }
    this.ctx ??= new AudioContext({ sampleRate: RATE })
    const buf = this.ctx.createBuffer(1, y.length, RATE)
    buf.copyToChannel(y, 0)
    return buf
  }

  private play(): void {
    if (!this.clip) return
    this.ctx ??= new AudioContext({ sampleRate: RATE })
    const ctx = this.ctx
    void ctx.resume()
    const t = ctx.currentTime
    const out = ctx.createGain()
    out.gain.setValueAtTime(0, t)
    out.gain.linearRampToValueAtTime(VOLUME, t + FADE_IN)
    // take the edge off breath and sibilance so it sits softly behind everything
    const soft = ctx.createBiquadFilter()
    soft.type = 'lowpass'
    soft.frequency.value = 3200
    soft.Q.value = 0.5
    soft.connect(out).connect(ctx.destination)
    this.out = out
    const hum = (at: number): void => {
      if (this.out !== out || !this.clip) return
      const src = ctx.createBufferSource()
      src.buffer = this.clip
      // a touch of variation so repeats sound like a person, not a loop
      src.playbackRate.value = 0.96 + Math.random() * 0.07
      src.connect(soft)
      src.start(at)
      src.onended = () => (this.srcs = this.srcs.filter((s) => s !== src))
      this.srcs.push(src)
      const len = this.clip.duration / src.playbackRate.value
      const gap = 1.4 + Math.random() * 0.9
      const nextAt = at + len + gap
      this.next = window.setTimeout(() => hum(nextAt), Math.max(0, (nextAt - ctx.currentTime - 0.15) * 1000))
    }
    hum(t + 0.03)
  }
}
