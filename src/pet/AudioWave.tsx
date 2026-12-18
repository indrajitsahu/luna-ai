// Siri-style fluid wave along the bottom of the pet: soft, rounded translucent ribbons that swell in the
// middle with the live audio level (the user's mic while listening, Luna's voice while she talks) and
// taper in both height and opacity to nothing at the edges. No centre line; silence fades it out.
// 60 fps canvas; draws nothing while hidden.
import { useEffect, useRef } from 'react'

interface Ribbon {
  rgb: string
  freq: number
  speed: number
  amp: number
  phase: number
}

const RIBBONS: Ribbon[] = [
  { rgb: '0,220,255', freq: 1.3, speed: 2.1, amp: 1, phase: 0 },
  { rgb: '150,90,255', freq: 1.8, speed: -1.7, amp: 0.85, phase: 1.7 },
  { rgb: '255,70,180', freq: 1.55, speed: 2.6, amp: 0.72, phase: 3.1 },
  { rgb: '70,255,190', freq: 2.1, speed: -2.3, amp: 0.58, phase: 4.4 }
]

/** Soft Gaussian window, exactly 0 at both ends (x in -1..1). */
export function waveEnvelope(x: number): number {
  return Math.exp(-(x * x) / (2 * 0.36 * 0.36)) * (1 - x * x)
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
      const target = on ? Math.min(1, s.level()) : 0
      // fast attack, slower release: swells with syllables, settles gently
      amp += (target - amp) * Math.min(1, dt * (target > amp ? 16 : 4.5))
      // silence fades the whole wave away: nothing static is left on screen
      const want = on ? Math.min(1, amp * 5) : 0
      vis += (want - vis) * Math.min(1, dt * (want > vis ? 10 : 3.5))
      if (fadeRef.current) fadeRef.current.style.opacity = String(Math.min(1, vis * 1.6))
      if (vis < 0.01) {
        if (drawn) ctx.clearRect(0, 0, c.width, c.height)
        drawn = false
        return
      }
      drawn = true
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
      const mid = h * 0.52
      const pad = w * 0.04
      const span = w - pad * 2
      const maxA = h * 0.4
      const steps = 64
      const X = (i: number): number => pad + (i / steps) * span
      // opacity tapers to 0 at both edges
      const fade = (rgb: string, alpha: number): CanvasGradient => {
        const g = ctx.createLinearGradient(pad, 0, w - pad, 0)
        g.addColorStop(0, `rgba(${rgb},0)`)
        g.addColorStop(0.25, `rgba(${rgb},${alpha * 0.45})`)
        g.addColorStop(0.5, `rgba(${rgb},${alpha})`)
        g.addColorStop(0.75, `rgba(${rgb},${alpha * 0.45})`)
        g.addColorStop(1, `rgba(${rgb},0)`)
        return g
      }
      // smooth path through the samples (quadratic curves via midpoints); reverse=true walks right to left
      const trace = (ys: number[], reverse: boolean): void => {
        const pts = ys.map((y, i) => [X(i), y] as const)
        if (reverse) pts.reverse()
        if (reverse) ctx.lineTo(pts[0][0], pts[0][1])
        else ctx.moveTo(pts[0][0], pts[0][1])
        for (let i = 1; i < pts.length - 1; i++) ctx.quadraticCurveTo(pts[i][0], pts[i][1], (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2)
        ctx.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1])
      }
      ctx.globalCompositeOperation = 'lighter'
      ctx.lineCap = 'round'
      for (const r of RIBBONS) {
        // each ribbon breathes on its own so the shape keeps changing
        const wob = 0.78 + 0.22 * Math.sin(t * (1.1 + r.freq * 0.35) + r.phase)
        const a = maxA * r.amp * wob * (0.15 + amp * 0.85)
        const top: number[] = []
        const bottom: number[] = []
        for (let i = 0; i <= steps; i++) {
          const x = (i / steps) * 2 - 1
          const env = waveEnvelope(x)
          const ph = x * Math.PI * r.freq + t * r.speed + r.phase
          // always-positive, smooth thickness: rounded lobes, never a cusp or a spike
          const th = a * env * (0.55 + 0.45 * Math.sin(ph))
          const cy = mid + Math.sin(ph * 0.8 + 1.1) * a * env * 0.35
          top.push(cy - th)
          bottom.push(cy + th * 0.85)
        }
        ctx.shadowColor = `rgba(${r.rgb},${0.6 * vis})`
        ctx.shadowBlur = 10
        ctx.fillStyle = fade(r.rgb, 0.42 * vis)
        ctx.beginPath()
        trace(top, false)
        trace(bottom, true)
        ctx.closePath()
        ctx.fill()
        // a soft, feathered crest along the top of the lobe
        ctx.shadowBlur = 6
        ctx.strokeStyle = fade(r.rgb, 0.55 * vis)
        ctx.lineWidth = 1.6
        ctx.beginPath()
        trace(top, false)
        ctx.stroke()
      }
      ctx.shadowBlur = 0
      ctx.globalCompositeOperation = 'source-over'
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [])

  return (
    <div className="pointer-events-none absolute overflow-hidden" style={style}>
      {/* GIFs (and Hybrid while a GIF shows): a soft white base across the bottom ~18% so the ribbons read
          over bright GIFs. EMO eyes: nothing behind the wave, the black visor stays black. */}
      {overGif && (
        <div
          ref={fadeRef}
          style={{ position: 'absolute', inset: 0, opacity: 0, background: 'linear-gradient(to top, rgba(255,255,255,0.78) 0%, rgba(255,255,255,0) 18%)' }}
        />
      )}
      {/* band centred ~10% up from the bottom edge, the same in EMO and GIF modes */}
      <canvas ref={ref} style={{ position: 'absolute', left: 0, bottom: 0, width: '100%', height: '22%' }} />
    </div>
  )
}
