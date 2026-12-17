import { useEffect, useRef } from 'react'
import { FaceEngine } from '@pet/FaceEngine'
import { BehaviorEngine } from '@pet/BehaviorEngine'

interface BatteryManagerLike {
  level: number
  charging: boolean
}

async function readBattery(): Promise<BatteryManagerLike | null> {
  const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryManagerLike> }
  try {
    return nav.getBattery ? await nav.getBattery() : null
  } catch {
    return null
  }
}

export function PetView(): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const behaviorRef = useRef<BehaviorEngine | null>(null)
  const down = useRef<{ x: number; y: number; dragging: boolean } | null>(null)

  useEffect(() => {
    const luna = window.luna
    const canvas = canvasRef.current!
    const face = new FaceEngine(canvas)
    const b = new BehaviorEngine(face, { hop: luna.hop, setBusy: luna.setBusy })
    behaviorRef.current = b
    b.onStatus = (s) => luna.sendStatus(s)
    face.start()

    window.speechSynthesis?.getVoices()

    luna.getSettings().then((s) => {
      b.setRoaming(s.roaming)
      b.setMuted(s.muted)
    })

    const offs = [
      luna.onSettings((s) => {
        b.setRoaming(s.roaming)
        b.setMuted(s.muted)
      }),
      luna.onCursor((c) => b.onCursor(c)),
      luna.onPulse(async (p) => b.onPulse(p, await readBattery())),
      luna.onKill(() => b.kill()),
      luna.onFocusMode((on) => b.setFocus(on)),
      luna.onWake(() => b.wake()),
      luna.onTrigger((a) => (a === 'sleep' ? luna.setSettings({ muted: !b.muted }) : b.trigger(a))),
      luna.onSay((t) => {
        b.markInput()
        b.speak(t)
      }),
      luna.onDragX((x) => b.dragMove(x)),
      b.attachDeviceMotion()
    ]

    const ro = new ResizeObserver(() => face.resize())
    ro.observe(canvas)

    return () => {
      offs.forEach((off) => off())
      ro.disconnect()
      b.stopSpeech()
      face.stop()
    }
  }, [])

  const onPointerDown = (e: React.PointerEvent): void => {
    if (e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    down.current = { x: e.screenX, y: e.screenY, dragging: false }
    window.luna.dragStart()
  }

  const onPointerMove = (e: React.PointerEvent): void => {
    const b = behaviorRef.current
    if (!b) return
    const d = down.current
    if (d) {
      if (!d.dragging && Math.hypot(e.screenX - d.x, e.screenY - d.y) > 4) {
        d.dragging = true
        b.dragStart()
      }
      if (d.dragging) {
        window.luna.dragMove()
      }
      return
    }
    const r = e.currentTarget.getBoundingClientRect()
    b.hoverMove(
      (e.clientX - r.left) / r.width,
      (e.clientY - r.top) / r.height,
      Math.hypot(e.movementX, e.movementY) / r.width
    )
  }

  const onPointerUp = (): void => {
    const b = behaviorRef.current
    const d = down.current
    down.current = null
    if (!d) return
    window.luna.dragEnd()
    if (!b) return
    if (d.dragging) {
      b.dragEnd()
    } else b.poke()
  }

  const onWheel = (e: React.WheelEvent): void => {
    if (e.ctrlKey) window.luna.resizeBy(e.deltaY < 0 ? 20 : -20)
  }

  return (
    <div className="group relative h-full w-full">
      <canvas
        ref={canvasRef}
        className="block h-full w-full cursor-grab active:cursor-grabbing"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={onWheel}
      />
      <button
        title="Open workspace (Alt+Space)"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => window.luna.toggleDrawer()}
        className="absolute right-[9%] top-[9%] grid h-7 w-7 place-items-center rounded-full border border-white/15 bg-black/70 text-white/70 opacity-0 transition-opacity duration-200 hover:text-luna group-hover:opacity-100"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
          <path d="M4 6h16M4 12h16M4 18h10" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  )
}
