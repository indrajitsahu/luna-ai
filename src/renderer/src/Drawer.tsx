import { useEffect, useRef, useState } from 'react'
import type { ChatMessage, DocPayload, LunaSettings, MemoryItem, PendingConfirmation, VoiceState } from '@shared/types'
import { GESTURE_NAMES, MOOD_NAMES } from '@pet/BehaviorEngine'
import { Card, Field, Section, Slider, Toggle, btn } from './drawer/ui'
import { Onboarding } from './drawer/Onboarding'
import { ScreenTab } from './drawer/ScreenTab'
import { BrainSettings } from './drawer/BrainSettings'
import { SpotifyCard } from './drawer/SpotifyCard'
import { DocsTab } from './drawer/DocsTab'
import { MicCapture, int16ToBase64 } from './voice/audio'

export const drawerTabs: { id: string; label: string; render: () => React.JSX.Element }[] = []

const TEST_DOCK: [string, string][] = [
  ['Curious', 'curious'],
  ['Play', 'play'],
  ['Fight', 'fight'],
  ['Angry', 'angry'],
  ['Dizzy Spin', 'dizzy'],
  ['Sleep', 'sleep'],
  ['Focus', 'focus'],
  ['Happy', 'happy'],
  ['Speak', 'speak'],
  ['Kill (Esc Esc)', 'kill']
]

const STATUS_LABEL: Record<VoiceState['status'], string> = {
  off: 'voice off',
  connecting: 'connecting...',
  listening: 'listening',
  speaking: 'speaking',
  error: 'voice error'
}

export function Drawer(): React.JSX.Element {
  const [tab, setTab] = useState<string>('chat')
  const [settings, setSettings] = useState<LunaSettings | null>(null)
  const [status, setStatus] = useState('')
  const [voice, setVoice] = useState<VoiceState>({ status: 'off', bridge: false, interview: false, wake: 'off' })
  const [confirms, setConfirms] = useState<PendingConfirmation[]>([])
  const [doc, setDoc] = useState<DocPayload | null>(null)

  useEffect(() => {
    const luna = window.luna
    luna.getSettings().then(setSettings)
    const offs = [
      luna.onSettings(setSettings),
      luna.onStatus(setStatus),
      luna.onVoiceState(setVoice),
      luna.onConfirmations(setConfirms),
      luna.onDoc((d) => {
        setDoc(d)
        setTab('docs')
      })
    ]
    return () => offs.forEach((o) => o())
  }, [])

  const patch = (p: Partial<LunaSettings>): void => window.luna.setSettings(p)
  const live = voice.status === 'listening' || voice.status === 'speaking'
  const tabs: [string, string][] = [
    ['chat', 'Chat'],
    ['docs', 'Docs'],
    ['memory', 'Memory'],
    ['screen', 'Screen'],
    ...drawerTabs.map((t): [string, string] => [t.id, t.label]),
    ['settings', 'Settings'],
    ['debug', 'Debug']
  ]

  return (
    <div className="h-full w-full p-1.5">
      <div className="relative flex h-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-ink/95 text-zinc-200 shadow-[0_0_40px_rgba(90,232,255,0.08)] backdrop-blur-xl">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-luna/10 to-transparent" />

        <header className="drag relative flex items-center gap-3 px-4 pb-2 pt-3">
          <div
            className={`h-3 w-3 rounded-full ${live ? 'animate-pulse bg-luna shadow-[0_0_12px_#5ae8ff]' : voice.status === 'error' ? 'bg-red-400' : 'bg-luna/50'}`}
          />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold tracking-wide">
              Luna
              <span className="ml-2 text-[11px] font-normal text-zinc-500">
                {STATUS_LABEL[voice.status]}
                {voice.bridge && ' | Alexa bridge'}
                {voice.interview && ' | interview'}
              </span>
            </div>
            <div className={`truncate text-[11px] ${voice.status === 'error' ? 'text-red-300' : voice.detail ? 'text-amber-300' : 'text-zinc-500'}`} title={voice.detail}>
              {voice.status === 'error' || voice.detail ? voice.detail : status || '...'}
            </div>
          </div>
          <button
            onClick={() => window.luna.voiceCommand({ type: live || voice.status === 'connecting' ? 'stop' : 'start' })}
            className={`no-drag rounded-lg px-2.5 py-1 text-xs ${live ? 'bg-luna/20 text-luna' : 'bg-white/5 text-zinc-300 hover:bg-white/10'}`}
            title="Alt+Space"
          >
            {live || voice.status === 'connecting' ? 'Stop' : 'Talk'}
          </button>
          <button
            onClick={() => window.luna.hideDrawer()}
            className="no-drag grid h-7 w-7 place-items-center rounded-lg text-zinc-500 hover:bg-white/5 hover:text-zinc-200"
            title="Close"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5" fill="none">
              <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
            </svg>
          </button>
        </header>

        <nav className="relative mx-3 flex gap-0.5 rounded-xl bg-white/[0.03] p-1">
          {tabs.map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`flex-1 rounded-lg py-1.5 text-[11px] transition ${tab === id ? 'bg-white/10 text-white' : 'text-zinc-500 hover:text-zinc-300'}`}
            >
              {label}
            </button>
          ))}
        </nav>

        {confirms.length > 0 && (
          <div className="relative mx-3 mt-2 space-y-1.5">
            {confirms.map((c) => (
              <div key={c.id} className="rounded-xl border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-xs">
                <div className="font-medium text-amber-200">Luna wants to: {c.summary}</div>
                <div className="mt-0.5 text-[11px] text-amber-100/70">{c.reason}</div>
                <div className="mt-2 flex gap-2">
                  <button onClick={() => window.luna.respondConfirmation(c.id, true)} className="rounded-md bg-amber-300/90 px-3 py-1 text-black">
                    Approve
                  </button>
                  <button onClick={() => window.luna.respondConfirmation(c.id, false)} className="rounded-md bg-white/10 px-3 py-1">
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {settings && !settings.onboarded && <Onboarding settings={settings} done={() => setTab('chat')} />}

        <main className="relative min-h-0 flex-1">
          <div className={tab === 'chat' ? 'h-full' : 'hidden'}>
            <Chat />
          </div>
          {tab === 'docs' && <DocsTab doc={doc} />}
          {tab === 'memory' && <Memory />}
          {tab === 'screen' && settings && <ScreenTab settings={settings} patch={patch} />}
          {tab === 'settings' && settings && <Settings settings={settings} patch={patch} voice={voice} />}
          {tab === 'debug' && <Debug />}
          {drawerTabs.map((t) => (tab === t.id ? <div key={t.id} className="h-full">{t.render()}</div> : null))}
        </main>
      </div>
    </div>
  )
}

const QUOTE_MAX = 1000
const NOTE_MAX_MS = 120_000

/** Messages sent with a quote carry it as a [quote]...[/quote] prefix (stored that way in memory). */
function splitQuote(m: ChatMessage): ChatMessage {
  const q = m.text.match(/^\[quote\]([\s\S]*?)\[\/quote\]\n?/)
  return q ? { ...m, quote: q[1].trim(), text: m.text.slice(q[0].length) } : m
}

const fmtTime = (ms: number): string => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

type Recognition = { lang: string; continuous: boolean; interimResults: boolean; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onerror: (() => void) | null; start(): void; stop(): void }

function Chat(): React.JSX.Element {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [thinking, setThinking] = useState(false)
  const [live, setLive] = useState<{ user: string; luna: string }>({ user: '', luna: '' })
  const [input, setInput] = useState('')
  const [quote, setQuoteState] = useState<string | null>(null)
  const quoteRef = useRef<string | null>(null)
  const setQuote = (q: string | null): void => {
    quoteRef.current = q
    setQuoteState(q)
  }
  const [pill, setPill] = useState<{ x: number; y: number; text: string } | null>(null)
  const [rec, setRec] = useState<{ start: number; now: number } | null>(null)
  const [noteMsg, setNoteMsg] = useState('')
  const endRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const recRef = useRef<{ mic: MicCapture; chunks: Int16Array[]; voiced: number; timer: number; sr: Recognition | null; srText: string } | null>(null)

  useEffect(() => {
    const luna = window.luna
    const add = (m: ChatMessage): void => setMessages((list) => [...list.slice(-200), splitQuote(m)])
    const greeting: ChatMessage = { from: 'luna', text: 'Hi! Type here, or press Alt+Space / the Talk button to speak with me.', ts: Date.now() }
    void luna.chatHistory().then((h) => setMessages((list) => [...(h.length ? h.map(splitQuote) : [greeting]), ...list]))
    const offs = [
      luna.onChat((m) => {
        if (m.from !== 'user') setThinking(false)
        add(m)
      }),
      luna.onTranscript((t) => {
        if (t.final) {
          add({ from: t.from, text: t.text, ts: Date.now() })
          setLive((l) => ({ ...l, [t.from]: '' }))
        } else setLive((l) => ({ ...l, [t.from]: t.text }))
      })
    ]
    return () => {
      offs.forEach((o) => o())
      stopRecording(false)
    }
  }, [])

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, live, thinking])

  const sendText = (raw: string): void => {
    const text = raw.trim()
    if (!text) return
    const q = quoteRef.current
    setQuote(null)
    setMessages((m) => [...m, { from: 'user', text, ts: Date.now(), ...(q ? { quote: q } : {}) }])
    setThinking(true)
    window.setTimeout(() => setThinking(false), 60_000)
    window.luna.sendChat(q ? `[quote]${q}[/quote]\n${text}` : text)
  }

  const send = (): void => {
    if (!input.trim()) return
    sendText(input)
    setInput('')
  }

  const quoteIt = (text: string): void => {
    const t = text.trim().replace(/\[\/?quote\]/g, '')
    if (!t) return
    setQuote(t.length > QUOTE_MAX ? `${t.slice(0, QUOTE_MAX)}...` : t)
    setPill(null)
    window.getSelection()?.removeAllRanges()
    inputRef.current?.focus()
  }

  // highlight text inside a message: a small "Ask Luna" pill appears above the selection
  const onSelect = (): void => {
    window.setTimeout(() => {
      const sel = window.getSelection()
      const text = sel?.toString().trim() ?? ''
      const box = listRef.current
      if (!sel || !text || !box || sel.rangeCount === 0 || !box.contains(sel.anchorNode)) return setPill(null)
      const r = sel.getRangeAt(0).getBoundingClientRect()
      const b = box.getBoundingClientRect()
      setPill({ x: Math.min(Math.max(r.left + r.width / 2 - b.left, 50), b.width - 50), y: r.top - b.top + box.scrollTop - 34, text })
    }, 0)
  }

  // ---------- voice note: click to record, click again to stop and send the transcript ----------

  const stopRecording = (transcribe: boolean): void => {
    const r = recRef.current
    if (!r) return
    recRef.current = null
    window.clearInterval(r.timer)
    r.mic.stop()
    try {
      r.sr?.stop()
    } catch {
      // already stopped
    }
    setRec(null)
    if (!transcribe) return
    const n = r.chunks.reduce((a, c) => a + c.length, 0)
    if (n < 16000 * 0.4) return setNoteMsg('Too short: hold on a moment longer next time.')
    // speech models invent sentences from silence: a note with almost no voice is never sent
    if (r.voiced < 5) return setNoteMsg('No speech heard in that note.')
    const pcm = new Int16Array(n)
    let o = 0
    for (const c of r.chunks) {
      pcm.set(c, o)
      o += c.length
    }
    setNoteMsg('Transcribing...')
    void window.luna.transcribeNote(int16ToBase64(pcm)).then(async (res) => {
      // last resort: what the browser's own recognizer heard while recording
      if (!res.ok) await new Promise((ok) => window.setTimeout(ok, 400))
      const text = res.ok ? (res.text ?? '') : r.srText
      if (text.trim()) {
        setNoteMsg('')
        sendText(text)
      } else setNoteMsg(res.ok ? 'No speech heard in that note.' : `Could not transcribe: ${res.error ?? 'unknown error'}. Add a Groq key in Settings for Whisper.`)
    })
  }

  const startRecording = async (): Promise<void> => {
    setNoteMsg('')
    const mic = new MicCapture()
    const r = { mic, chunks: [] as Int16Array[], voiced: 0, timer: 0, sr: null as Recognition | null, srText: '' }
    mic.onChunk = (c) => {
      r.chunks.push(c.pcm)
      if (c.rms > 0.03) r.voiced++
    }
    try {
      await mic.start()
    } catch (e) {
      return setNoteMsg(`Microphone unavailable: ${(e as Error).message}`)
    }
    const SR = (window as unknown as { webkitSpeechRecognition?: new () => Recognition }).webkitSpeechRecognition
    if (SR) {
      try {
        const sr = new SR()
        sr.lang = navigator.language || 'en-US'
        sr.continuous = true
        sr.interimResults = false
        sr.onresult = (e) => (r.srText = Array.from(e.results, (x) => x[0]?.transcript ?? '').join(' '))
        sr.onerror = () => undefined
        sr.start()
        r.sr = sr
      } catch {
        r.sr = null
      }
    }
    const start = Date.now()
    r.timer = window.setInterval(() => {
      setRec({ start, now: Date.now() })
      if (Date.now() - start > NOTE_MAX_MS) stopRecording(true)
    }, 250)
    recRef.current = r
    setRec({ start, now: start })
  }

  const bubble = (m: { from: string; text: string; sources?: ChatMessage['sources']; quote?: string }, key: string, faded = false): React.JSX.Element => (
    <div key={key} className={`group/msg relative flex items-center gap-1 ${m.from === 'user' ? 'flex-row-reverse' : m.from === 'system' ? 'justify-center' : ''}`}>
      <div
        className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm leading-snug ${faded ? 'opacity-60' : ''} ${
          m.from === 'user'
            ? 'rounded-br-md bg-luna/15 text-cyan-50'
            : m.from === 'system'
              ? 'border border-white/5 bg-transparent text-[11px] text-zinc-500'
              : 'rounded-bl-md border border-white/5 bg-white/[0.04] text-zinc-200'
        }`}
      >
        {m.quote && (
          <div className={`mb-1.5 line-clamp-3 whitespace-pre-wrap rounded-lg border-l-2 px-2 py-1 text-[11px] ${m.from === 'user' ? 'border-cyan-200/60 bg-black/20 text-cyan-100/70' : 'border-luna/60 bg-black/20 text-zinc-400'}`}>
            {m.quote}
          </div>
        )}
        {m.text}
        {!!m.sources?.length && (
          <div className="mt-1.5 flex flex-wrap gap-1 whitespace-normal">
            {m.sources.map((s, i) => (
              <button
                key={i}
                onClick={() => window.luna.openLink(s.uri)}
                title={s.uri}
                className="max-w-[160px] truncate rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10px] text-zinc-400 hover:border-luna/40 hover:text-luna"
              >
                {i + 1}. {s.title || new URL(s.uri).hostname}
              </button>
            ))}
          </div>
        )}
      </div>
      {!faded && m.from !== 'system' && (
        <button
          onClick={() => quoteIt(m.text)}
          title="Reply"
          className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-zinc-500 opacity-0 transition hover:bg-white/10 hover:text-luna group-hover/msg:opacity-100"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 14L4 9l5-5" />
            <path d="M4 9h10a6 6 0 0 1 6 6v5" />
          </svg>
        </button>
      )}
    </div>
  )

  return (
    <div className="flex h-full flex-col">
      <div
        ref={listRef}
        onMouseUp={onSelect}
        onMouseDown={(e) => !(e.target as HTMLElement).closest('[data-pill]') && setPill(null)}
        onScroll={() => pill && setPill(null)}
        className="scroll-thin relative flex-1 space-y-2 overflow-y-auto px-4 py-3"
      >
        {pill && (
          <button
            data-pill
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => quoteIt(pill.text)}
            style={{ left: pill.x, top: Math.max(pill.y, 2) }}
            className="absolute z-20 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded-full border border-luna/40 bg-ink/95 px-2.5 py-1 text-[11px] font-medium text-luna shadow-[0_4px_18px_rgba(0,0,0,0.5)] hover:bg-luna/20 hover:text-white"
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
              <path d="M7 7h4v4H8.5c0 2 1 3 2.5 3.5V17c-3 -0.5 -4 -3 -4 -6V7zm8 0h4v4h-2.5c0 2 1 3 2.5 3.5V17c-3 -0.5 -4 -3 -4 -6V7z" />
            </svg>
            Ask Luna
          </button>
        )}
        {messages.map((m, i) => bubble(m, `${m.ts}-${i}`))}
        {live.user && bubble({ from: 'user', text: live.user }, 'live-user', true)}
        {live.luna && bubble({ from: 'luna', text: live.luna }, 'live-luna', true)}
        {thinking && !live.luna && (
          <div className="flex justify-start">
            <div className="flex gap-1 rounded-2xl rounded-bl-md border border-white/5 bg-white/[0.04] px-3 py-2.5">
              {[0, 1, 2].map((i) => (
                <span key={i} className="h-1.5 w-1.5 animate-bounce rounded-full bg-luna/70" style={{ animationDelay: `${i * 0.15}s` }} />
              ))}
            </div>
          </div>
        )}
        <div ref={endRef} />
      </div>
      <div className="p-3">
        {quote && (
          <div className="mb-1.5 flex items-start gap-2 rounded-xl border border-white/10 bg-white/[0.04] py-1.5 pl-2 pr-1">
            <div className="min-w-0 flex-1 border-l-2 border-luna/70 pl-2">
              <div className="text-[10px] font-medium text-luna">Replying to</div>
              <div className="line-clamp-2 whitespace-pre-wrap text-[11px] text-zinc-400">{quote}</div>
            </div>
            <button onClick={() => setQuote(null)} title="Cancel reply" className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-zinc-500 hover:bg-white/10 hover:text-zinc-200">
              <svg width="10" height="10" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="3" fill="none">
                <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        )}
        {noteMsg && <div className="mb-1 truncate px-1 text-[11px] text-zinc-500" title={noteMsg}>{noteMsg}</div>}
        <div className={`flex items-center gap-2 rounded-xl border bg-white/[0.03] px-3 py-2 ${rec ? 'border-red-400/50' : 'border-white/10 focus-within:border-luna/40'}`}>
          {rec ? (
            <div className="flex flex-1 items-center gap-2 text-sm text-red-300">
              <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
              Recording {fmtTime(rec.now - rec.start)}
              <span className="text-[11px] text-zinc-500">click the mic to send</span>
            </div>
          ) : (
            <input
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && send()}
              placeholder={quote ? 'Ask about the quote...' : 'Message Luna...'}
              className="flex-1 bg-transparent text-sm outline-none placeholder:text-zinc-600"
              autoFocus
            />
          )}
          <button
            onClick={() => (rec ? stopRecording(true) : void startRecording())}
            title={rec ? 'Stop and send voice note' : 'Record a voice note'}
            className={`grid h-7 w-7 place-items-center rounded-full transition ${rec ? 'animate-pulse bg-red-500/90 text-white shadow-[0_0_14px_rgba(239,68,68,0.8)]' : 'text-zinc-400 hover:bg-white/10 hover:text-luna'}`}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <rect x="9" y="3" width="6" height="11" rx="3" fill={rec ? 'currentColor' : 'none'} />
              <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
            </svg>
          </button>
          {!rec && (
            <button onClick={send} className="text-xs font-medium text-luna hover:text-white">
              Send
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

const CATEGORIES = ['personal', 'preferences', 'coding', 'projects', 'habits', 'jokes', 'other']

function Memory(): React.JSX.Element {
  const [items, setItems] = useState<MemoryItem[]>([])
  const [edit, setEdit] = useState<{ id?: number; category: string; content: string } | null>(null)
  const [note, setNote] = useState('')
  const [quick, setQuick] = useState('')

  useEffect(() => {
    const load = (): void => void window.luna.listMemories().then(setItems)
    load()
    return window.luna.onMemoriesChanged(load)
  }, [])

  const save = async (): Promise<void> => {
    if (!edit?.content.trim()) return
    setItems(await window.luna.saveMemory({ ...edit, content: edit.content.trim() }))
    setEdit(null)
  }

  const hygiene = async (): Promise<void> => {
    setNote('Tidying...')
    const r = await window.luna.runHygiene()
    setNote(r.ok ? (r.processed ? `Learned from ${String(r.processed)} new turns.` : 'Nothing new to learn yet.') : String(r.error))
    setItems(await window.luna.listMemories())
  }

  const groups = CATEGORIES.map((c) => [c, items.filter((i) => i.category === c)] as const).filter(([, l]) => l.length)

  return (
    <div className="scroll-thin h-full space-y-3 overflow-y-auto p-3">
      <div className="flex gap-1.5">
        <input
          value={quick}
          onChange={(e) => setQuick(e.target.value)}
          onKeyDown={async (e) => {
            if (e.key !== 'Enter' || !quick.trim()) return
            setItems(await window.luna.saveMemory({ category: 'personal', content: quick.trim() }))
            setQuick('')
            setNote('Remembered.')
          }}
          placeholder='Teach Luna a fact, e.g. "I prefer short answers" (Enter)'
          className="min-w-0 flex-1 rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-sm outline-none focus:border-luna/50"
        />
      </div>
      <div className="flex items-center gap-2">
        <button className={btn} onClick={() => setEdit({ category: 'personal', content: '' })}>
          + Add memory
        </button>
        <button className={btn} onClick={() => void hygiene()}>
          Learn from recent chats
        </button>
        <span className="truncate text-[11px] text-zinc-500">{note || `${items.length} memories`}</span>
      </div>

      {edit && (
        <Card>
          <select
            value={edit.category}
            onChange={(e) => setEdit({ ...edit, category: e.target.value })}
            className="mb-2 rounded-md border border-white/10 bg-black/60 px-2 py-1 text-xs"
          >
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <textarea
            value={edit.content}
            onChange={(e) => setEdit({ ...edit, content: e.target.value })}
            rows={3}
            autoFocus
            className="w-full resize-none rounded-lg border border-white/10 bg-black/40 p-2 text-sm outline-none focus:border-luna/50"
          />
          <div className="mt-2 flex gap-2">
            <button className={btn} onClick={() => void save()}>
              Save
            </button>
            <button className={btn} onClick={() => setEdit(null)}>
              Cancel
            </button>
          </div>
        </Card>
      )}

      {groups.map(([cat, list]) => (
        <Section key={cat} title={cat}>
          {list.map((m) => (
            <div key={m.id} className="group flex items-start gap-2 rounded-lg border border-white/5 bg-white/[0.03] px-3 py-2 text-sm">
              <span className="flex-1">{m.content}</span>
              <button className="text-[11px] text-zinc-500 opacity-0 hover:text-luna group-hover:opacity-100" onClick={() => setEdit(m)}>
                edit
              </button>
              <button
                className="text-[11px] text-zinc-500 opacity-0 hover:text-red-400 group-hover:opacity-100"
                onClick={async () => setItems(await window.luna.deleteMemory(m.id))}
              >
                delete
              </button>
            </div>
          ))}
        </Section>
      ))}
      {!items.length && !edit && (
        <div className="pt-8 text-center text-xs text-zinc-500">
          Nothing remembered yet. Luna learns from your conversations (tidied up after 90s of quiet), or you can add facts here.
        </div>
      )}
    </div>
  )
}

/** Text field that only commits on blur, so typing does not spam settings writes. */
function LazyField(props: { label: string; value: string; commit: (v: string) => void; placeholder?: string; hint?: string }) {
  const [v, setV] = useState(props.value)
  useEffect(() => setV(props.value), [props.value])
  return (
    <div onBlur={() => v !== props.value && props.commit(v.trim())}>
      <Field label={props.label} value={v} set={setV} placeholder={props.placeholder} hint={props.hint} />
    </div>
  )
}

function Settings({ settings: s, patch, voice }: { settings: LunaSettings; patch: (p: Partial<LunaSettings>) => void; voice: VoiceState }) {
  return (
    <div className="scroll-thin h-full space-y-5 overflow-y-auto p-3">
      <BrainSettings settings={s} patch={patch} voice={voice} />

      <Section title="General" save>
        <Toggle label="Mute / Sleep" hint="Cuts the mic and puts Luna to sleep (Alt+Shift+M)" on={s.muted} set={(v) => patch({ muted: v })} />
        <Toggle label="Desktop Roaming" hint="Let Luna hop around on her own" on={s.roaming} set={(v) => patch({ roaming: v })} />
        <Slider label="Size" value={s.size} min={160} max={520} step={10} set={(v) => patch({ size: v })} hint="Ctrl + scroll over Luna also resizes" />
        <Toggle label="Drag-edge resize" hint="Shows a resize grip on Luna's corner when you hover" on={s.edgeResize} set={(v) => patch({ edgeResize: v })} />
        <label className="flex items-center justify-between gap-3 rounded-xl border border-white/5 bg-white/[0.03] px-3 py-2.5 text-sm">
          <span>Visual mode</span>
          <select
            value={s.petVisual}
            onChange={(e) => patch({ petVisual: e.target.value as LunaSettings['petVisual'] })}
            className="rounded-md border border-white/10 bg-black/60 px-2 py-1 text-xs"
          >
            <option value="hybrid">Hybrid (EMO Eyes + GIFs)</option>
            <option value="eyes">EMO Eyes Only</option>
            <option value="gifs">GIFs Only</option>
          </select>
        </label>
        <LazyField
          label="Extra GIF folder"
          value={s.gifDir}
          commit={(v) => patch({ gifDir: v })}
          placeholder="C:\Users\you\Luna\gifs (default)"
          hint="GIFs here are sorted by filename keywords: happy, sleep, eat, love, angry, dizzy, calm, play"
        />
        <LazyField label="Your name" value={s.userName} commit={(v) => patch({ userName: v })} />
        <LazyField label="Home city (weather)" value={s.city} commit={(v) => patch({ city: v })} placeholder="e.g. Bengaluru" />
      </Section>

      <Section title="Personality" save>
        <Slider label="Humor" value={s.humor} set={(v) => patch({ humor: v })} />
        <Slider label="Curiosity / Playfulness" value={s.playfulness} set={(v) => patch({ playfulness: v })} />
        <Slider label="Gentle Nudge" value={s.nudge} set={(v) => patch({ nudge: v })} hint="How much Luna nudges you about breaks, focus and habits" />
        <Card>
          <div className="mb-1.5 text-sm">Speech style</div>
          <div className="grid grid-cols-4 gap-1">
            {(['casual', 'balanced', 'formal', 'hinglish'] as const).map((st) => (
              <button
                key={st}
                onClick={() => patch({ speechStyle: st })}
                className={`rounded-md py-1 text-xs capitalize ${s.speechStyle === st ? 'bg-luna/25 text-white' : 'bg-white/5 text-zinc-400'}`}
              >
                {st}
              </button>
            ))}
          </div>
        </Card>
      </Section>

      <Section title="Alexa bridge" save>
        <Toggle
          label="Alexa bridge"
          hint='Or say "Luna, talk to Alexa". Luna speaks "Alexa, ..." out loud and relays.'
          on={s.alexaBridge}
          set={(v) => window.luna.voiceCommand({ type: 'bridge', on: v })}
        />
        <Slider label="Max back-and-forth turns" value={s.alexaMaxTurns} min={1} max={10} set={(v) => patch({ alexaMaxTurns: v })} />
      </Section>

      <Section title="Hands & Studio" save>
        <div className="flex flex-wrap gap-1.5">
          <button className={btn} onClick={() => window.luna.studio.setHandMode('studio')}>
            Open 3D Studio (hands)
          </button>
          <button className={btn} onClick={() => window.luna.studio.setHandMode('pet')}>
            Hand play with Luna
          </button>
          <button className={btn} onClick={() => window.luna.studio.setHandMode('off')}>
            Camera off
          </button>
        </div>
        <div className="text-[11px] text-zinc-500">Webcam stays off until you turn it on here or by voice. Esc Esc always turns it off.</div>
      </Section>

      <Section title="System" save>
        <StartupToggle />
        <Toggle label="Show setup again" hint="Re-run the first-launch setup" on={false} set={() => patch({ onboarded: false })} />
      </Section>

      <Section title="Integrations" save>
        <SpotifyCard s={s} patch={patch} />
      </Section>

      <Card>
        <div className="mb-1 text-sm text-zinc-200">Shortcuts</div>
        <div className="text-xs text-zinc-400">
          <Row k="Alt + Space" v="Talk / open workspace" />
          <Row k="Alt + Shift + M" v="Mute / sleep" />
          <Row k="Esc Esc" v="Kill switch: stop everything" />
          <Row k="Click" v="Poke (4+ in 3s makes her angry)" />
          <Row k="Shake drag" v="Make her dizzy" />
        </div>
      </Card>
    </div>
  )
}

function StartupToggle() {
  const [on, setOn] = useState(false)
  useEffect(() => void window.luna.getLaunchAtStartup().then(setOn), [])
  return (
    <Toggle
      label="Launch at Windows startup"
      hint="Applies to the installed app (not dev mode)"
      on={on}
      set={(v) => {
        setOn(v)
        window.luna.setLaunchAtStartup(v)
      }}
    />
  )
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between py-0.5">
      <span className="font-mono text-zinc-300">{k}</span>
      <span>{v}</span>
    </div>
  )
}

function Debug(): React.JSX.Element {
  const t = (a: string): void => window.luna.trigger(a)
  return (
    <div className="scroll-thin h-full space-y-4 overflow-y-auto p-3">
      <Section title="Test Dock">
        <div className="grid grid-cols-3 gap-1.5">
          {TEST_DOCK.map(([label, a]) => (
            <button key={a} onClick={() => t(a)} className={btn}>
              {label}
            </button>
          ))}
        </div>
      </Section>
      <Section title={`Moods (${MOOD_NAMES.length})`}>
        <div className="grid grid-cols-3 gap-1.5">
          {MOOD_NAMES.map((m) => (
            <button key={m} onClick={() => t(`mood:${m}`)} className={btn}>
              {m}
            </button>
          ))}
        </div>
      </Section>
      <Section title={`Gestures (${GESTURE_NAMES.length})`}>
        <div className="grid grid-cols-3 gap-1.5">
          {GESTURE_NAMES.map((g) => (
            <button key={g} onClick={() => t(`gesture:${g}`)} className={btn}>
              {g}
            </button>
          ))}
        </div>
      </Section>
    </div>
  )
}
