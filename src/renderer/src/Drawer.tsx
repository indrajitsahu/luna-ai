import { useEffect, useRef, useState } from 'react'
import type { ChatMessage, LunaSettings } from '@shared/types'
import { GESTURE_NAMES, MOOD_NAMES } from '@pet/BehaviorEngine'

type Tab = 'chat' | 'viewer' | 'settings' | 'debug'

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

const PHASE1_REPLIES = [
  "I heard you! My brain isn't wired up yet, that comes in Phase 2.",
  'Ooh, noted. Once my thinking module is connected I can actually help with that.',
  "I'm just a face right now, but a very attentive one.",
  'Got it. Ask me again when my brain arrives!'
]

export function Drawer(): React.JSX.Element {
  const [tab, setTab] = useState<Tab>('chat')
  const [settings, setSettings] = useState<LunaSettings>({ muted: false, roaming: true, size: 280 })
  const [status, setStatus] = useState('')

  useEffect(() => {
    const luna = window.luna
    luna.getSettings().then(setSettings)
    const offs = [luna.onSettings(setSettings), luna.onStatus(setStatus)]
    return () => offs.forEach((o) => o())
  }, [])

  const patch = (p: Partial<LunaSettings>): void => window.luna.setSettings(p)

  return (
    <div className="h-full w-full p-1.5">
      <div className="relative flex h-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-ink/95 text-zinc-200 shadow-[0_0_40px_rgba(90,232,255,0.08)] backdrop-blur-xl">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-luna/10 to-transparent" />

        <header className="drag relative flex items-center gap-3 px-4 pb-2 pt-3">
          <div className="h-3 w-3 rounded-full bg-luna shadow-[0_0_12px_#5ae8ff]" />
          <div className="flex-1">
            <div className="text-sm font-semibold tracking-wide">Luna</div>
            <div className="truncate text-[11px] text-zinc-500">{status || 'connecting...'}</div>
          </div>
          <button
            onClick={() => window.luna.hideDrawer()}
            className="no-drag grid h-7 w-7 place-items-center rounded-lg text-zinc-500 hover:bg-white/5 hover:text-zinc-200"
            title="Close (Alt+Space)"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5" fill="none">
              <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
            </svg>
          </button>
        </header>

        <nav className="relative mx-3 flex gap-1 rounded-xl bg-white/[0.03] p-1">
          {(['chat', 'viewer', 'settings', 'debug'] as Tab[]).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`flex-1 rounded-lg py-1.5 text-xs capitalize transition ${
                tab === t ? 'bg-white/10 text-white' : 'text-zinc-500 hover:text-zinc-300'
              }`}
            >
              {t}
            </button>
          ))}
        </nav>

        <main className="relative min-h-0 flex-1">
          {tab === 'chat' && <Chat />}
          {tab === 'viewer' && <Viewer />}
          {tab === 'settings' && <Settings settings={settings} patch={patch} />}
          {tab === 'debug' && <Debug />}
        </main>
      </div>
    </div>
  )
}

function Chat(): React.JSX.Element {
  const [messages, setMessages] = useState<ChatMessage[]>([
    { from: 'luna', text: "Hi! I'm Luna. Poke me, drag me, or say something.", ts: Date.now() }
  ])
  const [input, setInput] = useState('')
  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  const send = (): void => {
    const text = input.trim()
    if (!text) return
    setInput('')
    setMessages((m) => [...m, { from: 'user', text, ts: Date.now() }])
    window.luna.trigger('gesture:think')
    setTimeout(() => {
      const reply = PHASE1_REPLIES[Math.floor(Math.random() * PHASE1_REPLIES.length)]
      setMessages((m) => [...m, { from: 'luna', text: reply, ts: Date.now() }])
      window.luna.say(reply)
    }, 900)
  }

  return (
    <div className="flex h-full flex-col">
      <div className="scroll-thin flex-1 space-y-2 overflow-y-auto px-4 py-3">
        {messages.map((m) => (
          <div key={m.ts + m.text} className={`flex ${m.from === 'user' ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm leading-snug ${
                m.from === 'user'
                  ? 'rounded-br-md bg-luna/15 text-cyan-50'
                  : 'rounded-bl-md border border-white/5 bg-white/[0.04] text-zinc-200'
              }`}
            >
              {m.text}
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      <div className="p-3">
        <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 focus-within:border-luna/40">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && send()}
            placeholder="Talk to Luna..."
            className="flex-1 bg-transparent text-sm outline-none placeholder:text-zinc-600"
            autoFocus
          />
          <button onClick={send} className="text-xs font-medium text-luna hover:text-white">
            Send
          </button>
        </div>
      </div>
    </div>
  )
}

function Viewer(): React.JSX.Element {
  const [text, setText] = useState('')
  const [editing, setEditing] = useState(true)
  const lines = text.split('\n')

  return (
    <div className="flex h-full flex-col p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs text-zinc-500">{lines.length} lines</span>
        <button
          onClick={() => setEditing((e) => !e)}
          className="rounded-md bg-white/5 px-2 py-1 text-xs text-zinc-300 hover:bg-white/10"
        >
          {editing ? 'View' : 'Edit'}
        </button>
      </div>
      {editing ? (
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Paste code or a document to view it here..."
          spellCheck={false}
          className="scroll-thin flex-1 resize-none rounded-xl border border-white/10 bg-black/40 p-3 font-mono text-xs text-zinc-200 outline-none focus:border-luna/40"
        />
      ) : (
        <pre className="scroll-thin flex-1 overflow-auto rounded-xl border border-white/10 bg-black/40 p-3 font-mono text-xs leading-5">
          {lines.map((l, i) => (
            <div key={i} className="flex">
              <span className="w-9 shrink-0 select-none pr-3 text-right text-zinc-600">{i + 1}</span>
              <span className="whitespace-pre text-zinc-200">{l}</span>
            </div>
          ))}
        </pre>
      )}
    </div>
  )
}

function Toggle({ label, hint, on, set }: { label: string; hint: string; on: boolean; set: (v: boolean) => void }) {
  return (
    <button
      onClick={() => set(!on)}
      className="flex w-full items-center justify-between rounded-xl border border-white/5 bg-white/[0.03] px-3 py-2.5 text-left hover:bg-white/[0.05]"
    >
      <div>
        <div className="text-sm">{label}</div>
        <div className="text-[11px] text-zinc-500">{hint}</div>
      </div>
      <div className={`h-5 w-9 rounded-full p-0.5 transition ${on ? 'bg-luna/70' : 'bg-white/10'}`}>
        <div className={`h-4 w-4 rounded-full bg-white transition ${on ? 'translate-x-4' : ''}`} />
      </div>
    </button>
  )
}

function Settings({ settings, patch }: { settings: LunaSettings; patch: (p: Partial<LunaSettings>) => void }) {
  return (
    <div className="scroll-thin h-full space-y-2 overflow-y-auto p-3">
      <Toggle
        label="Mute / Sleep"
        hint="Luna dozes off and stays quiet"
        on={settings.muted}
        set={(v) => patch({ muted: v })}
      />
      <Toggle
        label="Desktop Roaming"
        hint="Let Luna hop around on her own"
        on={settings.roaming}
        set={(v) => patch({ roaming: v })}
      />
      <div className="rounded-xl border border-white/5 bg-white/[0.03] px-3 py-2.5">
        <div className="flex justify-between text-sm">
          <span>Size</span>
          <span className="text-zinc-500">{settings.size}px</span>
        </div>
        <input
          type="range"
          min={160}
          max={520}
          step={10}
          value={settings.size}
          onChange={(e) => patch({ size: Number(e.target.value) })}
          className="mt-2 w-full accent-[#5ae8ff]"
        />
        <div className="text-[11px] text-zinc-500">Tip: Ctrl + scroll over Luna to resize</div>
      </div>
      <div className="rounded-xl border border-white/5 bg-white/[0.03] px-3 py-2.5 text-xs text-zinc-400">
        <div className="mb-1 text-sm text-zinc-200">Shortcuts</div>
        <Row k="Alt + Space" v="Toggle workspace + focus mode" />
        <Row k="Esc Esc" v="Kill switch: stop everything" />
        <Row k="Click" v="Poke (4+ in 3s makes her angry)" />
        <Row k="Hover head" v="Pet her to calm down" />
        <Row k="Shake drag" v="Make her dizzy" />
      </div>
    </div>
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
  const btn = 'rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1.5 text-xs hover:border-luna/40 hover:bg-luna/10'
  return (
    <div className="scroll-thin h-full space-y-4 overflow-y-auto p-3">
      <section>
        <h3 className="mb-2 text-[11px] uppercase tracking-widest text-zinc-500">Test Dock</h3>
        <div className="grid grid-cols-3 gap-1.5">
          {TEST_DOCK.map(([label, a]) => (
            <button key={a} onClick={() => t(a)} className={btn}>
              {label}
            </button>
          ))}
        </div>
      </section>
      <section>
        <h3 className="mb-2 text-[11px] uppercase tracking-widest text-zinc-500">Moods ({MOOD_NAMES.length})</h3>
        <div className="grid grid-cols-3 gap-1.5">
          {MOOD_NAMES.map((m) => (
            <button key={m} onClick={() => t(`mood:${m}`)} className={btn}>
              {m}
            </button>
          ))}
        </div>
      </section>
      <section>
        <h3 className="mb-2 text-[11px] uppercase tracking-widest text-zinc-500">
          Gestures ({GESTURE_NAMES.length})
        </h3>
        <div className="grid grid-cols-3 gap-1.5">
          {GESTURE_NAMES.map((g) => (
            <button key={g} onClick={() => t(`gesture:${g}`)} className={btn}>
              {g}
            </button>
          ))}
        </div>
      </section>
    </div>
  )
}
