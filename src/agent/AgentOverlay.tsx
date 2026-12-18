// Click-through HUD shown while the computer-use agent runs: border glow, step pill, and an
// Electric Orange reticle where the next action will land.
import { useEffect, useState } from 'react'
import type { AgentOverlayState } from '../shared/types'

export function AgentOverlay(): React.JSX.Element {
  const [s, setS] = useState<AgentOverlayState>({ active: true, label: 'Starting...', reticle: null })

  useEffect(() => {
    const offs = [window.luna.screen.onOverlay(setS), window.luna.onKill(() => setS({ active: false }))]
    return () => offs.forEach((o) => o())
  }, [])

  if (!s.active) return <div />
  const color = s.paused ? '#fbbf24' : '#ff6a00'

  return (
    <div className="pointer-events-none fixed inset-0 select-none">
      <div
        className="absolute inset-0 animate-pulse rounded-md"
        style={{ boxShadow: `inset 0 0 0 3px ${color}, inset 0 0 40px ${color}66` }}
      />
      <div className="absolute left-1/2 top-4 flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/10 bg-black/80 px-4 py-1.5 text-sm text-white shadow-lg">
        <span className="h-2 w-2 rounded-full" style={{ background: color, boxShadow: `0 0 8px ${color}` }} />
        <span className="font-medium">
          Step {s.step ?? 1}/{s.maxSteps ?? 15}:
        </span>
        <span className="max-w-[60vw] truncate text-zinc-200">{s.label}</span>
        <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${s.mode === 'live' ? 'bg-red-500/80' : 'bg-white/15'}`}>
          {s.mode === 'live' ? 'LIVE' : 'DRY RUN'}
        </span>
        <span className="text-[11px] text-zinc-400">Esc Esc to stop</span>
      </div>
      {s.reticle && (
        <div
          key={`${s.step}-${s.reticle.nx}-${s.reticle.ny}`}
          className="reticle absolute"
          style={{ left: `${s.reticle.nx * 100}%`, top: `${s.reticle.ny * 100}%` }}
        >
          <div className="absolute -left-7 -top-7 h-14 w-14 rounded-full border-2" style={{ borderColor: color, boxShadow: `0 0 18px ${color}` }} />
          <div className="absolute -left-[1px] -top-4 h-8 w-[2px]" style={{ background: color }} />
          <div className="absolute -left-4 -top-[1px] h-[2px] w-8" style={{ background: color }} />
          <div className="absolute -left-1 -top-1 h-2 w-2 rounded-full" style={{ background: color }} />
        </div>
      )}
    </div>
  )
}
