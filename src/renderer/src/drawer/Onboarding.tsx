import { useEffect, useRef, useState } from 'react'
import type { LunaSettings } from '@shared/types'
import { Field, btn } from './ui'

export function Onboarding({ settings, done }: { settings: LunaSettings; done: () => void }) {
  const [name, setName] = useState(settings.userName)
  const [city, setCity] = useState(settings.city)
  const [gemini, setGemini] = useState('')
  const [routerUrl, setRouterUrl] = useState(settings.routerBaseUrl)
  const [routerKey, setRouterKey] = useState('')
  const [level, setLevel] = useState(0)
  const [micState, setMicState] = useState<'idle' | 'on' | 'error'>('idle')
  const [saving, setSaving] = useState(false)
  const stop = useRef<() => void>(() => {})

  useEffect(() => () => stop.current(), [])

  const testMic = async (): Promise<void> => {
    if (micState === 'on') {
      stop.current()
      setMicState('idle')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const ctx = new AudioContext()
      const an = ctx.createAnalyser()
      an.fftSize = 512
      ctx.createMediaStreamSource(stream).connect(an)
      const buf = new Float32Array(512)
      let raf = 0
      const tick = (): void => {
        an.getFloatTimeDomainData(buf)
        let s = 0
        for (const v of buf) s += v * v
        setLevel(Math.min(1, Math.sqrt(s / buf.length) * 6))
        raf = requestAnimationFrame(tick)
      }
      tick()
      stop.current = () => {
        cancelAnimationFrame(raf)
        stream.getTracks().forEach((t) => t.stop())
        void ctx.close()
        setLevel(0)
      }
      setMicState('on')
    } catch {
      setMicState('error')
    }
  }

  const testSpeaker = (): void => {
    const ctx = new AudioContext()
    const notes = [523.25, 659.25, 783.99]
    notes.forEach((f, i) => {
      const o = ctx.createOscillator()
      const g = ctx.createGain()
      o.frequency.value = f
      g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.15)
      g.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + i * 0.15 + 0.02)
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.15 + 0.3)
      o.connect(g).connect(ctx.destination)
      o.start(ctx.currentTime + i * 0.15)
      o.stop(ctx.currentTime + i * 0.15 + 0.35)
    })
    window.luna.say(`Hi${name ? ` ${name}` : ''}! Can you hear me?`)
    setTimeout(() => void ctx.close(), 1500)
  }

  const finish = async (): Promise<void> => {
    setSaving(true)
    stop.current()
    if (gemini.trim()) await window.luna.setSecret('gemini', gemini.trim())
    if (routerKey.trim()) await window.luna.setSecret('router', routerKey.trim())
    window.luna.setSettings({ userName: name.trim(), city: city.trim(), routerBaseUrl: routerUrl.trim() || settings.routerBaseUrl, onboarded: true })
    done()
  }

  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm">
      <div className="scroll-thin max-h-full w-full space-y-3 overflow-y-auto rounded-2xl border border-luna/20 bg-ink p-4 shadow-[0_0_40px_rgba(90,232,255,0.12)]">
        <div>
          <div className="text-base font-semibold text-white">Welcome! Let's set Luna up</div>
          <div className="text-xs text-zinc-500">Takes a minute. Everything can be changed later in Settings.</div>
        </div>
        <Field label="What should Luna call you?" value={name} set={setName} />
        <Field label="Home city (for weather)" value={city} set={setCity} placeholder="e.g. Bengaluru" />
        <Field
          label="Gemini API key (voice brain)"
          type="password"
          value={gemini}
          set={setGemini}
          placeholder={settings.hasGeminiKey ? 'already stored' : 'AIza...'}
          hint="Free from aistudio.google.com/apikey. Encrypted on this PC with Windows safeStorage."
        />
        <Field label="FreeLLMAPI base URL (optional)" value={routerUrl} set={setRouterUrl} />
        <Field
          label="FreeLLMAPI key (optional)"
          type="password"
          value={routerKey}
          set={setRouterKey}
          placeholder={settings.hasRouterKey ? 'already stored' : 'from your FreeLLMAPI app'}
          hint="Used for memory, long documents, interview scoring and text chat."
        />
        <div className="rounded-xl border border-white/5 bg-white/[0.03] p-3">
          <div className="mb-2 text-xs text-zinc-400">Mic & speaker check</div>
          <div className="flex items-center gap-2">
            <button className={btn} onClick={() => void testMic()}>
              {micState === 'on' ? 'Stop mic test' : 'Test mic'}
            </button>
            <button className={btn} onClick={testSpeaker}>
              Test speaker
            </button>
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/10">
              <div className="h-full bg-luna transition-[width] duration-75" style={{ width: `${level * 100}%` }} />
            </div>
          </div>
          {micState === 'error' && <div className="mt-1 text-[11px] text-red-400">Microphone blocked or missing. Check Windows privacy settings.</div>}
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <button className={btn} onClick={() => window.luna.setSettings({ onboarded: true })}>
            Skip
          </button>
          <button disabled={saving} onClick={() => void finish()} className="rounded-lg bg-luna/80 px-4 py-1.5 text-xs font-medium text-black hover:bg-luna disabled:opacity-50">
            {saving ? 'Saving...' : "Let's go"}
          </button>
        </div>
      </div>
    </div>
  )
}
