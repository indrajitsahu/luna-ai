import { useEffect, useState } from 'react'
import type { LunaSettings, RecordingInfo, ScreenState } from '@shared/types'
import { Card, Section, Slider, Toggle, btn } from './ui'

function once(el: HTMLElement, ev: string, ms = 8000): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${ev} timeout`)), ms)
    el.addEventListener(ev, () => (clearTimeout(t), resolve()), { once: true })
  })
}

/** Grabs n evenly spaced JPEG keyframes from a recording. */
async function keyframes(url: string, n = 8): Promise<string[]> {
  const v = document.createElement('video')
  v.crossOrigin = 'anonymous'
  v.muted = true
  v.preload = 'auto'
  v.src = url
  await once(v, 'loadedmetadata')
  if (!Number.isFinite(v.duration)) {
    // MediaRecorder WebM has no duration header; seeking far forces the browser to compute it
    v.currentTime = 1e101
    await once(v, 'durationchange').catch(() => {})
  }
  const duration = Number.isFinite(v.duration) ? v.duration : 1
  const scale = Math.min(1, 1024 / (v.videoWidth || 1024))
  const c = document.createElement('canvas')
  c.width = Math.round((v.videoWidth || 1024) * scale)
  c.height = Math.round((v.videoHeight || 576) * scale)
  const g = c.getContext('2d')!
  const out: string[] = []
  for (let i = 0; i < n; i++) {
    v.currentTime = (duration * (i + 0.5)) / n
    await once(v, 'seeked')
    g.drawImage(v, 0, 0, c.width, c.height)
    out.push(c.toDataURL('image/jpeg', 0.7).split(',')[1])
  }
  v.removeAttribute('src')
  v.load()
  return out
}

const mb = (n: number): string => `${(n / 1024 / 1024).toFixed(1)} MB`

export function ScreenTab({ settings: s, patch }: { settings: LunaSettings; patch: (p: Partial<LunaSettings>) => void }) {
  const [st, setSt] = useState<ScreenState>({ watching: false, recording: false, recordingStart: 0, agent: 'idle', agentTask: '' })
  const [recs, setRecs] = useState<RecordingInfo[]>([])
  const [playing, setPlaying] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  const [task, setTask] = useState('')
  const [keywords, setKeywords] = useState(s.privacyKeywords.join(', '))
  const [now, setNow] = useState(Date.now())

  const refresh = (): void => void window.luna.screen.listRecordings().then(setRecs)

  useEffect(() => {
    void window.luna.screen.getState().then(setSt)
    refresh()
    const off = window.luna.screen.onState((x) => {
      setSt((prev) => {
        if (prev.recording && !x.recording) setTimeout(refresh, 300)
        return x
      })
    })
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => {
      off()
      window.clearInterval(id)
    }
  }, [])

  const analyze = async (name: string, mode: 'summary' | 'debug' | 'macro'): Promise<void> => {
    setBusy(name)
    setMsg('Extracting keyframes...')
    try {
      const frames = await keyframes(`luna-media://recordings/${encodeURIComponent(name)}`)
      setMsg(`Analyzing ${frames.length} keyframes...`)
      const r = await window.luna.screen.analyzeRecording(name, mode, frames)
      setMsg(r.ok ? 'Analysis opened in Docs.' : `Analysis failed: ${String(r.error)}`)
      refresh()
    } catch (e) {
      setMsg(`Analysis failed: ${(e as Error).message}`)
    }
    setBusy(null)
  }

  const run = async (): Promise<void> => {
    if (!task.trim()) return
    const r = await window.luna.screen.runAgent(task.trim())
    setMsg(r.ok ? `Agent started (${String(r.mode)})` : String(r.error))
  }

  const secs = Math.floor((now - st.recordingStart) / 1000)

  return (
    <div className="scroll-thin h-full space-y-5 overflow-y-auto p-3">
      {msg && <div className="rounded-lg border border-white/5 bg-white/[0.03] px-3 py-1.5 text-[11px] text-zinc-400">{msg}</div>}

      <Section title="Screen">
        <Toggle
          label="Watch my screen"
          hint="Sends at most 1 frame/second to the voice session, only when the screen changes"
          on={st.watching}
          set={(v) => void window.luna.screen.watch(v)}
        />
        <Card>
          <div className="flex items-center gap-2">
            <button
              onClick={() => void window.luna.screen.toggleRecording()}
              className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs ${st.recording ? 'bg-red-500/80 text-white' : 'border border-white/10 bg-white/[0.04] hover:border-red-400/50'}`}
            >
              <span className={`h-2.5 w-2.5 rounded-full ${st.recording ? 'animate-pulse bg-white' : 'bg-red-500'}`} />
              {st.recording ? `Stop  ${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}` : 'Record'}
            </button>
            <label className="flex items-center gap-1 text-[11px] text-zinc-400">
              <input type="checkbox" checked={s.recordMic} onChange={(e) => patch({ recordMic: e.target.checked })} /> mic
            </label>
            <label className="flex items-center gap-1 text-[11px] text-zinc-400">
              <input type="checkbox" checked={s.recordSystemAudio} onChange={(e) => patch({ recordSystemAudio: e.target.checked })} /> system audio
            </label>
          </div>
        </Card>
      </Section>

      <Section title="Recordings">
        {!recs.length && <div className="text-[11px] text-zinc-500">No recordings yet. They are saved to Documents/Luna/recordings.</div>}
        {recs.map((r) => (
          <Card key={r.name}>
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-xs" title={r.name}>
                {r.name}
              </span>
              <span className="text-[10px] text-zinc-500">{mb(r.size)}</span>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1">
              <button className={btn} onClick={() => setPlaying(playing === r.name ? null : r.name)}>
                {playing === r.name ? 'Close' : 'Play'}
              </button>
              {(['summary', 'debug', 'macro'] as const).map((m) => (
                <button key={m} className={btn} disabled={!!busy} onClick={() => void analyze(r.name, m)}>
                  {busy === r.name ? '...' : m === 'summary' ? 'Summarize' : m === 'debug' ? 'Debug' : 'Make macro'}
                </button>
              ))}
            </div>
            {playing === r.name && (
              <video src={`luna-media://recordings/${encodeURIComponent(r.name)}`} controls autoPlay className="mt-2 w-full rounded-lg border border-white/10" />
            )}
          </Card>
        ))}
      </Section>

      <Section title="Computer agent" save>
        <Card>
          <textarea
            value={task}
            onChange={(e) => setTask(e.target.value)}
            rows={2}
            placeholder='e.g. "Open Notepad and type a haiku about rain"'
            className="w-full resize-none rounded-lg border border-white/10 bg-black/40 p-2 text-sm outline-none focus:border-[#ff6a00]/60"
          />
          <div className="mt-2 flex items-center gap-1.5">
            {st.agent === 'idle' ? (
              <button className={btn} onClick={() => void run()} disabled={!task.trim()}>
                Run task
              </button>
            ) : (
              <>
                <button className={btn} onClick={() => window.luna.screen.stopAgent()}>
                  Stop
                </button>
                {st.agent === 'paused' && (
                  <button className={btn} onClick={() => window.luna.screen.resumeAgent()}>
                    Resume
                  </button>
                )}
                <span className="truncate text-[11px] text-[#ff8a3d]">
                  {st.agent}: {st.agentTask}
                </span>
              </>
            )}
          </div>
        </Card>
        <Toggle
          label={s.dryRun ? 'Dry-Run (preview only)' : 'LIVE DRIVE'}
          hint={s.dryRun ? 'Shows the plan and reticle without clicking or typing. Turn off to let Luna really drive.' : 'Luna sends real mouse and keyboard input. Move the mouse to pause; Esc Esc stops.'}
          on={!s.dryRun}
          set={(v) => patch({ dryRun: !v })}
        />
        <Slider label="Max steps" value={s.agentMaxSteps} min={3} max={40} set={(v) => patch({ agentMaxSteps: v })} />
        <Card>
          <div className="mb-1.5 text-sm">Planner</div>
          <div className="flex gap-1">
            {(['gemini', 'router'] as const).map((p) => (
              <button
                key={p}
                onClick={() => patch({ agentPlanner: p })}
                className={`flex-1 rounded-md py-1 text-xs ${s.agentPlanner === p ? 'bg-luna/25 text-white' : 'bg-white/5 text-zinc-400'}`}
              >
                {p === 'gemini' ? 'Gemini' : 'Router vision'}
              </button>
            ))}
          </div>
          <input
            defaultValue={s.agentModel}
            onBlur={(e) => e.target.value.trim() && patch({ agentModel: e.target.value.trim() })}
            className="mt-2 w-full rounded-md border border-white/10 bg-black/40 px-2 py-1 text-xs outline-none"
            title="Gemini model for planning and recording analysis"
          />
          <div className="mt-1 text-[11px] text-zinc-500">Gemini model id (e.g. gemini-3.5-flash). Router uses the vision model from Settings.</div>
        </Card>
      </Section>

      <Section title="Privacy shield" save>
        <Card>
          <textarea
            value={keywords}
            onChange={(e) => setKeywords(e.target.value)}
            onBlur={() => patch({ privacyKeywords: keywords.split(',').map((k) => k.trim()).filter(Boolean) })}
            rows={3}
            className="w-full resize-none rounded-lg border border-white/10 bg-black/40 p-2 text-xs outline-none"
          />
          <div className="mt-1 text-[11px] text-zinc-500">
            Screen reading, watching and the agent pause while the foreground window title or app name contains any of these.
          </div>
        </Card>
      </Section>
    </div>
  )
}
