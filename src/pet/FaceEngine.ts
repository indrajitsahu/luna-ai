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
  shake: [80, 18]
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
    this.drawBrows(rgb, glow)
    this.drawMouth(rgb, glow)
    ctx.restore()

    this.drawFirefly()
    this.particles.draw(ctx, S, rgb, hx, hy, this.time)
  }

  private drawHead(rgb: string, glow: number): void {
    const { ctx, S } = this
    const w = 0.8 * S
    const h = 0.72 * S
    ctx.save()
    ctx.shadowColor = `rgba(${rgb},${0.28 * Math.min(1.5, glow)})`
    ctx.shadowBlur = 0.06 * S
    const grad = ctx.createLinearGradient(0, -h / 2, 0, h / 2)
    grad.addColorStop(0, '#191922')
    grad.addColorStop(1, '#060609')
    ctx.fillStyle = grad
    ctx.beginPath()
    ctx.roundRect(-w / 2, -h / 2, w, h, 0.3 * S)
    ctx.fill()
    ctx.shadowBlur = 0
    ctx.lineWidth = Math.max(1, 0.008 * S)
    ctx.strokeStyle = `rgba(${rgb},0.28)`
    ctx.stroke()
    // gloss
    ctx.fillStyle = 'rgba(255,255,255,0.045)'
    ctx.beginPath()
    ctx.ellipse(-0.12 * S, -0.23 * S, 0.17 * S, 0.06 * S, -0.15, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }

  private drawBlush(amount: number): void {
    if (amount < 0.02) return
    const { ctx, S } = this
    for (const side of [-1, 1]) {
      const x = side * 0.22 * S + this.get('gazeX') * 0.03 * S
      const y = 0.1 * S
      const grad = ctx.createRadialGradient(x, y, 0, x, y, 0.07 * S)
      grad.addColorStop(0, `rgba(255,120,170,${0.6 * Math.min(1, amount)})`)
      grad.addColorStop(1, 'rgba(255,120,170,0)')
      ctx.fillStyle = grad
      ctx.beginPath()
      ctx.ellipse(x, y, 0.07 * S, 0.04 * S, 0, 0, Math.PI * 2)
      ctx.fill()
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
    const eyeAlpha = (1 - spiral) * (1 - heart)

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
        const lidTop = clamp(v('lidTop'), 0, 1.05)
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
        e.globalCompositeOperation = 'source-over'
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

  private drawBrows(rgb: string, glow: number): void {
    const { ctx, S } = this
    const v = (k: Key): number => this.springs[k].value
    const alpha = clamp(v('browAlpha'), 0, 1)
    if (alpha < 0.02) return
    const L = 0.12 * S
    ctx.save()
    ctx.strokeStyle = `rgba(${rgb},${alpha})`
    ctx.lineWidth = 0.024 * S
    ctx.lineCap = 'round'
    ctx.shadowColor = `rgba(${rgb},0.6)`
    ctx.shadowBlur = 0.03 * S * glow
    for (const side of [-1, 1]) {
      const g = this.eyeGeom(side)
      const asym = side > 0 ? v('browAsym') : -v('browAsym') * 0.5
      const x = g.x - v('gazeX') * 0.025 * S
      const y = g.y - g.hh - 0.055 * S - (v('browY') + asym) * 0.05 * S + v('gazeY') * 0.01 * S
      const tilt = v('browTilt') * 0.032 * S
      const curve = v('browCurve') * 0.025 * S
      ctx.save()
      ctx.translate(x, y)
      ctx.scale(-side, 1)
      ctx.beginPath()
      ctx.moveTo(-L / 2, -tilt)
      ctx.quadraticCurveTo(0, Math.min(tilt, -tilt) - curve * 2, L / 2, tilt)
      ctx.stroke()
      ctx.restore()
    }
    ctx.restore()
  }

  private drawMouth(rgb: string, glow: number): void {
    const { ctx, S } = this
    const v = (k: Key): number => this.springs[k].value
    const alpha = clamp(v('mouthAlpha'), 0, 1)
    if (alpha < 0.02) return
    const w = 0.12 * S * Math.max(0.15, v('mouthW'))
    const curve = v('mouthCurve') * 0.045 * S
    const open = Math.max(0, v('mouthOpen')) * 0.09 * S
    const wave = clamp(v('mouthWave'), 0, 1)
    const x0 = v('mouthX') * 0.05 * S + v('gazeX') * 0.03 * S
    const y0 = 0.175 * S + v('gazeY') * 0.02 * S
    const corner = -Math.max(0, curve) * 0.3

    ctx.save()
    ctx.translate(x0, y0)
    ctx.strokeStyle = `rgba(${rgb},${alpha})`
    ctx.fillStyle = `rgba(${rgb},${alpha})`
    ctx.lineWidth = 0.02 * S
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.shadowColor = `rgba(${rgb},0.7)`
    ctx.shadowBlur = 0.03 * S * glow

    if (open > 0.004 * S) {
      ctx.beginPath()
      ctx.moveTo(-w / 2, corner)
      if (wave > 0.02) {
        for (let i = 0; i <= 24; i++) {
          const t = i / 24
          const x = -w / 2 + t * w
          const p = 1 - Math.pow(2 * t - 1, 2)
          ctx.lineTo(x, corner + curve * p + Math.sin(t * Math.PI * 4 + this.time * 10) * wave * 0.008 * S)
        }
      } else ctx.quadraticCurveTo(0, corner + curve * 2, w / 2, corner)
      ctx.quadraticCurveTo(0, corner + (curve + open) * 2, -w / 2, corner)
      ctx.closePath()
      ctx.fill()
      // inner shade for depth
      ctx.shadowBlur = 0
      ctx.fillStyle = 'rgba(10,10,16,0.35)'
      ctx.beginPath()
      ctx.ellipse(0, corner + curve + open * 0.9, w * 0.22, open * 0.35, 0, 0, Math.PI * 2)
      ctx.fill()
    } else {
      ctx.beginPath()
      if (wave > 0.02) {
        for (let i = 0; i <= 24; i++) {
          const t = i / 24
          const x = -w / 2 + t * w
          const p = 1 - Math.pow(2 * t - 1, 2)
          const y = corner + curve * p + Math.sin(t * Math.PI * 4 + this.time * 10) * wave * 0.012 * S
          if (i === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        }
      } else {
        ctx.moveTo(-w / 2, corner)
        ctx.quadraticCurveTo(0, corner + curve * 2, w / 2, corner)
      }
      ctx.stroke()
    }
    ctx.restore()
  }

  private drawFirefly(): void {
    const f = this.firefly
    if (f.a < 0.01) return
    const { ctx, S } = this
    const x = f.x * S
    const y = f.y * S
    const flick = 0.75 + 0.25 * Math.sin(this.time * 23) * Math.sin(this.time * 7)
    ctx.save()
    ctx.globalAlpha = f.a * flick
    const grad = ctx.createRadialGradient(x, y, 0, x, y, 0.06 * S)
    grad.addColorStop(0, 'rgba(230,255,150,0.95)')
    grad.addColorStop(0.25, 'rgba(190,255,120,0.5)')
    grad.addColorStop(1, 'rgba(190,255,120,0)')
    ctx.fillStyle = grad
    ctx.beginPath()
    ctx.arc(x, y, 0.06 * S, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#fbffe0'
    ctx.beginPath()
    ctx.arc(x, y, 0.008 * S, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }
}
