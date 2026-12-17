export type ParticleKind =
  | 'sparkle'
  | 'zzz'
  | 'vein'
  | 'question'
  | 'exclaim'
  | 'star'
  | 'sweat'
  | 'heart'
  | 'note'
  | 'puff'
  | 'dust'

export interface EmitOpts {
  x?: number
  y?: number
  vx?: number
  vy?: number
  size?: number
  life?: number
  count?: number
}

interface Particle {
  kind: ParticleKind
  x: number
  y: number
  vx: number
  vy: number
  age: number
  life: number
  size: number
  rot: number
  vr: number
  phase: number
  side: number
}

const rnd = (a: number, b: number): number => a + Math.random() * (b - a)

// All positions are in unit space (fraction of the canvas), relative to the head center
// passed at emit time, so particles scale with the pet window.
export class ParticleSystem {
  private list: Particle[] = []

  get count(): number {
    return this.list.length
  }

  emit(kind: ParticleKind, hx: number, hy: number, o: EmitOpts = {}): void {
    const n = o.count ?? 1
    for (let i = 0; i < n; i++) this.list.push(this.make(kind, hx, hy, o, i, n))
    if (this.list.length > 160) this.list.splice(0, this.list.length - 160)
  }

  private make(kind: ParticleKind, hx: number, hy: number, o: EmitOpts, i: number, n: number): Particle {
    const side = Math.random() < 0.5 ? -1 : 1
    const p: Particle = {
      kind,
      x: hx,
      y: hy,
      vx: 0,
      vy: 0,
      age: 0,
      life: 1,
      size: 0.05,
      rot: rnd(0, Math.PI * 2),
      vr: rnd(-2, 2),
      phase: rnd(0, Math.PI * 2),
      side
    }
    switch (kind) {
      case 'sparkle': {
        const a = rnd(0, Math.PI * 2)
        const r = rnd(0.25, 0.44)
        p.x = hx + Math.cos(a) * r
        p.y = hy + Math.sin(a) * r * 0.9
        p.vy = -0.04
        p.life = rnd(0.6, 1.1)
        p.size = rnd(0.022, 0.042)
        break
      }
      case 'zzz':
        p.x = hx + 0.2
        p.y = hy - 0.22
        p.vx = 0.045
        p.vy = -0.085
        p.life = 2.6
        p.size = 0.05
        break
      case 'vein':
        p.x = hx + 0.26
        p.y = hy - 0.27
        p.life = 1.3
        p.size = 0.06
        break
      case 'question':
      case 'exclaim':
        p.x = hx + 0.3
        p.y = hy - 0.3
        p.vy = -0.02
        p.life = kind === 'question' ? 1.7 : 1.1
        p.size = 0.11
        break
      case 'star':
        p.x = hx
        p.y = hy - 0.38
        p.phase = (i / n) * Math.PI * 2
        p.life = 2.6
        p.size = 0.035
        break
      case 'sweat':
        p.x = hx + 0.32 * side
        p.y = hy - 0.2
        p.vy = 0.03
        p.life = 1.6
        p.size = 0.04
        break
      case 'heart':
        p.x = hx + rnd(-0.22, 0.22)
        p.y = hy - 0.2
        p.vy = -0.13
        p.life = 1.7
        p.size = rnd(0.03, 0.05)
        break
      case 'note':
        p.x = hx + 0.3 * side
        p.y = hy - 0.08
        p.vx = 0.04 * side
        p.vy = -0.1
        p.life = 1.9
        p.size = 0.045
        break
      case 'puff':
        p.x = hx + 0.34 * side
        p.y = hy - 0.28
        p.vx = 0.09 * side
        p.vy = -0.07
        p.life = 0.8
        p.size = 0.03
        break
      case 'dust':
        p.x = hx + rnd(0.12, 0.3) * side
        p.y = hy + 0.38
        p.vx = rnd(0.08, 0.2) * side
        p.vy = -0.02
        p.life = 0.6
        p.size = rnd(0.012, 0.022)
        break
    }
    if (o.x !== undefined) p.x = o.x
    if (o.y !== undefined) p.y = o.y
    if (o.vx !== undefined) p.vx = o.vx
    if (o.vy !== undefined) p.vy = o.vy
    if (o.size !== undefined) p.size = o.size
    if (o.life !== undefined) p.life = o.life
    return p
  }

  clear(fast = false): void {
    if (fast) this.list = []
    else for (const p of this.list) p.life = Math.min(p.life, p.age + 0.25)
  }

  update(dt: number): void {
    for (const p of this.list) {
      p.age += dt
      p.x += p.vx * dt
      p.y += p.vy * dt
      p.rot += p.vr * dt
      if (p.kind === 'sweat') p.vy += 0.12 * dt
      if (p.kind === 'heart' || p.kind === 'note') p.x += Math.sin(p.age * 5 + p.phase) * 0.03 * dt
      if (p.kind === 'puff') p.size += 0.06 * dt
      if (p.kind === 'zzz') p.size += 0.012 * dt
      if (p.kind === 'dust') p.vy += 0.1 * dt
    }
    this.list = this.list.filter((p) => p.age < p.life)
  }

  draw(ctx: CanvasRenderingContext2D, S: number, rgb: string, hx: number, hy: number, time: number): void {
    for (const p of this.list) {
      const t = p.age / p.life
      const fadeIn = Math.min(1, p.age / 0.12)
      const alpha = fadeIn * (t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1)
      const x = p.x * S
      const y = p.y * S
      const s = p.size * S
      ctx.save()
      ctx.globalAlpha = Math.max(0, alpha)
      switch (p.kind) {
        case 'sparkle':
          drawSparkle(ctx, x, y, s * (0.6 + 0.4 * Math.sin(p.age * 14 + p.phase)), p.rot, '#fff6d8')
          break
        case 'zzz':
          ctx.fillStyle = `rgba(${rgb},0.9)`
          ctx.font = `700 ${Math.round(s)}px system-ui, sans-serif`
          ctx.translate(x, y)
          ctx.rotate(-0.2 + Math.sin(p.age * 2) * 0.15)
          ctx.fillText('z', 0, 0)
          break
        case 'vein': {
          const k = 1 + Math.sin(p.age * 18) * 0.12
          drawVein(ctx, x, y, s * k)
          break
        }
        case 'question':
        case 'exclaim':
          ctx.translate(x, y + Math.sin(p.age * 6) * s * 0.08)
          ctx.rotate(Math.sin(p.age * 4) * 0.15)
          ctx.fillStyle = `rgb(${rgb})`
          ctx.shadowColor = `rgba(${rgb},0.8)`
          ctx.shadowBlur = s * 0.4
          ctx.font = `800 ${Math.round(s)}px system-ui, sans-serif`
          ctx.textAlign = 'center'
          ctx.fillText(p.kind === 'question' ? '?' : '!', 0, 0)
          break
        case 'star': {
          const a = p.phase + time * 4.5
          const sx = hx * S + Math.cos(a) * 0.25 * S
          const sy = (hy - 0.36) * S + Math.sin(a) * 0.06 * S
          ctx.globalAlpha *= 0.6 + 0.4 * ((Math.sin(a) + 1) / 2)
          drawStar(ctx, sx, sy, s, a * 2)
          break
        }
        case 'sweat':
          drawDrop(ctx, x, y, s)
          break
        case 'heart':
          ctx.fillStyle = '#ff6fb0'
          ctx.shadowColor = 'rgba(255,111,176,0.7)'
          ctx.shadowBlur = s * 0.5
          heartPath(ctx, x, y, s)
          ctx.fill()
          break
        case 'note':
          drawNote(ctx, x, y, s, `rgb(${rgb})`)
          break
        case 'puff':
          ctx.fillStyle = 'rgba(200,200,215,0.55)'
          for (let k = 0; k < 3; k++) {
            ctx.beginPath()
            ctx.arc(x + (k - 1) * s * 0.7, y + (k % 2) * s * 0.4, s * (0.7 + k * 0.15), 0, Math.PI * 2)
            ctx.fill()
          }
          break
        case 'dust':
          ctx.fillStyle = 'rgba(190,190,210,0.6)'
          ctx.beginPath()
          ctx.arc(x, y, s, 0, Math.PI * 2)
          ctx.fill()
          break
      }
      ctx.restore()
    }
  }
}

function drawSparkle(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, rot: number, c: string): void {
  ctx.translate(x, y)
  ctx.rotate(rot)
  ctx.fillStyle = c
  ctx.shadowColor = c
  ctx.shadowBlur = s
  ctx.beginPath()
  for (let i = 0; i < 8; i++) {
    const r = i % 2 ? s * 0.25 : s
    const a = (i * Math.PI) / 4
    ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r)
  }
  ctx.closePath()
  ctx.fill()
}

function drawStar(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, rot: number): void {
  ctx.translate(x, y)
  ctx.rotate(rot)
  ctx.fillStyle = '#ffe27a'
  ctx.shadowColor = '#ffd23f'
  ctx.shadowBlur = s
  ctx.beginPath()
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? s * 0.45 : s
    const a = (i * Math.PI) / 5 - Math.PI / 2
    ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r)
  }
  ctx.closePath()
  ctx.fill()
}

function drawVein(ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  ctx.translate(x, y)
  ctx.strokeStyle = '#ff4d5e'
  ctx.lineWidth = s * 0.22
  ctx.lineCap = 'round'
  ctx.shadowColor = 'rgba(255,60,80,0.8)'
  ctx.shadowBlur = s * 0.4
  const g = s * 0.15
  for (let k = 0; k < 4; k++) {
    ctx.save()
    ctx.rotate((k * Math.PI) / 2)
    ctx.beginPath()
    ctx.moveTo(g, s * 0.55)
    ctx.quadraticCurveTo(g, g, s * 0.55, g)
    ctx.stroke()
    ctx.restore()
  }
}

function drawDrop(ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  ctx.translate(x, y)
  ctx.fillStyle = 'rgba(140,215,255,0.9)'
  ctx.beginPath()
  ctx.moveTo(0, -s)
  ctx.bezierCurveTo(s * 0.7, -s * 0.1, s * 0.7, s * 0.7, 0, s * 0.7)
  ctx.bezierCurveTo(-s * 0.7, s * 0.7, -s * 0.7, -s * 0.1, 0, -s)
  ctx.fill()
  ctx.fillStyle = 'rgba(255,255,255,0.7)'
  ctx.beginPath()
  ctx.arc(-s * 0.18, s * 0.2, s * 0.14, 0, Math.PI * 2)
  ctx.fill()
}

function drawNote(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, c: string): void {
  ctx.translate(x, y)
  ctx.rotate(-0.15)
  ctx.fillStyle = c
  ctx.strokeStyle = c
  ctx.shadowColor = c
  ctx.shadowBlur = s * 0.5
  ctx.lineWidth = s * 0.12
  ctx.beginPath()
  ctx.ellipse(0, 0, s * 0.32, s * 0.24, -0.4, 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(s * 0.28, -s * 0.05)
  ctx.lineTo(s * 0.28, -s)
  ctx.quadraticCurveTo(s * 0.55, -s * 0.8, s * 0.65, -s * 0.5)
  ctx.stroke()
}

export function heartPath(ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  ctx.beginPath()
  ctx.moveTo(x, y + s * 0.85)
  ctx.bezierCurveTo(x - s * 1.25, y + s * 0.05, x - s * 0.75, y - s * 0.95, x, y - s * 0.35)
  ctx.bezierCurveTo(x + s * 0.75, y - s * 0.95, x + s * 1.25, y + s * 0.05, x, y + s * 0.85)
  ctx.closePath()
}
