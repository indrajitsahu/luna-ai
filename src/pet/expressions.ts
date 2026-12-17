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
}

export type Tint = 'cyan' | 'violet' | 'amber' | 'orange' | 'red' | 'rose' | 'pink' | 'sky'

export const TINTS: Record<Tint, [number, number, number]> = {
  cyan: [90, 232, 255],
  violet: [176, 140, 255],
  amber: [255, 196, 92],
  orange: [255, 140, 70],
  red: [255, 72, 88],
  rose: [255, 150, 190],
  pink: [255, 110, 180],
  sky: [120, 180, 255]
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
  eyeRound: 0.42,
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
  ...tint('cyan')
}

export const MOODS: Record<string, Expr> = {
  neutral: {},
  calm: { lidTop: 0.12, mouthCurve: 0.25, breath: 0.45 },
  happy: { lidBot: 0.35, mouthCurve: 0.8, browY: 0.15, tint: 'amber' },
  joy: { lidBot: 0.8, mouthCurve: 1, mouthOpen: 0.35, browY: 0.35, eyeH: 1.05, blush: 0.3, tint: 'amber' },
  giggle: { lidBot: 0.7, mouthCurve: 0.9, mouthOpen: 0.25, blush: 0.6, browY: 0.2, tint: 'rose' },
  curious: {
    eyeH: 1.12,
    eyeW: 1.04,
    browY: 0.45,
    browAsym: 0.35,
    eyeAsym: 0.12,
    headTilt: 0.12,
    mouthCurve: 0.1,
    mouthW: 0.7,
    tint: 'violet'
  },
  focus: {
    eyeH: 1.1,
    browY: 0.5,
    browCurve: 0.45,
    browAlpha: 0.85,
    mouthCurve: 0.15,
    mouthW: 0.75,
    glow: 1.3,
    pulse: 1,
    gazeX: 0,
    gazeY: 0
  },
  surprised: { eyeH: 1.3, eyeW: 1.12, eyeRound: 0.5, browY: 0.9, mouthOpen: 0.45, mouthW: 0.55, mouthCurve: 0 },
  shocked: { eyeH: 1.4, eyeW: 0.85, browY: 1, mouthOpen: 0.7, mouthW: 0.5, mouthCurve: -0.2, squash: -0.1 },
  drowsy: { lidTop: 0.5, lidSag: 0.35, browY: -0.1, mouthCurve: 0.1, glow: 0.7, tint: 'violet' },
  asleep: {
    lidTop: 0.98,
    lidSag: -0.6,
    browY: -0.15,
    browAlpha: 0.25,
    mouthCurve: 0.15,
    mouthOpen: 0.08,
    mouthW: 0.5,
    glow: 0.45,
    breath: 1,
    headY: 0.02,
    tint: 'violet'
  },
  sad: { lidTilt: -0.35, lidTop: 0.25, browTilt: -0.6, browY: 0.15, mouthCurve: -0.6, gazeY: 0.3, eyeH: 0.95, tint: 'sky' },
  worried: { browTilt: -0.7, browY: 0.4, eyeH: 1.05, mouthCurve: -0.3, mouthWave: 0.3, mouthW: 0.8, tint: 'sky' },
  scared: {
    eyeH: 1.25,
    eyeW: 0.9,
    browTilt: -0.8,
    browY: 0.6,
    mouthWave: 0.7,
    mouthOpen: 0.15,
    mouthCurve: -0.3,
    shake: 0.3,
    tint: 'sky'
  },
  annoyed: {
    lidTop: 0.35,
    lidTilt: 0.15,
    browTilt: 0.45,
    browY: -0.05,
    browAlpha: 0.8,
    mouthCurve: -0.25,
    mouthW: 0.8,
    mouthX: 0.3,
    tint: 'orange'
  },
  angry: {
    lidTop: 0.3,
    lidTilt: 0.5,
    eyeTilt: 0.12,
    browTilt: 0.9,
    browY: -0.2,
    browAlpha: 1,
    mouthCurve: -0.6,
    mouthW: 0.9,
    glow: 1.2,
    tint: 'red'
  },
  fuming: {
    lidTop: 0.35,
    lidTilt: 0.65,
    eyeTilt: 0.18,
    browTilt: 1.1,
    browY: -0.3,
    browAlpha: 1,
    mouthCurve: -0.8,
    mouthOpen: 0.2,
    mouthWave: 0.4,
    glow: 1.4,
    shake: 0.6,
    tint: 'red'
  },
  sheepish: {
    lidBot: 0.3,
    browTilt: -0.4,
    browY: 0.2,
    mouthCurve: 0.5,
    mouthW: 0.7,
    mouthX: -0.2,
    blush: 0.6,
    gazeX: -0.3,
    gazeY: 0.25,
    tint: 'rose'
  },
  shy: { lidBot: 0.25, gazeY: 0.4, gazeX: 0.4, blush: 0.9, mouthCurve: 0.45, mouthW: 0.6, tint: 'rose' },
  love: { heart: 1, blush: 0.6, mouthCurve: 0.9, browY: 0.3, tint: 'pink' },
  smug: { lidTop: 0.35, mouthX: 0.45, mouthCurve: 0.5, mouthW: 0.8, browAsym: 0.4, browY: 0.1, tint: 'amber' },
  suspicious: {
    lidTop: 0.45,
    lidBot: 0.2,
    browTilt: 0.3,
    browAsym: -0.3,
    mouthCurve: -0.1,
    mouthW: 0.6,
    mouthX: -0.3,
    gazeX: 0.5
  },
  skeptical: { eyeAsym: -0.2, browAsym: 0.6, browY: 0.2, lidTop: 0.2, mouthX: 0.3, mouthCurve: 0 },
  determined: {
    lidTop: 0.28,
    lidTilt: 0.35,
    browTilt: 0.6,
    browY: -0.1,
    mouthCurve: 0.2,
    mouthX: 0.25,
    mouthW: 0.9,
    tint: 'orange'
  },
  bored: { lidTop: 0.45, lidSag: 0, browY: -0.1, mouthCurve: 0, mouthW: 0.6, gazeY: 0.1, glow: 0.8 },
  dreamy: { lidTop: 0.3, gazeX: -0.5, gazeY: -0.55, browY: 0.3, mouthCurve: 0.55, mouthW: 0.7, glow: 1.1, tint: 'violet' },
  dizzy: { spiral: 1, mouthWave: 1, mouthOpen: 0.1, browY: 0.2, browTilt: -0.3, tint: 'violet' },
  excited: { eyeH: 1.18, eyeW: 1.08, browY: 0.6, mouthCurve: 1, mouthOpen: 0.4, glow: 1.3, tint: 'amber' },
  proud: { lidBot: 0.45, browY: 0.25, mouthCurve: 0.8, headTilt: -0.08, gazeY: -0.1, tint: 'amber' },
  confused: {
    eyeAsym: 0.25,
    browAsym: -0.6,
    browTilt: -0.2,
    mouthWave: 0.6,
    mouthW: 0.7,
    headTilt: -0.15,
    tint: 'violet'
  },
  pout: { lidTop: 0.2, browTilt: 0.3, mouthW: 0.45, mouthCurve: -0.4, mouthOpen: 0.05, blush: 0.3, gazeX: 0.5, tint: 'rose' },
  mischief: { lidTop: 0.3, lidBot: 0.25, lidTilt: 0.2, browTilt: 0.4, mouthCurve: 0.9, mouthX: 0.35, tint: 'amber' },
  squint: { lidTop: 0.45, lidBot: 0.35 },
  relieved: { lidTop: 0.4, lidSag: 0.5, mouthCurve: 0.6, browTilt: -0.3, browY: 0.1 },
  hum: { lidBot: 0.6, mouthOpen: 0.18, mouthW: 0.4, mouthCurve: 0.3, tint: 'amber' },
  yawn: { lidTop: 0.75, lidBot: 0.3, mouthOpen: 0.95, mouthW: 0.75, mouthCurve: -0.1, browY: 0.3, squash: -0.15 }
}

export function resolve(e: Expr): Partial<FaceParams> {
  const { tint: t, ...rest } = e
  return t ? { ...rest, ...tint(t) } : rest
}
