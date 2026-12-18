// Downsamples mic audio to 16 kHz mono Int16 chunks (100 ms) and reports RMS level.
class PcmCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.ratio = sampleRate / 16000
    this.t = 0
    this.out = new Int16Array(1600)
    this.n = 0
    this.sum = 0
    this.count = 0
    this.acc = 0
    this.accN = 0
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0]
    if (!ch) return true
    for (let i = 0; i < ch.length; i++) {
      const s = ch[i]
      this.sum += s * s
      this.count++
      this.acc += s
      this.accN++
      this.t += 1
      if (this.t >= this.ratio) {
        this.t -= this.ratio
        const v = Math.max(-1, Math.min(1, this.acc / this.accN))
        this.acc = 0
        this.accN = 0
        this.out[this.n++] = v < 0 ? v * 32768 : v * 32767
        if (this.n === this.out.length) {
          const rms = Math.sqrt(this.sum / Math.max(1, this.count))
          this.port.postMessage({ pcm: this.out.buffer, rms }, [this.out.buffer])
          this.out = new Int16Array(1600)
          this.n = 0
          this.sum = 0
          this.count = 0
        }
      }
    }
    return true
  }
}

registerProcessor('pcm-capture', PcmCapture)
