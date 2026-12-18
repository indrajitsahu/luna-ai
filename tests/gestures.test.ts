import { describe, expect, it } from 'vitest'
import { classify, GestureEngine, type Pt } from '../src/vision/gestures'

// Builds a synthetic right hand: wrist at bottom, fingers pointing up.
function hand(opts: { ext?: [boolean, boolean, boolean, boolean]; pinch?: boolean; ox?: number; oy?: number; spread?: boolean } = {}): Pt[] {
  const [ie, me, re, pe] = opts.ext ?? [true, true, true, true]
  const ox = opts.ox ?? 0.5
  const oy = opts.oy ?? 0.7
  const lm: Pt[] = Array.from({ length: 21 }, () => ({ x: ox, y: oy }))
  const finger = (base: number, x: number, extended: boolean, spreadX = 0): void => {
    lm[base] = { x: ox + x, y: oy - 0.1 } // mcp
    lm[base + 1] = { x: ox + x + spreadX * 0.3, y: oy - 0.15 } // pip
    lm[base + 2] = { x: ox + x + spreadX * 0.6, y: extended ? oy - 0.2 : oy - 0.11 }
    lm[base + 3] = { x: ox + x + spreadX, y: extended ? oy - 0.25 : oy - 0.08 } // tip
  }
  finger(5, -0.03, ie, opts.spread ? -0.03 : 0)
  finger(9, 0, me, opts.spread ? 0.03 : 0)
  finger(13, 0.03, re)
  finger(17, 0.06, pe)
  lm[4] = opts.pinch ? { ...lm[8] } : { x: ox - 0.12, y: oy - 0.05 }
  return lm
}

describe('classify', () => {
  it('recognises open palm, fist, peace and pinch', () => {
    expect(classify(hand())).toBe('open')
    expect(classify(hand({ ext: [false, false, false, false] }))).toBe('fist')
    expect(classify(hand({ ext: [true, true, false, false], spread: true }))).toBe('peace')
    expect(classify(hand({ pinch: true, ext: [false, true, true, true] }))).toBe('pinch')
    expect(classify([])).toBe('none')
  })
})

describe('GestureEngine', () => {
  it('emits pinch start/move/end with mirrored x', () => {
    const g = new GestureEngine('studio')
    const a = g.update([hand({ pinch: true, ext: [false, true, true, true], ox: 0.3 })], 0)
    const start = a.find((e) => e.type === 'pinch-start')
    expect(start).toBeDefined()
    expect((start as { x: number }).x).toBeGreaterThan(0.5) // mirrored
    expect(g.update([hand({ pinch: true, ext: [false, true, true, true], ox: 0.32 })], 33).some((e) => e.type === 'pinch-move')).toBe(true)
    expect(g.update([hand({ ox: 0.32 })], 66).some((e) => e.type === 'pinch-end')).toBe(true)
  })

  it('emits zoom when two pinching hands spread apart', () => {
    const g = new GestureEngine('studio')
    const p = (ox: number) => hand({ pinch: true, ext: [false, true, true, true], ox })
    g.update([p(0.4), p(0.6)], 0)
    const ev = g.update([p(0.3), p(0.7)], 33)
    const zoom = ev.find((e) => e.type === 'zoom') as { factor: number } | undefined
    expect(zoom && zoom.factor).toBeGreaterThan(1.5)
  })

  it('emits orbit for a moving open palm in studio mode', () => {
    const g = new GestureEngine('studio')
    g.update([hand({ ox: 0.5 })], 0)
    expect(g.update([hand({ ox: 0.45 })], 33).some((e) => e.type === 'orbit')).toBe(true)
  })

  it('detects a wave in pet mode, then cools down', () => {
    const g = new GestureEngine('pet')
    const xs = [0.5, 0.6, 0.45, 0.6, 0.45, 0.6]
    let waved = 0
    xs.forEach((x, i) => (waved += g.update([hand({ ox: x, oy: 0.6 })], i * 150).filter((e) => e.type === 'wave').length))
    expect(waved).toBe(1)
    let again = 0
    xs.forEach((x, i) => (again += g.update([hand({ ox: x, oy: 0.6 })], 1000 + i * 150).filter((e) => e.type === 'wave').length))
    expect(again).toBe(0)
  })

  it('treats a palm stroking across the top of the frame as petting', () => {
    const g = new GestureEngine('pet')
    g.update([hand({ ox: 0.3, oy: 0.3 })], 0)
    const ev = g.update([hand({ ox: 0.36, oy: 0.3 })], 50)
    expect(ev.some((e) => e.type === 'pet')).toBe(true)
  })

  it('emits one peace event per sign', () => {
    const g = new GestureEngine('studio')
    const peace = hand({ ext: [true, true, false, false], spread: true })
    expect(g.update([peace], 0).filter((e) => e.type === 'peace')).toHaveLength(1)
    expect(g.update([peace], 100).filter((e) => e.type === 'peace')).toHaveLength(0)
  })
})
