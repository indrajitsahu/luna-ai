// Voice tone controls: slider values (0..100, 50 = neutral) to Web Audio EQ settings for Luna's
// playback, and to a speaking-style line for her instructions.

export interface ToneParams {
  /** low-mid warmth, peaking filter at 280 Hz */
  warmthDb: number
  /** gentle high roll-off for a softer voice */
  lowpassHz: number
  /** high shelf at 4 kHz */
  trebleDb: number
  /** playback rate nudge (kept small so the pitch stays natural) */
  rate: number
}

const c = (v: number): number => Math.min(1, Math.max(-1, (v - 50) / 50))

export function toneParams(softness: number, treble: number, pace: number): ToneParams {
  const s = c(softness)
  return {
    warmthDb: +(s * 5).toFixed(2),
    lowpassHz: s > 0 ? Math.round(12000 - s * 7500) : 12000,
    trebleDb: +(c(treble) * 9).toFixed(2),
    rate: +(1 + c(pace) * 0.06).toFixed(3)
  }
}

export function voiceStyleLine(pace: number, expressiveness: number): string {
  const p = c(pace)
  const e = c(expressiveness)
  const parts: string[] = []
  if (p < -0.25) parts.push(p < -0.6 ? 'speak slowly and calmly, with gentle pauses' : 'speak a little slower than usual')
  else if (p > 0.25) parts.push(p > 0.6 ? 'speak briskly and quickly' : 'speak a little faster than usual')
  if (e < -0.25) parts.push(e < -0.6 ? 'keep your delivery calm and even, very little emotion in the voice' : 'keep your delivery fairly calm')
  else if (e > 0.25) parts.push(e > 0.6 ? 'be very expressive: lively intonation, laughs, sighs and feeling in your voice' : 'be a bit more expressive and animated')
  return parts.length ? `Speaking style: ${parts.join('; ')}.` : ''
}
