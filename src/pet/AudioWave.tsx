// Siri-style fluid wave along the bottom of the pet: translucent ribbons pinned to a thin line at both
// edges, swelling in the middle with the live audio level (the user's mic while listening, Luna's voice
// while she talks). 60 fps canvas; draws nothing while hidden.
import { useEffect, useRef } from 'react'

interface Ribbon {
  rgb: string
  freq: number
  speed: number
  amp: number
  phase: number
}

const RIBBONS: Ribbon[] = [
  { rgb: '0,240,255', freq: 1.6, speed: 2.4, amp: 1, phase: 0 },
  { rgb: '150,90,255', freq: 2.3, speed: -1.9, amp: 0.82, phase: 1.7 },
  { rgb: '255,60,180', freq: 1.95, speed: 3.1, amp: 0.7, phase: 3.1 },
  { rgb: '80,255,190', freq: 2.8, speed: -2.7, amp: 0.55, phase: 4.4 }
]

/** 1 at the centre, smoothly pinched to 0 at both ends (x in -1..1). */
export function waveEnvelope(x: number): number {
  const k = 4
  const t = x * 2
  return Math.pow(k / (k + t * t * t * t), 2) * (1 - x * x)
}

export interface WaveLevels {
  /** 0..1 loudness right now */
  level(): number
  /** wave should be on screen (listening / speaking) */
  active(): boolean
}

export function AudioWave({ source, overGif, style }: { source: WaveLevels; overGif: boolean; style: React.CSSProperties }): React.JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null)
  const fadeRef = useRef<HTMLDivElement>(null)
  const srcRef = useRef(source)
  srcRef.current = source

  useEffect(() => {
    const c = ref.current!
    const ctx = c.getContext('2d')!
    let raf = 0
    let last = 0
    let t = 0
    let amp = 0
    let vis = 0
    let drawn = true
    const loop = (ts: number): void => {
      raf = requestAnimationFrame(loop)
      const dt = last ? Math.min(0.05, (ts - last) / 1000) : 1 / 60
      last = ts
      const s = srcRef.current
      const on = s.active()
      vis += ((on ? 1 : 0) - vis) * Math.min(1, dt * 6)
      if (fadeRef.current) fadeRef.current.style.opacity = String(vis)
      if (vis < 0.01) {
        if (drawn) ctx.clearRect(0, 0, c.width, c.height)
        drawn = false
        amp = 0
        return
      }
      drawn = true
      const target = on ? Math.min(1, s.level()) : 0
      // fast attack, slower release: swells with syllables, settles gently
      amp += (target - amp) * Math.min(1, dt * (target > amp ? 18 : 5))
      t += dt
      const dpr = window.devicePixelRatio || 1
      const w = c.clientWidth
      const h = c.clientHeight
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
        c.width = Math.round(w * dpr)
        c.height = Math.round(h * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      const mid = h * 0.55
      const pad = w * 0.06
      const span = w - pad * 2
      const maxA = h * 0.42
      const steps = Math.max(48, Math.round(span / 3))
      ctx.globalCompositeOperation = 'lighter'
      for (const r of RIBBONS) {
        // each ribbon breathes a little on its own so the shape keeps changing
        const wob = 0.75 + 0.25 * Math.sin(t * (1.3 + r.freq * 0.4) + r.phase)
        const a = maxA * r.amp * wob * (0.04 + amp * 0.96)
        const top: number[] = []
        for (let i = 0; i <= steps; i++) {
          const x = (i / steps) * 2 - 1
          top.push(Math.sin(x * Math.PI * r.freq + t * r.speed + r.phase) * a * waveEnvelope(x))
        }
        // a lens-shaped lobe: the curve and its mirror, filled with a soft vertical gradient
        const g = ctx.createLinearGradient(0, mid - a, 0, mid + a)
        g.addColorStop(0, `rgba(${r.rgb},0.05)`)
        g.addColorStop(0.5, `rgba(${r.rgb},${0.55 * vis})`)
        g.addColorStop(1, `rgba(${r.rgb},0.05)`)
        ctx.fillStyle = g
        ctx.beginPath()
        for (let i = 0; i <= steps; i++) ctx.lineTo(pad + (i / steps) * span, mid - Math.abs(top[i]))
        for (let i = steps; i >= 0; i--) ctx.lineTo(pad + (i / steps) * span, mid + Math.abs(top[i]) * 0.85)
        ctx.closePath()
        ctx.fill()
        ctx.strokeStyle = `rgba(${r.rgb},${0.9 * vis})`
        ctx.lineWidth = 1.2
        ctx.beginPath()
        for (let i = 0; i <= steps; i++) ctx.lineTo(pad + (i / steps) * span, mid + top[i])
        ctx.stroke()
      }
      // the thin bright line everything is pinned to
      const line = ctx.createLinearGradient(pad, 0, w - pad, 0)
      line.addColorStop(0, 'rgba(255,255,255,0)')
      line.addColorStop(0.5, `rgba(255,255,255,${0.75 * vis})`)
      line.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.strokeStyle = line
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(pad, mid)
      ctx.lineTo(w - pad, mid)
      ctx.stroke()
      ctx.globalCompositeOperation = 'source-over'
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [])

  return (
    <div className="pointer-events-none absolute overflow-hidden" style={style}>
      {overGif && (
        <div
          ref={fadeRef}
          style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '40%', opacity: 0, background: 'linear-gradient(to top, rgba(255,255,255,0.65), transparent)' }}
        />
      )}
      <canvas ref={ref} style={{ position: 'absolute', left: 0, bottom: '1%', width: '100%', height: '27%' }} />
    </div>
  )
}
