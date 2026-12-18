import type { ToneParams } from '@shared/voiceTone'
// Microphone capture (16 kHz PCM16) and streaming playback (24 kHz PCM16) with amplitude.

export interface MicChunk {
  pcm: Int16Array
  rms: number
}

export class MicCapture {
  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private node: AudioWorkletNode | null = null
  onChunk: (c: MicChunk) => void = () => {}

  get active(): boolean {
    return !!this.stream
  }

  private gen = 0
  private starting: Promise<void> | null = null

  async start(): Promise<void> {
    if (this.stream) return
    if (this.starting) return this.starting
    const gen = ++this.gen
    this.starting = (async () => {
      // locals only: a stop() during these awaits must not let this start touch a newer session
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }
      })
      // capture only: no output device at all, so opening / closing the mic never clicks the speakers
      let ctx: AudioContext
      try {
        ctx = new AudioContext({ sinkId: { type: 'none' } } as AudioContextOptions)
      } catch {
        ctx = new AudioContext()
      }
      const abandon = (): boolean => {
        if (gen === this.gen) return false
        stream.getTracks().forEach((t) => t.stop())
        void ctx.close()
        return true
      }
      if (abandon()) return
      await ctx.audioWorklet.addModule('./pcm-worklet.js')
      if (abandon()) return
      const src = ctx.createMediaStreamSource(stream)
      const node = new AudioWorkletNode(ctx, 'pcm-capture')
      node.port.onmessage = (e: MessageEvent<{ pcm: ArrayBuffer; rms: number }>) => {
        this.onChunk({ pcm: new Int16Array(e.data.pcm), rms: e.data.rms })
      }
      const mute = ctx.createGain()
      mute.gain.value = 0
      src.connect(node).connect(mute).connect(ctx.destination)
      this.stream = stream
      this.ctx = ctx
      this.node = node
    })().finally(() => {
      if (gen === this.gen) this.starting = null
    })
    return this.starting
  }

  /** Stops every track so the OS mic indicator turns off. */
  stop(): void {
    this.gen++
    this.starting = null
    this.node?.port.close()
    this.node?.disconnect()
    this.stream?.getTracks().forEach((t) => t.stop())
    void this.ctx?.close()
    this.node = null
    this.stream = null
    this.ctx = null
  }
}

export function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

export function base64ToFloat32(b64: string): Float32Array<ArrayBuffer> {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  const pcm = new Int16Array(bytes.buffer, 0, Math.floor(bytes.length / 2))
  const out = new Float32Array(pcm.length)
  for (let i = 0; i < pcm.length; i++) out[i] = pcm[i] / 32768
  return out
}

const FADE_IN = 0.02
const FADE_OUT = 0.025
const XFADE = 0.015

/** Drops near-silent lead-in / tail (keeps 10 ms) so chunk joins have no dead air. */
export function trimSilence(x: Float32Array<ArrayBuffer>, rate = 24000, floor = 0.006): Float32Array<ArrayBuffer> {
  let a = 0
  let b = x.length
  while (a < b && Math.abs(x[a]) < floor) a++
  while (b > a && Math.abs(x[b - 1]) < floor) b--
  const pad = Math.round(rate * 0.01)
  return x.slice(Math.max(0, a - pad), Math.min(x.length, b + pad))
}

interface Voice {
  src: AudioBufferSourceNode
  env: GainNode
  end: number
  fadeAt: number
}

export class PcmPlayer {
  /** makeCtx: an OfflineAudioContext lets tests render exactly what Luna would play */
  constructor(private makeCtx: () => BaseAudioContext = () => new AudioContext({ sampleRate: 24000 })) {}

  private ctx: BaseAudioContext | null = null
  private analyser: AnalyserNode | null = null
  private gain: GainNode | null = null
  // live tone controls (Settings > Voice): warmth -> treble -> soft roll-off
  private warmth: BiquadFilterNode | null = null
  private treble: BiquadFilterNode | null = null
  private soft: BiquadFilterNode | null = null
  private tone: ToneParams = { warmthDb: 0, lowpassHz: 12000, trebleDb: 0, rate: 1 }
  private nextTime = 0
  private voices = new Set<Voice>()
  private last: Voice | null = null
  private data = new Float32Array(512)

  // one context and one EQ chain for the whole session: nodes are never rebuilt per utterance
  private ensure(): BaseAudioContext {
    if (!this.ctx) {
      this.ctx = this.makeCtx()
      this.gain = this.ctx.createGain()
      this.analyser = this.ctx.createAnalyser()
      this.analyser.fftSize = 512
      this.warmth = this.ctx.createBiquadFilter()
      this.warmth.type = 'peaking'
      this.warmth.frequency.value = 280
      this.warmth.Q.value = 0.9
      this.treble = this.ctx.createBiquadFilter()
      this.treble.type = 'highshelf'
      this.treble.frequency.value = 4000
      this.soft = this.ctx.createBiquadFilter()
      this.soft.type = 'lowpass'
      this.soft.Q.value = 0.5
      this.gain.connect(this.warmth).connect(this.treble).connect(this.soft).connect(this.analyser).connect(this.ctx.destination)
      this.applyTone(true)
    }
    if (this.ctx instanceof AudioContext && this.ctx.state === 'suspended') void this.ctx.resume()
    return this.ctx
  }

  /**
   * Schedules one buffer behind its own envelope gain. `segment` marks a separate utterance piece
   * (TTS chunk): it overlaps the previous one by a short crossfade. Streamed audio (Live) is joined
   * sample-exact instead, and only faded where the stream starts or runs dry.
   */
  private schedule(samples: Float32Array<ArrayBuffer>, segment: boolean): void {
    if (!samples.length) return
    const ctx = this.ensure()
    const now = ctx.currentTime
    const buf = ctx.createBuffer(1, samples.length, 24000)
    buf.copyToChannel(samples, 0)
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.playbackRate.value = this.tone.rate
    const env = ctx.createGain()
    src.connect(env).connect(this.gain!)
    const prev = this.last
    // still ahead of the playhead with its tail fade not yet begun: the stream continues seamlessly
    const flowing = !!prev && prev.fadeAt > now + 0.005
    let start = Math.max(now + 0.03, this.nextTime)
    if (segment && flowing) start = Math.max(now + 0.005, this.nextTime - XFADE)
    const dur = buf.duration / this.tone.rate
    const end = start + dur
    const g = env.gain
    if (flowing && !segment) {
      // contiguous stream: cancel the previous piece's tail fade, no fade-in here
      prev!.env.gain.cancelScheduledValues(prev!.fadeAt)
      prev!.env.gain.setValueAtTime(1, prev!.fadeAt)
      g.setValueAtTime(1, start)
    } else {
      const fin = segment && flowing ? XFADE : FADE_IN
      g.setValueAtTime(0, start)
      g.linearRampToValueAtTime(1, start + Math.min(fin, dur / 3))
    }
    // tail fade on every piece; the next streamed piece cancels it if it arrives in time
    const fadeAt = Math.max(start + Math.min(FADE_IN, dur / 3), end - Math.min(FADE_OUT, dur / 3))
    g.setValueAtTime(1, fadeAt)
    g.linearRampToValueAtTime(0, end)
    src.start(start)
    src.stop(end + 0.01)
    const v: Voice = { src, env, end, fadeAt }
    this.voices.add(v)
    this.last = v
    this.nextTime = end
    src.onended = () => {
      this.voices.delete(v)
      env.disconnect()
      if (this.last === v) this.last = null
    }
  }

  /** Streamed PCM16 (Live audio): pieces join seamlessly. */
  enqueue(base64Pcm: string): void {
    this.schedule(base64ToFloat32(base64Pcm), false)
  }

  /** A whole TTS utterance or one of its chunks: silence trimmed, crossfaded into what is playing. */
  enqueueSegment(base64Pcm: string): void {
    this.schedule(trimSilence(base64ToFloat32(base64Pcm)), true)
  }

  /** Live EQ: glides to the new values (no clicks), also while Luna is talking. */
  setTone(t: ToneParams): void {
    this.tone = t
    this.applyTone(false)
  }

  private applyTone(now: boolean): void {
    if (!this.ctx || !this.warmth || !this.treble || !this.soft) return
    const at = this.ctx.currentTime
    const set = (p: AudioParam, v: number): void => (now ? void (p.value = v) : void p.setTargetAtTime(v, at, 0.08))
    set(this.warmth.gain, this.tone.warmthDb)
    set(this.treble.gain, this.tone.trebleDb)
    set(this.soft.frequency, Math.min(this.tone.lowpassHz, 11_900))
  }

  /** Barge-in: a 25 ms fade, then everything queued is dropped (no click). */
  stop(): void {
    if (this.ctx && this.voices.size) {
      const now = this.ctx.currentTime
      for (const v of this.voices) {
        const g = v.env.gain
        g.cancelScheduledValues(now)
        g.setValueAtTime(g.value, now)
        g.linearRampToValueAtTime(0, now + FADE_OUT)
        try {
          v.src.stop(now + FADE_OUT + 0.005)
        } catch {
          // already stopped
        }
      }
    }
    this.voices.clear()
    this.last = null
    this.nextTime = 0
  }

  get playing(): boolean {
    return !!this.ctx && this.nextTime > this.ctx.currentTime
  }

  /** 0..1 loudness of what is playing right now, for lip-sync. */
  level(): number {
    if (!this.analyser || !this.playing) return 0
    this.analyser.getFloatTimeDomainData(this.data)
    let sum = 0
    for (let i = 0; i < this.data.length; i++) sum += this.data[i] * this.data[i]
    return Math.min(1, Math.sqrt(sum / this.data.length) * 4.5)
  }

  close(): void {
    this.stop()
    if (this.ctx instanceof AudioContext) void this.ctx.close()
    this.ctx = null
  }
}

/** Plays a read-aloud result (one clip or Groq chunks) through the shared player; false if there is no audio. */
export function playTts(player: PcmPlayer, r: { pcm?: string; chunks?: string[] }): boolean {
  const parts = r.chunks?.length ? r.chunks : r.pcm ? [r.pcm] : []
  if (!parts.length) return false
  player.stop()
  for (const p of parts) player.enqueueSegment(p)
  return true
}
