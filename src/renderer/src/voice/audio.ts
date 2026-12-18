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
      const ctx = new AudioContext()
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

export class PcmPlayer {
  private ctx: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private gain: GainNode | null = null
  // live tone controls (Settings > Voice): warmth -> treble -> soft roll-off
  private warmth: BiquadFilterNode | null = null
  private treble: BiquadFilterNode | null = null
  private soft: BiquadFilterNode | null = null
  private tone: ToneParams = { warmthDb: 0, lowpassHz: 12000, trebleDb: 0, rate: 1 }
  private nextTime = 0
  private sources = new Set<AudioBufferSourceNode>()
  private data = new Float32Array(512)

  private ensure(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ sampleRate: 24000 })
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
    if (this.ctx.state === 'suspended') void this.ctx.resume()
    return this.ctx
  }

  enqueue(base64Pcm: string): void {
    const ctx = this.ensure()
    const samples = base64ToFloat32(base64Pcm)
    if (!samples.length) return
    const buf = ctx.createBuffer(1, samples.length, 24000)
    buf.copyToChannel(samples, 0)
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.playbackRate.value = this.tone.rate
    src.connect(this.gain!)
    const start = Math.max(ctx.currentTime + 0.03, this.nextTime)
    src.start(start)
    this.nextTime = start + buf.duration / this.tone.rate
    this.sources.add(src)
    src.onended = () => this.sources.delete(src)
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

  /** Barge-in: drop everything queued immediately. */
  stop(): void {
    for (const s of this.sources) {
      try {
        s.stop()
      } catch {
        // already stopped
      }
    }
    this.sources.clear()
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
    void this.ctx?.close()
    this.ctx = null
  }
}
