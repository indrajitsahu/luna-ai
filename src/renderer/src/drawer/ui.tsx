import type { ReactNode } from 'react'

export const btn =
  'rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1.5 text-xs hover:border-luna/40 hover:bg-luna/10 disabled:opacity-40'

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-[11px] uppercase tracking-widest text-zinc-500">{title}</h3>
      {children}
    </section>
  )
}

export function Card({ children }: { children: ReactNode }) {
  return <div className="rounded-xl border border-white/5 bg-white/[0.03] px-3 py-2.5">{children}</div>
}

export function Toggle({ label, hint, on, set }: { label: string; hint?: string; on: boolean; set: (v: boolean) => void }) {
  return (
    <button
      onClick={() => set(!on)}
      className="flex w-full items-center justify-between rounded-xl border border-white/5 bg-white/[0.03] px-3 py-2.5 text-left hover:bg-white/[0.05]"
    >
      <div>
        <div className="text-sm">{label}</div>
        {hint && <div className="text-[11px] text-zinc-500">{hint}</div>}
      </div>
      <div className={`h-5 w-9 shrink-0 rounded-full p-0.5 transition ${on ? 'bg-luna/70' : 'bg-white/10'}`}>
        <div className={`h-4 w-4 rounded-full bg-white transition ${on ? 'translate-x-4' : ''}`} />
      </div>
    </button>
  )
}

export function Slider({
  label,
  value,
  set,
  min = 0,
  max = 100,
  step = 1,
  hint
}: {
  label: string
  value: number
  set: (v: number) => void
  min?: number
  max?: number
  step?: number
  hint?: string
}) {
  return (
    <Card>
      <div className="flex justify-between text-sm">
        <span>{label}</span>
        <span className="text-zinc-500">{value}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => set(Number(e.target.value))}
        className="mt-2 w-full accent-[#5ae8ff]"
      />
      {hint && <div className="text-[11px] text-zinc-500">{hint}</div>}
    </Card>
  )
}

export function Field({
  label,
  value,
  set,
  placeholder,
  type = 'text',
  hint
}: {
  label: string
  value: string
  set: (v: string) => void
  placeholder?: string
  type?: string
  hint?: string
}) {
  return (
    <label className="block">
      <div className="mb-1 text-xs text-zinc-400">{label}</div>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(e) => set(e.target.value)}
        className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-sm outline-none focus:border-luna/50"
      />
      {hint && <div className="mt-0.5 text-[11px] text-zinc-500">{hint}</div>}
    </label>
  )
}
