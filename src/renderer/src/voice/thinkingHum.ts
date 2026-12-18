// Soft "mm-hmm" thinking hum while Luna waits on a tool, search or a slow answer.
// Pure Web Audio: a warm low pad plus a gentle vocal-like melody gliding over a pentatonic scale.

const DELAY_MS = 400
const FADE_IN = 0.6
const FADE_OUT = 0.12
const VOLUME = 0.05
// A major pentatonic around A3, kept low and soothing
const NOTES = [220, 246.94, 277.18, 329.63, 369.99, 440]

export class ThinkingHum {
  enabled = true
  private ctx: AudioContext | null = null
  private out: GainNode | null = null
  private nodes: AudioScheduledSourceNode[] = []
  private melody = 0
  private pending = 0

  /** Ask for the hum; it only becomes audible if the wait lasts longer than 400 ms. */
  begin(): void {
    if (!this.enabled || this.out || this.pending) return
    this.pending = window.setTimeout(() => {
      this.pending = 0
      this.play()
    }, DELAY_MS)
  }

  /** Fade out in 120 ms (Luna started speaking, was interrupted, or Esc Esc). */
  end(): void {
    window.clearTimeout(this.pending)
    this.pending = 0
    window.clearInterval(this.melody)
    const ctx = this.ctx
    const out = this.out
    if (!ctx || !out) return
    const t = ctx.currentTime
    out.gain.cancelScheduledValues(t)
    out.gain.setValueAtTime(out.gain.value, t)
    out.gain.linearRampToValueAtTime(0, t + FADE_OUT)
    const nodes = this.nodes
    this.nodes = []
    this.out = null
    window.setTimeout(() => {
      for (const n of nodes) {
        try {
          n.stop()
        } catch {
          // already stopped
        }
      }
      out.disconnect()
    }, FADE_OUT * 1000 + 30)
  }

  get active(): boolean {
    return !!this.out || !!this.pending
  }

  private play(): void {
    this.ctx ??= new AudioContext()
    const ctx = this.ctx
    void ctx.resume()
    const t = ctx.currentTime
    const out = ctx.createGain()
    out.gain.setValueAtTime(0, t)
    out.gain.linearRampToValueAtTime(VOLUME, t + FADE_IN)
    const warm = ctx.createBiquadFilter()
    warm.type = 'lowpass'
    warm.frequency.value = 900
    warm.Q.value = 0.4
    out.connect(ctx.destination)
    warm.connect(out)
    this.out = out

    // pad: root + fifth, very quiet, slowly breathing
    for (const [f, g] of [
      [110, 0.35],
      [164.81, 0.22]
    ]) {
      const o = ctx.createOscillator()
      o.type = 'sine'
      o.frequency.value = f
      const gain = ctx.createGain()
      gain.gain.value = g
      const lfo = ctx.createOscillator()
      lfo.frequency.value = 0.18
      const depth = ctx.createGain()
      depth.gain.value = g * 0.35
      lfo.connect(depth).connect(gain.gain)
      o.connect(gain).connect(warm)
      o.start(t)
      lfo.start(t)
      this.nodes.push(o, lfo)
    }

    // "hum" voice: triangle + sine an octave up, with a little vibrato, gliding between notes
    const voice = ctx.createOscillator()
    voice.type = 'triangle'
    const air = ctx.createOscillator()
    air.type = 'sine'
    const vib = ctx.createOscillator()
    vib.frequency.value = 5
    const vibDepth = ctx.createGain()
    vibDepth.gain.value = 2.2
    vib.connect(vibDepth)
    vibDepth.connect(voice.frequency)
    vibDepth.connect(air.detune)
    const vg = ctx.createGain()
    vg.gain.value = 0.55
    const ag = ctx.createGain()
    ag.gain.value = 0.12
    voice.connect(vg).connect(warm)
    air.connect(ag).connect(warm)
    let i = 2
    const step = (): void => {
      const now = ctx.currentTime
      i = Math.max(0, Math.min(NOTES.length - 1, i + [-2, -1, 1, 1, 2][Math.floor(Math.random() * 5)]))
      voice.frequency.setTargetAtTime(NOTES[i], now, 0.12)
      air.frequency.setTargetAtTime(NOTES[i] * 2, now, 0.12)
      // soft swell on each note so it sounds hummed, not beeped
      vg.gain.setTargetAtTime(0.35, now, 0.05)
      vg.gain.setTargetAtTime(0.6, now + 0.08, 0.25)
    }
    voice.frequency.value = NOTES[i]
    air.frequency.value = NOTES[i] * 2
    voice.start(t)
    air.start(t)
    vib.start(t)
    this.nodes.push(voice, air, vib)
    this.melody = window.setInterval(step, 700)
  }
}
