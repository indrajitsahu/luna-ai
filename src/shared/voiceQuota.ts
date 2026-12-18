// Keeps Gemini Live inside free-tier limits: quota-close detection, reconnect cooldown,
// speech-only audio streaming, and utterance cutting for the local fallback.

/** 1011 / 1013 / 429 / RESOURCE_EXHAUSTED: the quota is spent, retrying now only makes it worse. */
export function isQuotaClose(code: number, reason: string): boolean {
  return code === 1011 || code === 1013 || code === 429 || /quota|resource.?exhausted|rate.?limit|too many requests|\b429\b/i.test(reason)
}

/** Backoff after a quota hit: 60 s, then 2, 4, 8 min, at most 10 min. Cleared by a healthy session. */
export class Cooldown {
  until = 0
  strikes = 0
  constructor(
    private base = 60_000,
    private max = 600_000
  ) {}

  hit(now = Date.now()): number {
    this.strikes++
    this.until = now + Math.min(this.max, this.base * 2 ** (this.strikes - 1))
    return this.until
  }

  active(now = Date.now()): boolean {
    return now < this.until
  }

  /** whole seconds left */
  left(now = Date.now()): number {
    return Math.max(0, Math.ceil((this.until - now) / 1000))
  }

  clear(): void {
    this.strikes = 0
    this.until = 0
  }
}

/**
 * Streams mic chunks only around speech: a short pre-roll before it, a hangover after it (so the
 * server still hears the pause that ends the turn), then one stream-end. Silence costs no tokens.
 */
export class SpeechGate<T> {
  open = false
  private pre: T[] = []
  private hang = 0

  constructor(
    private threshold = 0.012,
    private hangChunks = 15,
    private preChunks = 3
  ) {}

  push(chunk: T, rms: number): { send: T[]; end: boolean } {
    if (rms > this.threshold) {
      this.hang = this.hangChunks
      const send = this.open ? [chunk] : [...this.pre, chunk]
      this.pre = []
      this.open = true
      return { send, end: false }
    }
    if (this.open) {
      if (--this.hang > 0) return { send: [chunk], end: false }
      this.open = false
      return { send: [chunk], end: true }
    }
    this.pre.push(chunk)
    if (this.pre.length > this.preChunks) this.pre.shift()
    return { send: [], end: false }
  }

  reset(): void {
    this.open = false
    this.pre = []
    this.hang = 0
  }
}

/**
 * Cuts 100 ms PCM chunks into whole utterances (speech followed by ~0.8 s of quiet). Speech means
 * energy well above the room's own noise floor for at least 400 ms: fans, clicks and keyboard
 * noise never become a transcription request.
 */
export class UtteranceCutter {
  private buf: Int16Array[] = []
  private pre: Int16Array[] = []
  private quiet = 0
  private voiced = 0
  /** running estimate of the background level, learned from quiet chunks */
  floor = 0.004

  constructor(
    private threshold = 0.015,
    private endChunks = 8,
    private minVoiced = 4,
    private maxChunks = 150
  ) {}

  get active(): boolean {
    return this.buf.length > 0
  }

  push(pcm: Int16Array, rms: number): Int16Array | null {
    const loud = rms > Math.max(this.threshold, this.floor * 3)
    if (!loud) this.floor += (Math.min(rms, 0.025) - this.floor) * 0.05
    if (!this.buf.length) {
      if (!loud) {
        this.pre.push(pcm)
        if (this.pre.length > 3) this.pre.shift()
        return null
      }
      this.buf = [...this.pre, pcm]
      this.pre = []
      this.voiced = 1
      this.quiet = 0
      return null
    }
    this.buf.push(pcm)
    if (loud) {
      this.voiced++
      this.quiet = 0
    } else this.quiet++
    if (this.quiet < this.endChunks && this.buf.length < this.maxChunks) return null
    const parts = this.buf
    const enough = this.voiced >= this.minVoiced
    this.buf = []
    this.voiced = 0
    this.quiet = 0
    if (!enough) return null
    const out = new Int16Array(parts.reduce((n, p) => n + p.length, 0))
    let o = 0
    for (const p of parts) {
      out.set(p, o)
      o += p.length
    }
    return out
  }

  reset(): void {
    this.buf = []
    this.pre = []
    this.quiet = 0
    this.voiced = 0
  }
}
