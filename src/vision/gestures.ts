// Hand pose classification + temporal gesture detection on MediaPipe hand landmarks.
// Coordinates are normalized [0,1]; x is mirrored so moving your hand right moves things right.

export interface Pt {
  x: number
  y: number
  z?: number
}

export type Pose = 'pinch' | 'peace' | 'open' | 'fist' | 'none'

export type GestureEvent =
  | { type: 'cursor'; hand: number; x: number; y: number; pose: Pose }
  | { type: 'pinch-start' | 'pinch-move' | 'pinch-end'; hand: number; x: number; y: number }
  | { type: 'zoom'; factor: number }
  | { type: 'orbit'; dx: number; dy: number }
  | { type: 'peace'; x: number; y: number }
  | { type: 'wave' }
  | { type: 'pet'; amount: number }

const WRIST = 0
const THUMB_TIP = 4
const INDEX = [5, 6, 8] as const // mcp, pip, tip
const MIDDLE = [9, 10, 12] as const
const RING = [13, 14, 16] as const
const PINKY = [17, 18, 20] as const

const d = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y)

export function handScale(lm: Pt[]): number {
  return Math.max(1e-4, d(lm[WRIST], lm[MIDDLE[0]]))
}

export function pinchRatio(lm: Pt[]): number {
  return d(lm[THUMB_TIP], lm[INDEX[2]]) / handScale(lm)
}

export function extended(lm: Pt[], f: readonly [number, number, number]): boolean {
  return d(lm[f[2]], lm[WRIST]) > d(lm[f[1]], lm[WRIST]) * 1.12
}

export function classify(lm: Pt[], wasPinching = false): Pose {
  if (!lm || lm.length < 21) return 'none'
  const pr = pinchRatio(lm)
  if (pr < (wasPinching ? 0.5 : 0.32)) return 'pinch'
  const [i, m, r, p] = [INDEX, MIDDLE, RING, PINKY].map((f) => extended(lm, f))
  if (i && m && r && p) return 'open'
  if (i && m && !r && !p && d(lm[INDEX[2]], lm[MIDDLE[2]]) / handScale(lm) > 0.25) return 'peace'
  if (!i && !m && !r && !p) return 'fist'
  return 'none'
}

/** pinch point (between thumb and index tips), mirrored */
export function pinchPoint(lm: Pt[]): Pt {
  return { x: 1 - (lm[THUMB_TIP].x + lm[INDEX[2]].x) / 2, y: (lm[THUMB_TIP].y + lm[INDEX[2]].y) / 2 }
}

export function palmCenter(lm: Pt[]): Pt {
  const c = lm[MIDDLE[0]]
  return { x: 1 - (c.x + lm[WRIST].x) / 2, y: (c.y + lm[WRIST].y) / 2 }
}

interface HandMemory {
  pose: Pose
  pinching: boolean
  last?: Pt
}

export class GestureEngine {
  private hands: HandMemory[] = [
    { pose: 'none', pinching: false },
    { pose: 'none', pinching: false }
  ]
  private zoomDist = 0
  private wave: { t: number; x: number }[] = []
  private waveDir = 0
  private waveCooldown = 0
  private peaceUntil = 0

  constructor(public mode: 'studio' | 'pet') {}

  /** Feed one frame of detected hands (0-2). Returns events for this frame. */
  update(hands: Pt[][], t: number): GestureEvent[] {
    const ev: GestureEvent[] = []
    for (let h = 0; h < 2; h++) {
      const lm = hands[h]
      const mem = this.hands[h]
      if (!lm) {
        if (mem.pinching && mem.last) ev.push({ type: 'pinch-end', hand: h, ...mem.last })
        this.hands[h] = { pose: 'none', pinching: false }
        continue
      }
      const pose = classify(lm, mem.pinching)
      const pinching = pose === 'pinch'
      const pp = pinching ? pinchPoint(lm) : palmCenter(lm)
      ev.push({ type: 'cursor', hand: h, x: pp.x, y: pp.y, pose })

      if (pinching && !mem.pinching) ev.push({ type: 'pinch-start', hand: h, ...pp })
      else if (pinching) ev.push({ type: 'pinch-move', hand: h, ...pp })
      else if (mem.pinching && mem.last) ev.push({ type: 'pinch-end', hand: h, ...mem.last })

      if (pose === 'open' && mem.pose === 'open' && mem.last && this.mode === 'studio') {
        const dx = pp.x - mem.last.x
        const dy = pp.y - mem.last.y
        if (Math.abs(dx) + Math.abs(dy) > 0.002) ev.push({ type: 'orbit', dx, dy })
      }

      if (pose === 'peace' && mem.pose !== 'peace' && t >= this.peaceUntil) {
        this.peaceUntil = t + 800
        const c = palmCenter(lm)
        ev.push({ type: 'peace', x: c.x, y: c.y })
      }

      if (this.mode === 'pet') this.petGestures(pose, mem, pp, t, ev)
      this.hands[h] = { pose, pinching, last: pp }
    }

    // two-handed pinch spread = zoom
    const a = this.hands[0]
    const b = this.hands[1]
    if (a.pinching && b.pinching && a.last && b.last) {
      const dist = d(a.last, b.last)
      if (this.zoomDist > 0) {
        const factor = dist / this.zoomDist
        if (Math.abs(factor - 1) > 0.005) ev.push({ type: 'zoom', factor })
      }
      this.zoomDist = dist
    } else this.zoomDist = 0

    return ev
  }

  private petGestures(pose: Pose, mem: HandMemory, p: Pt, t: number, ev: GestureEvent[]): void {
    if (pose !== 'open') return
    const last = mem.pose === 'open' ? mem.last : undefined
    // stroking across the top of the frame = petting her head
    if (last && p.y < 0.32 && last.y < 0.32) {
      const dx = Math.abs(p.x - last.x)
      if (dx > 0.004) ev.push({ type: 'pet', amount: Math.min(0.5, dx * 4) })
    }
    // waving = palm swinging left/right with 3+ reversals within 1.6 s
    if (t < this.waveCooldown) return
    const prev = this.wave[this.wave.length - 1]
    if (!prev) {
      this.wave.push({ t, x: p.x })
      return
    }
    const dx = p.x - prev.x
    if (Math.abs(dx) < 0.03) return
    const dir = Math.sign(dx)
    if (dir !== this.waveDir) {
      this.wave.push({ t, x: p.x })
      this.waveDir = dir
    } else this.wave[this.wave.length - 1] = { t, x: p.x }
    this.wave = this.wave.filter((w) => t - w.t < 1600)
    if (this.wave.length >= 4 && p.y < 0.75) {
      ev.push({ type: 'wave' })
      this.wave = []
      this.waveCooldown = t + 3000
    }
  }
}
