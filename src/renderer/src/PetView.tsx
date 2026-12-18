import { useEffect, useRef, useState } from 'react'
import { FaceEngine } from '@pet/FaceEngine'
import { BehaviorEngine } from '@pet/BehaviorEngine'
import { LiveVoice } from './voice/LiveVoice'
import { WakeWord } from './voice/WakeWord'
import { HandTracker } from './vision/HandTracker'
import { ScreenRecorder } from './screen/Recorder'
import type { LunaSettings, ScreenState, VoiceStatus } from '@shared/types'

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

export interface PetRuntime {
  face: FaceEngine
  behavior: BehaviorEngine
  voice: LiveVoice
}

// later phases (vision, screen watch) hook into the live runtime here
export const petRuntime: { current: PetRuntime | null; ready: ((r: PetRuntime) => void)[] } = { current: null, ready: [] }

export function PetView(): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const behaviorRef = useRef<BehaviorEngine | null>(null)
  const voiceRef = useRef<LiveVoice | null>(null)
  const down = useRef<{ x: number; y: number; dragging: boolean } | null>(null)
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus>('off')
  const [scr, setScr] = useState<ScreenState>({ watching: false, recording: false, recordingStart: 0, agent: 'idle', agentTask: '' })
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    const luna = window.luna
    const canvas = canvasRef.current!
    const face = new FaceEngine(canvas)
    const b = new BehaviorEngine(face, { hop: luna.hop, setBusy: luna.setBusy })
    behaviorRef.current = b
    b.onStatus = (s) => luna.sendStatus(s)
    face.start()
    window.speechSynthesis?.getVoices()

    let settings: LunaSettings | null = null
    const wake = new WakeWord()
    let hands: HandTracker | null = null
    const recorder = new ScreenRecorder()

    const voice = new LiveVoice({
      state: (s) => {
        s.wake = wake.state
        s.wakeDetail = wake.detail
        luna.setVoiceState(s)
        setVoiceStatus(s.status)
        b.setListening(s.status === 'listening' || s.status === 'speaking' || s.status === 'connecting')
        syncWake()
      },
      mood: (m, k) => b.setEmotion(m, k),
      transcript: (from, text, final) => luna.transcript({ from, text, final }),
      userSpeech: () => b.markInput(),
      error: (msg) => {
        console.warn('[voice]', msg)
        b.setEmotion('confused', 0.7)
      }
    })
    voiceRef.current = voice

    const syncWake = (): void => {
      // a failed or finished voice session must hand the mic back to the wake listener
      const want = !!settings?.wakeWord && !settings.muted && (voice.status === 'off' || voice.status === 'error')
      if (want && wake.state === 'off') void wake.start()
      if (!want && wake.state !== 'off' && wake.state !== 'error') wake.stop()
    }
    wake.onState = () => {
      voice.wake = wake.state
      voice.emitState()
    }
    wake.onWake = () => {
      wake.stop()
      WakeWord.chime()
      b.wake()
      b.setEmotion('curious', 0.9)
      luna.wakeFocus()
      void voice.start('wake')
    }

    // lip-sync from the real playback amplitude
    const ampTimer = window.setInterval(() => {
      const lvl = voice.player.level()
      if (lvl > 0.01) b.setAmplitude(lvl)
    }, 33)

    const applySettings = (s: LunaSettings): void => {
      const wasMuted = settings?.muted
      // hot reload: a newly saved key or toggled wake word clears stale errors
      if (settings && (s.hasGeminiKey !== settings.hasGeminiKey || s.liveModel !== settings.liveModel)) voice.clearError()
      if (settings && s.wakeWord && !settings.wakeWord && wake.state === 'error') wake.reset()
      if (!s.wakeWord && wake.state === 'error') wake.reset()
      settings = s
      b.setRoaming(s.roaming)
      b.setMuted(s.muted)
      if (s.muted && !wasMuted) {
        voice.stop()
        wake.stop()
      }
      if (voice.bridge.on !== s.alexaBridge && voice.live) voice.setBridge(s.alexaBridge)
      syncWake()
    }

    luna.getSettings().then(applySettings)

    const offs = [
      luna.onSettings(applySettings),
      luna.onCursor((c) => b.onCursor(c)),
      luna.onPulse(async (p) => b.onPulse(p, await readBattery())),
      luna.onKill(() => {
        voice.stop()
        b.kill()
        syncWake()
      }),
      luna.onFocusMode((on) => b.setFocus(on)),
      luna.onWake(() => b.wake()),
      luna.onTrigger((a) => (a === 'sleep' ? luna.setSettings({ muted: !b.muted }) : b.trigger(a))),
      luna.onSay((t) => {
        b.markInput()
        if (!voice.live) b.speak(t)
      }),
      luna.onVoiceCommand((cmd) => {
        if (settings?.muted && cmd.type !== 'stop') {
          b.play('mumble', 3)
          return
        }
        if (cmd.type === 'start') void voice.start('hotkey')
        else if (cmd.type === 'stop') voice.stop()
        else if (cmd.type === 'text' && cmd.text) void voice.start('text', cmd.text)
        else if (cmd.type === 'bridge') voice.setBridge(!!cmd.on)
      }),
      luna.onDragX((x) => b.dragMove(x)),
      luna.screen.onFrame((jpeg) => voice.sendImage(jpeg)),
      luna.screen.onState(setScr),
      luna.screen.onRecStart((o) => void recorder.start(o)),
      luna.screen.onRecStop(() => recorder.stop()),
      luna.studio.onHandMode((mode) => {
        if (mode === 'pet' && !hands) {
          hands = new HandTracker('pet')
          hands.onEvents = (events) => {
            for (const e of events) {
              if (e.type === 'wave') b.play('waveBack', 3)
              else if (e.type === 'pet') b.petByHand(e.amount)
            }
          }
          hands.start().catch((err: Error) => console.warn('[hands]', err.message))
          b.setEmotion('curious', 0.7)
        } else if (mode !== 'pet' && hands) {
          hands.stop()
          hands = null
        }
      }),
      b.attachDeviceMotion()
    ]

    const ro = new ResizeObserver(() => face.resize())
    ro.observe(canvas)

    const rt = { face, behavior: b, voice }
    petRuntime.current = rt
    petRuntime.ready.forEach((f) => f(rt))

    return () => {
      offs.forEach((off) => off())
      ro.disconnect()
      window.clearInterval(ampTimer)
      voice.stop()
      wake.stop()
      hands?.stop()
      recorder.stop()
      b.stopSpeech()
      face.stop()
      petRuntime.current = null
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
      if (d.dragging) window.luna.dragMove()
      return
    }
    const r = e.currentTarget.getBoundingClientRect()
    b.hoverMove((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, Math.hypot(e.movementX, e.movementY) / r.width)
  }

  const onPointerUp = (): void => {
    const b = behaviorRef.current
    const d = down.current
    down.current = null
    if (!d) return
    window.luna.dragEnd()
    if (!b) return
    if (d.dragging) b.dragEnd()
    else b.poke()
  }

  const onWheel = (e: React.WheelEvent): void => {
    if (e.ctrlKey) window.luna.resizeBy(e.deltaY < 0 ? 20 : -20)
  }

  const talk = (): void => {
    const v = voiceRef.current
    if (!v) return
    if (v.live || v.status === 'connecting') v.stop()
    else void v.start('click')
  }

  useEffect(() => {
    if (!scr.recording) return
    const id = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(id)
  }, [scr.recording])

  const live = voiceStatus === 'listening' || voiceStatus === 'speaking'
  const recSecs = Math.max(0, Math.floor((now - scr.recordingStart) / 1000))
  const btn =
    'absolute grid h-7 w-7 place-items-center rounded-full border border-white/15 bg-black/70 text-white/70 transition-opacity duration-200 hover:text-luna'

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
        title="Open workspace"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => window.luna.toggleDrawer()}
        className={`${btn} right-[9%] top-[9%] opacity-0 group-hover:opacity-100`}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
          <path d="M4 6h16M4 12h16M4 18h10" strokeLinecap="round" />
        </svg>
      </button>
      <button
        title={live ? 'Stop talking' : 'Click to talk (Alt+Space)'}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={talk}
        className={`${btn} left-[9%] top-[9%] ${live || voiceStatus === 'connecting' ? 'border-luna/60 text-luna opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
        </svg>
      </button>
      {scr.watching && (
        <div className="watch-ring pointer-events-none absolute left-1/2 top-[45%] h-[46%] w-[78%] rounded-[50%] border-2 border-luna/80 shadow-[0_0_18px_#5ae8ff,inset_0_0_18px_#5ae8ff55]" />
      )}
      {scr.recording && (
        <div className="pointer-events-none absolute right-[10%] top-[4%] flex items-center gap-1 rounded-full bg-black/75 px-1.5 py-0.5 font-mono text-[10px] text-red-300">
          <span className="h-2 w-2 animate-pulse rounded-full bg-red-500 shadow-[0_0_6px_#ef4444]" />
          {String(Math.floor(recSecs / 60)).padStart(2, '0')}:{String(recSecs % 60).padStart(2, '0')}
        </div>
      )}
      {live && (
        <div className="pointer-events-none absolute bottom-[7%] left-1/2 h-1.5 w-1.5 -translate-x-1/2 animate-pulse rounded-full bg-luna shadow-[0_0_8px_#5ae8ff]" />
      )}
    </div>
  )
}
