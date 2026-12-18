import { useEffect, useRef, useState } from 'react'
import { FaceEngine, HEAD_H, HEAD_R, HEAD_W } from '@pet/FaceEngine'
import { BehaviorEngine } from '@pet/BehaviorEngine'
import { LiveVoice } from './voice/LiveVoice'
import { WakeWord } from './voice/WakeWord'
import { HandTracker } from './vision/HandTracker'
import { handCommand, type HandCommand } from '@shared/handCommands'
import { ScreenRecorder } from './screen/Recorder'
import type { LunaSettings, ScreenState, VoiceStatus } from '@shared/types'
import { gifBucket, pickGif, type GifInfo, type GifMood, type PetVisual } from '@shared/gifs'

const FADE_MS = 380
const MIN_GIF_MS = 3500

// the GIF layer sits exactly over the visor drawn by FaceEngine
const VISOR: React.CSSProperties = {
  left: `${(0.5 - HEAD_W / 2) * 100}%`,
  top: `${(0.52 - HEAD_H / 2) * 100}%`,
  width: `${HEAD_W * 100}%`,
  height: `${HEAD_H * 100}%`,
  borderRadius: `${(HEAD_R / HEAD_W) * 100}% / ${(HEAD_R / HEAD_H) * 100}%`
}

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
  const [muted, setMutedState] = useState(false)
  const [edgeResize, setEdgeResize] = useState(false)
  const [visual, setVisual] = useState<PetVisual>('hybrid')
  // one GIF at a time: src is only set while it is (or is fading) on screen
  const [gif, setGif] = useState<{ src: string | null; shown: boolean }>({ src: null, shown: false })
  const sizeRef = useRef(280)
  const playRef = useRef<{ until: number; mood: GifMood | null }>({ until: 0, mood: null })
  const resizing = useRef<{ x: number; y: number; size: number } | null>(null)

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
    let gifs: GifInfo[] = []
    let gifDir: string | null = null
    const wake = new WakeWord()
    let hands: HandTracker | null = null
    let handFired: HandCommand | null = null
    let handModeNow: 'off' | 'studio' | 'pet' = 'off'
    const recorder = new ScreenRecorder()

    const voice = new LiveVoice({
      sources: (s, q) => luna.addSources(s, q),
      state: (s) => {
        s.wake = wake.state
        s.wakeDetail = wake.detail
        luna.setVoiceState(s)
        setVoiceStatus(s.status)
        b.setListening(s.status === 'listening' || s.status === 'speaking' || s.status === 'connecting')
        syncWake()
      },
      mood: (m, k) => b.setEmotion(m, k),
      transcript: (from, text, final) => {
        luna.transcript({ from, text, final })
        // instant local path for "wait" / "resume" / "stop" while hands are tracked (the model may also call the tool)
        if (from === 'user') {
          const c = handCommand(text)
          if (c && c !== handFired && (c === 'start' || handModeNow !== 'off')) {
            handFired = c
            luna.studio.handCommand(c)
          }
          if (final) handFired = null
        }
      },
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
      voice.hum.enabled = s.thinkingHum
      if (!s.thinkingHum) voice.hum.end()
      // instant voice switch: reopen the live session so the next sentence uses the new voice
      if (settings && s.voice !== settings.voice && (voice.live || voice.status === 'connecting')) {
        const name = s.voice
        window.setTimeout(() => void voice.reconnect(`[System] Your voice was just changed to ${name}. Say one short, sweet line in your new voice so the user can hear it.`), 500)
      }
      if (settings && s.wakeWord && !settings.wakeWord && wake.state === 'error') wake.reset()
      if (!s.wakeWord && wake.state === 'error') wake.reset()
      settings = s
      setMutedState(s.muted)
      setEdgeResize(s.edgeResize)
      setVisual(s.petVisual)
      if (s.gifDir !== gifDir) {
        gifDir = s.gifDir
        void luna.listGifs().then((l) => (gifs = l))
      }
      sizeRef.current = s.size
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

    // read-aloud outside Live: natural Gemini TTS / ElevenLabs voice, system speech only as last resort
    let sayGen = 0
    const readAloud = async (text: string): Promise<void> => {
      if (b.muted || !settings || settings.ttsProvider === 'system') return b.speak(text)
      const gen = ++sayGen
      const r = await luna.tts(text)
      if (gen !== sayGen || voice.live) return
      if (!r.ok || !r.pcm) {
        console.warn('[tts]', r.error)
        return b.speak(text)
      }
      voice.player.stop()
      voice.player.enqueue(r.pcm)
      luna.setBusy(true)
      const done = window.setInterval(() => {
        if (voice.player.playing) return
        window.clearInterval(done)
        luna.setBusy(false)
      }, 250)
    }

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
        if (!voice.live) void readAloud(t)
      }),
      luna.onSettingsUpdated(() => {
        // explicit Save: drop stale error banners so the next talk starts clean
        voice.clearError()
        if (wake.state === 'error') wake.reset()
        syncWake()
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
        handModeNow = mode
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

    // ---------- EMO eyes <-> GIF director ----------
    let cur: { url: string; mood: GifMood; at: number } | null = null
    let fadeTimer = 0
    let nextPlay = performance.now() + 25_000 + Math.random() * 30_000
    const showGif = (g: GifInfo | null): void => {
      window.clearTimeout(fadeTimer)
      if (!g) {
        setGif((v) => ({ ...v, shown: false }))
        fadeTimer = window.setTimeout(() => setGif({ src: null, shown: false }), FADE_MS)
        return
      }
      // fade the old one out first so only one GIF is ever decoded
      setGif((v) => ({ ...v, shown: false }))
      fadeTimer = window.setTimeout(() => setGif({ src: g.url, shown: false }), cur ? FADE_MS : 0)
    }
    const director = window.setInterval(() => {
      const mode = settings?.petVisual ?? 'hybrid'
      const t = performance.now()
      const voiceOn = voice.status === 'connecting' || voice.status === 'listening' || voice.status === 'speaking'
      let want = gifs.length
        ? gifBucket({ state: b.state, mood: b.gestureMood ?? b.baseMood(), gesture: b.gestureName, anger: b.anger, petting: b.petting, voice: voiceOn }, mode)
        : null
      // hybrid idle play: now and then she wanders off into a little GIF activity
      const play = playRef.current
      if (voiceOn || b.state !== 'idle') play.until = 0
      if (mode === 'hybrid' && !want && !voiceOn && b.state === 'idle' && !b.gestureName && t > nextPlay && gifs.length) {
        const moods: GifMood[] = ['play', 'eat', 'calm', 'idle', 'happy']
        play.mood = moods[Math.floor(Math.random() * moods.length)]
        play.until = t + 7000 + Math.random() * 5000
        nextPlay = t + 40_000 + Math.random() * 50_000
      }
      if (!want && t < play.until) want = play.mood
      if (!want) {
        // talking interrupts immediately; otherwise let the GIF breathe a little
        if (cur && (voiceOn || mode === 'eyes' || t - cur.at > MIN_GIF_MS)) {
          cur = null
          showGif(null)
        }
        return
      }
      if (cur && (cur.mood === want || t - cur.at < MIN_GIF_MS)) return
      const g = pickGif(gifs, want, cur?.url)
      if (!g) return
      showGif(g)
      cur = { url: g.url, mood: want, at: t }
    }, 200)

    const ro = new ResizeObserver(() => face.resize())
    ro.observe(canvas)

    const rt = { face, behavior: b, voice }
    petRuntime.current = rt
    petRuntime.ready.forEach((f) => f(rt))

    return () => {
      offs.forEach((off) => off())
      ro.disconnect()
      window.clearInterval(ampTimer)
      window.clearInterval(director)
      window.clearTimeout(fadeTimer)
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
    playRef.current.until = 0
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


  useEffect(() => {
    if (!scr.recording) return
    const id = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(id)
  }, [scr.recording])

  const onResizeDown = (e: React.PointerEvent): void => {
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    resizing.current = { x: e.screenX, y: e.screenY, size: sizeRef.current }
  }
  const onResizeMove = (e: React.PointerEvent): void => {
    const r = resizing.current
    if (!r) return
    // the window grows around its centre, so the corner moves half as far as the size changes
    const d = Math.max(e.screenX - r.x, e.screenY - r.y) * 2
    window.luna.resizeTo(Math.round((r.size + d) / 10) * 10)
  }
  const onResizeUp = (): void => {
    resizing.current = null
  }

  const live = voiceStatus === 'listening' || voiceStatus === 'speaking'
  const recSecs = Math.max(0, Math.floor((now - scr.recordingStart) / 1000))
  const gifOnly = visual === 'gifs' && !!gif.src
  const eyesHidden = gif.shown || gifOnly
  const btn =
    'absolute bottom-[5%] grid h-7 w-7 place-items-center rounded-full border border-white/10 bg-black/75 opacity-0 transition-opacity duration-300 group-hover:opacity-100'

  return (
    <div className="group relative h-full w-full" onContextMenu={(e) => (e.preventDefault(), window.luna.petMenu())}>
      <canvas
        ref={canvasRef}
        className="block h-full w-full cursor-grab active:cursor-grabbing"
        style={{ opacity: eyesHidden ? 0 : 1, transform: `scale(${eyesHidden ? 0.96 : 1})`, transition: `opacity ${FADE_MS}ms ease, transform ${FADE_MS}ms ease` }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={onWheel}
      />
      {gif.src && (
        <img
          src={gif.src}
          alt=""
          draggable={false}
          onLoad={() => setGif((v) => ({ ...v, shown: true }))}
          className="pointer-events-none absolute object-contain"
          style={{
            ...VISOR,
            background: '#ffdfa9',
            border: '1px solid rgba(255,255,255,0.08)',
            opacity: gif.shown ? 1 : 0,
            transform: `scale(${gif.shown ? 1 : 1.05})`,
            transition: `opacity ${FADE_MS}ms ease, transform ${FADE_MS}ms ease`
          }}
        />
      )}
      <button
        title={muted ? 'Unmute' : 'Mute'}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => window.luna.setSettings({ muted: !muted })}
        className={`${btn} left-[14%] ${muted ? 'text-red-500' : 'text-[#3b9bff]'}`}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
          {muted && <path d="M4 4l16 16" strokeWidth="2.6" />}
        </svg>
      </button>
      <button
        title="Open workspace (right-click for more)"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => window.luna.toggleDrawer()}
        className={`${btn} right-[14%] text-white/75 hover:text-white`}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
          <path d="M4 6h16M4 12h16M4 18h16" />
        </svg>
      </button>
      {edgeResize && (
        <div
          title="Drag to resize"
          onPointerDown={onResizeDown}
          onPointerMove={onResizeMove}
          onPointerUp={onResizeUp}
          onPointerCancel={onResizeUp}
          className="absolute bottom-0 right-0 h-5 w-5 cursor-nwse-resize opacity-0 transition-opacity duration-300 group-hover:opacity-100"
        >
          <svg width="20" height="20" viewBox="0 0 20 20" stroke="rgba(255,255,255,0.55)" strokeWidth="1.5" strokeLinecap="round">
            <path d="M17 9l-8 8M17 13l-4 4" />
          </svg>
        </div>
      )}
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
        <div className="pointer-events-none absolute bottom-[3%] left-1/2 h-1.5 w-1.5 -translate-x-1/2 animate-pulse rounded-full bg-luna shadow-[0_0_8px_#5ae8ff]" />
      )}
    </div>
  )
}
