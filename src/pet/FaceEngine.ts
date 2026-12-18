import { NEUTRAL, type FaceParams } from './expressions'
import { heartPath, ParticleSystem, type EmitOpts, type ParticleKind } from './particles'

type Key = keyof FaceParams

class Spring {
  value: number
  target: number
  vel = 0
  constructor(
    v: number,
    public k: number,
    public d: number
  ) {
    this.value = v
    this.target = v
  }
  step(dt: number): void {
    const a = this.k * (this.target - this.value) - this.d * this.vel
    this.vel += a * dt
    this.value += this.vel * dt
  }
}

// [stiffness, damping] - lower damping = more overshoot / jelly
const SPRING_CFG: Partial<Record<Key, [number, number]>> = {
  gazeX: [280, 24],
  gazeY: [280, 24],
  eyeW: [240, 14],
  eyeH: [240, 14],
  lidTop: [340, 30],
  lidBot: [220, 22],
  lidTilt: [220, 22],
  lidSag: [180, 22],
  mouthOpen: [480, 34],
  mouthCurve: [240, 20],
  mouthW: [260, 18],
  mouthWave: [120, 20],
  mouthX: [180, 20],
  squash: [260, 8],
  headX: [150, 15],
  headY: [150, 15],
  headTilt: [140, 12],
  browY: [220, 16],
  browTilt: [220, 18],
  cr: [40, 13],
  cg: [40, 13],
  cb: [40, 13],
  glow: [60, 14],
  blush: [50, 14],
  spiral: [90, 18],
  heart: [180, 14],
  breath: [30, 12],
  shake: [80, 18],
  arc: [200, 15],
  star: [170, 13],
  xeye: [200, 16],
  chevron: [320, 18],
  lidAsym: [220, 20],
  eq: [90, 16]
}

const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))

export class FaceEngine {
  readonly particles = new ParticleSystem()
  firefly = { x: 0.5, y: 0.3, a: 0 }
  autoBlink = true
  onTick?: (dt: number, now: number) => void

  private springs = {} as Record<Key, Spring>
  private ctx: CanvasRenderingContext2D
  private eyeCanvas = document.createElement('canvas')
  private eyeCtx: CanvasRenderingContext2D
  private S = 280
  private dpr = 1
  private time = 0
  private last = 0
  private raf = 0
  private blinkAt = -1
  private blinkDur = 0.17
  private nextBlink = 2
  private jitter = { x: 0, y: 0 }

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!
    this.eyeCtx = this.eyeCanvas.getContext('2d')!
    for (const k of Object.keys(NEUTRAL) as Key[]) {
      const [s, d] = SPRING_CFG[k] ?? [200, 20]
      this.springs[k] = new Spring(NEUTRAL[k], s, d)
    }
    this.resize()
  }

  start(): void {
    const loop = (ts: number): void => {
      const dt = this.last ? Math.min(0.05, (ts - this.last) / 1000) : 1 / 60
      this.last = ts
      this.frame(dt, ts)
      this.raf = requestAnimationFrame(loop)
    }
    this.raf = requestAnimationFrame(loop)
  }

  stop(): void {
    cancelAnimationFrame(this.raf)
  }

  resize(): void {
    const r = this.canvas.getBoundingClientRect()
    this.S = Math.max(40, Math.min(r.width, r.height))
    this.dpr = window.devicePixelRatio || 1
    const px = Math.round(this.S * this.dpr)
    for (const c of [this.canvas, this.eyeCanvas]) {
      c.width = px
      c.height = px
    }
  }

  setTargets(p: FaceParams): void {
    for (const k in p) this.springs[k as Key].target = p[k as Key]
  }

  get(k: Key): number {
    return this.springs[k].value
  }

  /** add velocity to a spring for squash/stretch pops */
  kick(k: Key, vel: number): void {
    this.springs[k].vel += vel
  }

  blink(dur = 0.17): void {
    if (this.blinkAt >= 0) return
    this.blinkAt = this.time
    this.blinkDur = dur
  }

  /** head center in unit coords (for particle anchoring) */
  head(): { x: number; y: number } {
    return { x: 0.5 + this.get('headX'), y: 0.52 + this.get('headY') }
  }

  emit(kind: ParticleKind, o?: EmitOpts): void {
    const h = this.head()
    this.particles.emit(kind, h.x, h.y, o)
  }

  private blinkAmount(): number {
    if (this.blinkAt < 0) return 0
    const t = (this.time - this.blinkAt) / this.blinkDur
    if (t >= 1) {
      this.blinkAt = -1
      return 0
    }
    // fast close, slower open
    return t < 0.35 ? t / 0.35 : 1 - (t - 0.35) / 0.65
  }

  private frame(dt: number, now: number): void {
    this.time += dt
    this.onTick?.(dt, now)

    if (this.autoBlink) {
      this.nextBlink -= dt
      if (this.nextBlink <= 0) {
        this.blink()
        if (Math.random() < 0.18) setTimeout(() => this.blink(0.14), 230)
        this.nextBlink = 1.8 + Math.random() * 4.5
      }
    }

    // substep springs for stability with stiff values
    const steps = dt > 1 / 50 ? 2 : 1
    for (let i = 0; i < steps; i++) for (const k in this.springs) this.springs[k as Key].step(dt / steps)

    const shake = this.get('shake')
    this.jitter.x = shake > 0.02 ? (Math.random() - 0.5) * shake * 0.025 : 0
    this.jitter.y = shake > 0.02 ? (Math.random() - 0.5) * shake * 0.02 : 0

    this.particles.update(dt)
    this.draw()
  }

  private draw(): void {
    const { ctx, S, dpr } = this
    const v = (k: Key): number => this.springs[k].value
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    const r = clamp(Math.round(v('cr')), 0, 255)
    const g = clamp(Math.round(v('cg')), 0, 255)
    const b = clamp(Math.round(v('cb')), 0, 255)
    const rgb = `${r},${g},${b}`
    const glow = Math.max(0, v('glow')) * (1 + v('pulse') * 0.28 * Math.sin(this.time * 4))

    const breath = v('breath')
    const breathPhase = Math.sin((this.time * Math.PI * 2) / (breath > 0.7 ? 4.2 : 3.2))
    const hx = 0.5 + v('headX') + this.jitter.x
    const hy = 0.52 + v('headY') + this.jitter.y + breathPhase * breath * 0.006
    const sq = clamp(v('squash'), -0.6, 0.6)
    const sx = 1 + sq * 0.35
    const sy = (1 - sq * 0.35) * (1 + breathPhase * breath * 0.012)

    ctx.save()
    ctx.translate(hx * S, hy * S)
    ctx.rotate(v('headTilt'))
    ctx.scale(sx, sy)

    this.drawHead(rgb, glow)
    this.drawBlush(v('blush'))
    this.drawEyes(rgb, glow)
    this.drawEqualizer(rgb, glow)
    ctx.restore()

    this.drawFirefly()
    this.particles.draw(ctx, S, rgb, hx, hy, this.time)
  }

  private drawHead(rgb: string, glow: number): void {
    const { ctx, S } = this
    const w = 0.8 * S
    const h = 0.72 * S
    ctx.save()
    // shell
    ctx.shadowColor = `rgba(${rgb},${0.22 * Math.min(1.5, glow)})`
    ctx.shadowBlur = 0.06 * S
    const shell = ctx.createLinearGradient(0, -h / 2, 0, h / 2)
    shell.addColorStop(0, '#2a2c33')
    shell.addColorStop(0.5, '#15161b')
    shell.addColorStop(1, '#0b0c10')
    ctx.fillStyle = shell
    ctx.beginPath()
    ctx.roundRect(-w / 2, -h / 2, w, h, 0.3 * S)
    ctx.fill()
    ctx.shadowBlur = 0
    // pitch-black glossy OLED visor
    const vw = w * 0.86
    const vh = h * 0.8
    ctx.fillStyle = '#050608'
    ctx.beginPath()
    ctx.roundRect(-vw / 2, -vh / 2, vw, vh, 0.24 * S)
    ctx.fill()
    ctx.lineWidth = Math.max(1, 0.006 * S)
    ctx.strokeStyle = 'rgba(255,255,255,0.07)'
    ctx.stroke()
    // soft inner glow from the eyes on the glass
    const inner = ctx.createRadialGradient(0, -0.02 * S, 0, 0, -0.02 * S, vw * 0.55)
    inner.addColorStop(0, `rgba(${rgb},${0.07 * Math.min(1.4, glow)})`)
    inner.addColorStop(1, `rgba(${rgb},0)`)
    ctx.fillStyle = inner
    ctx.fill()
    // glass reflection
    ctx.save()
    ctx.clip()
    const gloss = ctx.createLinearGradient(-vw / 2, -vh / 2, vw * 0.1, vh * 0.1)
    gloss.addColorStop(0, 'rgba(255,255,255,0.09)')
    gloss.addColorStop(0.45, 'rgba(255,255,255,0.025)')
    gloss.addColorStop(0.46, 'rgba(255,255,255,0)')
    ctx.fillStyle = gloss
    ctx.fillRect(-vw / 2, -vh / 2, vw, vh)
    ctx.restore()
    ctx.restore()
  }

  private drawBlush(amount: number): void {
    if (amount < 0.02) return
    const { ctx, S } = this
    const a = Math.min(1, amount)
    for (const side of [-1, 1]) {
      const g = this.eyeGeom(side)
      const y = g.y + g.hh + 0.045 * S
      for (const dx of [-0.022, 0, 0.022]) {
        const x = g.x + dx * S * side
        ctx.save()
        ctx.shadowColor = 'rgba(255,70,170,0.9)'
        ctx.shadowBlur = 0.03 * S
        ctx.fillStyle = `rgba(255,90,180,${0.85 * a})`
        ctx.beginPath()
        ctx.arc(x, y + (dx === 0 ? 0.004 * S : 0), 0.0085 * S, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      }
    }
  }

  private eyeGeom(side: number): { x: number; y: number; hw: number; hh: number; sx: number; sy: number } {
    const S = this.S
    const v = (k: Key): number => this.springs[k].value
    const gx = v('gazeX')
    const gy = v('gazeY')
    const gvx = this.springs.gazeX.vel
    const gvy = this.springs.gazeY.vel
    // perspective: eye on the gaze side grows a little
    const persp = 1 + clamp(gx, -1, 1) * side * 0.09
    const asym = side > 0 ? 1 + v('eyeAsym') : 1 - v('eyeAsym') * 0.5
    const hw = 0.075 * S * Math.max(0.2, v('eyeW')) * persp * asym
    const hh = 0.11 * S * Math.max(0.2, v('eyeH')) * persp * asym
    // squash & stretch along saccade direction
    const sx = 1 + clamp(Math.abs(gvx) * 0.016 - Math.abs(gvy) * 0.007, -0.15, 0.25)
    const sy = 1 + clamp(Math.abs(gvy) * 0.016 - Math.abs(gvx) * 0.007, -0.15, 0.25)
    return {
      x: side * 0.17 * S * v('eyeGap') + gx * 0.07 * S,
      y: -0.025 * S + gy * 0.055 * S,
      hw,
      hh,
      sx,
      sy
    }
  }

  private drawEyes(rgb: string, glow: number): void {
    const { ctx, eyeCtx: e, S } = this
    const v = (k: Key): number => this.springs[k].value
    const blink = this.blinkAmount()
    const spiral = clamp(v('spiral'), 0, 1)
    const heart = clamp(v('heart'), 0, 1)
    const star = clamp(v('star'), 0, 1)
    const xeye = clamp(v('xeye'), 0, 1)
    const chev = clamp(v('chevron'), 0, 1)
    const arc = clamp(v('arc'), 0, 1)
    const eyeAlpha = (1 - spiral) * (1 - heart) * (1 - star) * (1 - xeye) * (1 - chev)

    e.setTransform(1, 0, 0, 1, 0, 0)
    e.clearRect(0, 0, this.eyeCanvas.width, this.eyeCanvas.height)
    e.setTransform(ctx.getTransform())

    for (const side of [-1, 1]) {
      const g = this.eyeGeom(side)
      const hw = g.hw
      const hh = g.hh * (1 - blink * 0.12)
      e.save()
      e.translate(g.x, g.y)
      e.scale(-side * g.sx, g.sy) // local +x points toward face center
      e.rotate(v('eyeTilt'))

      if (eyeAlpha > 0.01) {
        e.globalAlpha = eyeAlpha
        e.fillStyle = `rgb(${rgb})`
        e.beginPath()
        e.roundRect(-hw, -hh, hw * 2, hh * 2, Math.min(hw, hh) * clamp(v('eyeRound'), 0.1, 1) * 2)
        e.fill()

        // highlights
        e.globalCompositeOperation = 'source-atop'
        e.fillStyle = 'rgba(255,255,255,0.55)'
        e.beginPath()
        e.arc(-hw * 0.38, -hh * 0.5, Math.min(hw, hh) * 0.22, 0, Math.PI * 2)
        e.fill()
        e.fillStyle = 'rgba(255,255,255,0.3)'
        e.beginPath()
        e.arc(-hw * 0.05, -hh * 0.2, Math.min(hw, hh) * 0.1, 0, Math.PI * 2)
        e.fill()

        // eyelids carve the shape
        e.globalCompositeOperation = 'destination-out'
        e.globalAlpha = 1
        e.fillStyle = '#000'
        const lidTop = clamp(v('lidTop') + (side < 0 ? Math.max(0, v('lidAsym')) : Math.max(0, -v('lidAsym'))), 0, 1.05)
        const top = lidTop + (1.06 - lidTop) * blink
        if (top > 0.005) {
          const tilt = v('lidTilt') * hh * 0.9
          const base = -hh + top * hh * 2.1
          const sag = v('lidSag') * hh * 0.6 * Math.min(1, top * 2)
          e.beginPath()
          e.moveTo(-hw - 2, -hh * 3)
          e.lineTo(hw + 2, -hh * 3)
          e.lineTo(hw + 2, base + tilt)
          e.quadraticCurveTo(0, base + sag * 2, -hw - 2, base - tilt)
          e.closePath()
          e.fill()
        }
        const bot = clamp(v('lidBot'), 0, 1)
        if (bot > 0.005) {
          const edge = hh - bot * hh * 0.7
          const peak = hh - bot * hh * 2.6
          e.beginPath()
          e.moveTo(-hw - 2, hh * 3)
          e.lineTo(hw + 2, hh * 3)
          e.lineTo(hw + 2, edge)
          e.quadraticCurveTo(0, peak, -hw - 2, edge)
          e.closePath()
          e.fill()
        }
        // happy crescent: an ellipse bites the lower part away, leaving ^ arcs
        if (arc > 0.01) {
          e.beginPath()
          // slides up from below; at arc=1 it leaves a thick arch with rounded legs
          e.ellipse(0, hh * (3 - arc * 2.5), hw * 0.98, hh * 1.08, 0, 0, Math.PI * 2)
          e.fill()
        }
        e.globalCompositeOperation = 'source-over'
        // EMO closed eye: a thin glowing line where the lids meet
        const closed = clamp((top - 0.82) / 0.2, 0, 1)
        if (closed > 0.01) {
          const y = -hh + Math.min(top, 1) * hh * 2.1 - hh * 0.04
          e.globalAlpha = eyeAlpha * closed
          e.fillStyle = `rgb(${rgb})`
          e.beginPath()
          e.roundRect(-hw * 1.02, Math.min(y, hh * 0.9) - 0.009 * S, hw * 2.04, 0.018 * S, 0.009 * S)
          e.fill()
        }
      }

      const lw = 0.03 * S
      e.lineCap = 'round'
      e.lineJoin = 'round'
      if (star > 0.01) {
        // four-point sparkle star that twinkles
        e.globalAlpha = star
        e.fillStyle = `rgb(${rgb})`
        const r = Math.max(hw, hh * 0.75) * (1.05 + Math.sin(this.time * 8 + side) * 0.08)
        e.save()
        e.rotate(Math.sin(this.time * 2) * 0.15)
        e.beginPath()
        for (let i = 0; i < 8; i++) {
          const ang = (i / 8) * Math.PI * 2 - Math.PI / 2
          const rr = i % 2 === 0 ? r : r * 0.28
          e.lineTo(Math.cos(ang) * rr, Math.sin(ang) * rr)
        }
        e.closePath()
        e.fill()
        e.restore()
      }
      if (xeye > 0.01) {
        e.globalAlpha = xeye
        e.strokeStyle = `rgb(${rgb})`
        e.lineWidth = lw
        const r = Math.min(hw, hh) * 0.95 * xeye
        e.beginPath()
        e.moveTo(-r, -r)
        e.lineTo(r, r)
        e.moveTo(r, -r)
        e.lineTo(-r, r)
        e.stroke()
      }
      if (chev > 0.01) {
        // local +x points to the face center, so this draws > on the left eye and < on the right
        e.globalAlpha = chev
        e.strokeStyle = `rgb(${rgb})`
        e.lineWidth = lw
        const r = Math.min(hw * 1.1, hh * 0.8)
        e.beginPath()
        e.moveTo(-r * 0.7, -r)
        e.lineTo(r * 0.7, 0)
        e.lineTo(-r * 0.7, r)
        e.stroke()
      }

      if (heart > 0.01) {
        e.globalAlpha = heart
        e.fillStyle = '#ff6fb0'
        const s = Math.max(hw, hh * 0.7) * 0.95 * (1 + Math.sin(this.time * 9) * 0.07)
        heartPath(e, 0, 0, s)
        e.fill()
      }

      if (spiral > 0.01) {
        e.globalAlpha = spiral
        e.strokeStyle = `rgb(${rgb})`
        e.lineWidth = 0.016 * S
        e.lineCap = 'round'
        e.rotate(this.time * 7)
        e.beginPath()
        const turns = 3
        const max = Math.max(hw, hh * 0.8) * 1.05
        for (let i = 0; i <= 90; i++) {
          const t = i / 90
          const a = t * turns * Math.PI * 2
          e.lineTo(Math.cos(a) * t * max, Math.sin(a) * t * max)
        }
        e.stroke()
      }
      e.restore()
    }

    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.shadowColor = `rgba(${rgb},0.85)`
    ctx.shadowBlur = 0.055 * S * this.dpr * glow
    ctx.drawImage(this.eyeCanvas, 0, 0)
    ctx.restore()
  }

  /** Glowing equalizer along the bottom edge of the visor, only while Luna is speaking. */
  private drawEqualizer(rgb: string, glow: number): void {
    const eq = clamp(this.get('eq'), 0, 1)
    if (eq < 0.02) return
    const { ctx, S } = this
    const level = clamp(this.get('mouthOpen'), 0, 1)
    const bars = 9
    const gap = 0.018 * S
    const bw = 0.012 * S
    const y0 = 0.2 * S
    ctx.save()
    ctx.globalAlpha = eq
    ctx.fillStyle = `rgb(${rgb})`
    ctx.shadowColor = `rgba(${rgb},0.9)`
    ctx.shadowBlur = 0.03 * S * glow
    for (let i = 0; i < bars; i++) {
      const c = i - (bars - 1) / 2
      const env = 1 - Math.abs(c) / ((bars + 1) / 2)
      const n = 0.5 + 0.5 * Math.sin(this.time * (13 + i * 2.3) + i * 1.7) * Math.sin(this.time * 5.1 + i)
      const h = Math.max(0.006 * S, (0.012 + level * env * (0.35 + 0.65 * n) * 0.07) * S)
      ctx.beginPath()
      ctx.roundRect(c * gap - bw / 2, y0 - h / 2, bw, h, bw / 2)
      ctx.fill()
    }
    ctx.restore()
  }

  /** Tiny glowing pixel bug (chased during idle). */
  private drawFirefly(): void {
    const f = this.firefly
    if (f.a < 0.01) return
    const { ctx, S } = this
    const x = f.x * S
    const y = f.y * S
    const flick = 0.75 + 0.25 * Math.sin(this.time * 23) * Math.sin(this.time * 7)
    ctx.save()
    ctx.globalAlpha = f.a * flick
    const grad = ctx.createRadialGradient(x, y, 0, x, y, 0.05 * S)
    grad.addColorStop(0, 'rgba(120,255,200,0.7)')
    grad.addColorStop(1, 'rgba(120,255,200,0)')
    ctx.fillStyle = grad
    ctx.beginPath()
    ctx.arc(x, y, 0.05 * S, 0, Math.PI * 2)
    ctx.fill()
    // pixel body + flapping pixel wings
    const px = Math.max(1, 0.011 * S)
    const flap = Math.sin(this.time * 40) > 0 ? 1 : 0
    ctx.fillStyle = '#d8fff0'
    ctx.fillRect(x - px / 2, y - px / 2, px, px)
    ctx.fillStyle = 'rgba(160,255,220,0.85)'
    ctx.fillRect(x - px * 1.5, y - px * (0.5 + flap), px, px)
    ctx.fillRect(x + px * 0.5, y - px * (0.5 + flap), px, px)
    ctx.restore()
  }
}
