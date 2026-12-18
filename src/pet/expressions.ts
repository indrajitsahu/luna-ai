export interface FaceParams {
  eyeW: number
  eyeH: number
  eyeTilt: number // + = inner corners down
  eyeGap: number
  eyeRound: number
  eyeAsym: number // + = right eye bigger
  gazeX: number // -1..1
  gazeY: number // -1..1
  lidTop: number // 0 open .. 1 closed
  lidTilt: number // + = inner side lower (glare), - = outer lower (sad)
  lidSag: number // droop curvature of upper lid
  lidBot: number // happy cheek lid pushing up
  browY: number // + raised
  browTilt: number // + inner down (angry), - inner up (worried)
  browCurve: number
  browAsym: number // + = right brow higher
  browAlpha: number
  mouthCurve: number // -1 frown .. 1 smile
  mouthOpen: number
  mouthW: number
  mouthWave: number
  mouthX: number
  mouthAlpha: number
  headX: number
  headY: number
  headTilt: number
  squash: number // + wide/short, - tall/thin
  blush: number
  glow: number
  pulse: number
  spiral: number
  heart: number
  breath: number
  shake: number
  cr: number
  cg: number
  cb: number
  // EMO eye primitives (0..1 morph amounts)
  arc: number // happy crescent ^ ^
  star: number // sparkle star eyes
  xeye: number // X X knocked out
  chevron: number // > < flinch
  lidAsym: number // + = left eye lid lower (curious squint)
  eq: number // speaking equalizer on the visor
}

export type Tint = 'cyan' | 'violet' | 'amber' | 'orange' | 'red' | 'rose' | 'pink' | 'sky'

// EMO OLED palette: electric cyan idle/happy, warm amber curious, crimson angry, lavender sleepy, neon pink love
export const TINTS: Record<Tint, [number, number, number]> = {
  cyan: [0, 240, 255],
  violet: [186, 164, 255],
  amber: [255, 184, 64],
  orange: [255, 120, 48],
  red: [255, 36, 72],
  rose: [255, 120, 200],
  pink: [255, 56, 196],
  sky: [96, 170, 255]
}

export function tint(t: Tint): Pick<FaceParams, 'cr' | 'cg' | 'cb'> {
  const [cr, cg, cb] = TINTS[t]
  return { cr, cg, cb }
}

export type Expr = Partial<FaceParams> & { tint?: Tint }

export const NEUTRAL: FaceParams = {
  eyeW: 1,
  eyeH: 1,
  eyeTilt: 0,
  eyeGap: 1,
  eyeRound: 0.5,
  eyeAsym: 0,
  gazeX: 0,
  gazeY: 0,
  lidTop: 0.04,
  lidTilt: 0,
  lidSag: 0.15,
  lidBot: 0,
  browY: 0,
  browTilt: 0,
  browCurve: 0.3,
  browAsym: 0,
  browAlpha: 0.5,
  mouthCurve: 0.35,
  mouthOpen: 0,
  mouthW: 1,
  mouthWave: 0,
  mouthX: 0,
  mouthAlpha: 0.9,
  headX: 0,
  headY: 0,
  headTilt: 0,
  squash: 0,
  blush: 0,
  glow: 1,
  pulse: 0,
  spiral: 0,
  heart: 0,
  breath: 0.3,
  shake: 0,
  ...tint('cyan'),
  arc: 0,
  star: 0,
  xeye: 0,
  chevron: 0,
  lidAsym: 0,
  eq: 0
}

// Every emotion is carried by the eyes alone: geometry, asymmetry, lids, color and EMO shapes.
export const MOODS: Record<string, Expr> = {
  neutral: {},
  calm: { lidTop: 0.14, breath: 0.45 },
  happy: { arc: 1, blush: 0.35, eyeH: 1.02, headY: -0.01 },
  joy: { arc: 1, blush: 0.55, eyeH: 1.08, eyeW: 1.05, headY: -0.015, glow: 1.2 },
  giggle: { arc: 1, blush: 0.75, squash: 0.06, tint: 'rose' },
  curious: { eyeH: 1.12, eyeAsym: 0.16, lidAsym: 0.28, headTilt: 0.13, gazeY: -0.22, tint: 'amber' },
  thinking: { gazeX: 0.5, gazeY: -0.55, lidAsym: 0.3, eyeAsym: 0.08, lidTop: 0.12, headTilt: -0.06, tint: 'amber' },
  // voice session open: crisp attentive EMO look, one eye a touch taller, slight tilt
  focus: { eyeH: 1.12, eyeAsym: 0.1, lidAsym: 0.14, headTilt: 0.06, glow: 1.3, pulse: 0.5, gazeX: 0, gazeY: -0.08 },
  listening: { eyeH: 1.14, eyeAsym: 0.1, lidAsym: 0.15, headTilt: 0.07, glow: 1.25, gazeY: -0.08 },
  surprised: { eyeH: 1.32, eyeW: 1.14, eyeRound: 0.62, squash: -0.08 },
  shocked: { eyeH: 1.42, eyeW: 0.8, eyeRound: 0.7, squash: -0.12, shake: 0.12 },
  drowsy: { lidTop: 0.55, lidSag: 0.4, glow: 0.7, breath: 0.7, tint: 'violet' },
  sleepy: { lidTop: 0.72, lidSag: 0.45, glow: 0.6, breath: 0.9, gazeY: 0.15, tint: 'violet' },
  asleep: { lidTop: 1, lidSag: -0.4, glow: 0.45, breath: 1, headY: 0.02, tint: 'violet' },
  sad: { lidTilt: -0.4, lidTop: 0.28, gazeY: 0.35, eyeH: 0.92, glow: 0.8, tint: 'sky' },
  worried: { lidTilt: -0.3, eyeH: 1.06, eyeW: 0.94, shake: 0.06, tint: 'sky' },
  scared: { eyeH: 1.25, eyeW: 0.82, eyeRound: 0.7, shake: 0.3, tint: 'sky' },
  annoyed: { lidTop: 0.34, lidTilt: 0.42, eyeTilt: 0.06, shake: 0.08, tint: 'red' },
  angry: { lidTop: 0.32, lidTilt: 0.62, eyeTilt: 0.12, glow: 1.25, shake: 0.16, tint: 'red' },
  fuming: { lidTop: 0.38, lidTilt: 0.75, eyeTilt: 0.18, glow: 1.45, shake: 0.6, tint: 'red' },
  sheepish: { arc: 0.4, blush: 0.65, gazeX: -0.35, gazeY: 0.3, tint: 'rose' },
  shy: { arc: 0.35, gazeY: 0.42, gazeX: 0.42, blush: 0.95, eyeH: 0.92, tint: 'rose' },
  love: { heart: 1, blush: 0.6, tint: 'pink' },
  starstruck: { star: 1, glow: 1.35, eyeH: 1.1 },
  smug: { lidTop: 0.38, lidBot: 0.2, lidAsym: -0.15, gazeX: 0.2 },
  suspicious: { lidTop: 0.5, lidBot: 0.32, gazeX: 0.7, eyeAsym: -0.06 },
  skeptical: { eyeAsym: -0.2, lidAsym: -0.3, lidTop: 0.18, gazeX: 0.25 },
  determined: { lidTop: 0.3, lidTilt: 0.35, eyeW: 1.05, glow: 1.2, tint: 'orange' },
  bored: { lidTop: 0.48, lidSag: 0, gazeY: 0.12, glow: 0.8 },
  dreamy: { lidTop: 0.3, gazeX: -0.5, gazeY: -0.55, glow: 1.1, tint: 'violet' },
  dizzy: { spiral: 1, headTilt: 0.1, tint: 'violet' },
  knockedOut: { xeye: 1, glow: 0.9, headTilt: -0.12, squash: 0.08 },
  flinch: { chevron: 1, squash: 0.12, shake: 0.18 },
  excited: { eyeH: 1.2, eyeW: 1.08, glow: 1.35, pulse: 0.6 },
  proud: { arc: 0.85, headTilt: -0.08, gazeY: -0.15, glow: 1.15 },
  confused: { eyeAsym: 0.26, lidAsym: -0.25, headTilt: -0.15, tint: 'amber' },
  pout: { lidTop: 0.22, lidTilt: 0.2, blush: 0.35, gazeX: 0.5, eyeH: 0.9, tint: 'rose' },
  mischief: { lidTop: 0.3, lidBot: 0.28, lidTilt: 0.22, gazeX: 0.25 },
  squint: { lidTop: 0.45, lidBot: 0.35 },
  relieved: { lidTop: 0.42, lidSag: 0.5, arc: 0.3 },
  hum: { arc: 0.9, tint: 'cyan' },
  yawn: { lidTop: 0.78, lidBot: 0.3, eyeW: 1.1, squash: -0.15, tint: 'violet' },
  lowBattery: { lidTop: 0.5, lidSag: 0.3, glow: 0.5, breath: 0.6, tint: 'amber' }
}

export function resolve(e: Expr): Partial<FaceParams> {
  const { tint: t, ...rest } = e
  return t ? { ...rest, ...tint(t) } : rest
}
