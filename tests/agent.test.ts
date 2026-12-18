import { describe, expect, it } from 'vitest'
import { ComputerUseLoop, parsePlan, type AgentDeps, type PlannedStep } from '../src/agent/computerUseLoop'
import { checkAgentAction } from '../src/tools/safetyGate'
import { vkFor } from '../src/agent/winInput'
import { frameDiff, matchPrivacy } from '../src/screen/captureService'

function harness(plans: PlannedStep[], over: Partial<AgentDeps> = {}) {
  const calls: string[] = []
  const overlays: unknown[] = []
  let cursor = { x: 0, y: 0 }
  const input = {
    cursor: async () => cursor,
    move: async (x: number, y: number) => (calls.push(`move ${x},${y}`), (cursor = { x, y })),
    click: async (x: number, y: number, b = 'left', n = 1) => (calls.push(`click ${b} x${n} ${x},${y}`), (cursor = { x, y })),
    drag: async (x1: number, y1: number, x2: number, y2: number) => (calls.push(`drag ${x1},${y1}->${x2},${y2}`), (cursor = { x: x2, y: y2 })),
    scroll: async (x: number, y: number, d: string, a = 3) => (calls.push(`scroll ${d} ${a}`), (cursor = { x, y })),
    type: async (t: string) => calls.push(`type ${t}`),
    press: async (k: string) => calls.push(`press ${k}`),
    hotkey: async (k: string[]) => calls.push(`hotkey ${k.join('+')}`)
  }
  let i = 0
  const deps: AgentDeps = {
    snapshot: async () => ({ jpeg: 'x', width: 100, height: 100 }),
    shield: async () => ({ blocked: false }),
    plan: async () => plans[Math.min(i++, plans.length - 1)],
    gate: (a, ctx) => checkAgentAction(a, ctx),
    confirm: async () => true,
    input,
    toPhysical: (nx, ny) => ({ x: Math.round((nx / 999) * 1920), y: Math.round((ny / 999) * 1080) }),
    overlay: (s) => overlays.push(s),
    settle: async () => {},
    sleep: async () => {},
    dryRun: false,
    maxSteps: 15,
    ...over
  }
  return { deps, calls, overlays, setCursor: (x: number, y: number) => (cursor = { x, y }) }
}

const step = (action: PlannedStep['action'], intent = 'do it', safety: PlannedStep['safety_decision'] = 'allow'): PlannedStep => ({ thought: '', intent, safety_decision: safety, action })

describe('ComputerUseLoop', () => {
  it('drives live input with normalized -> physical coordinates', async () => {
    const h = harness([
      step({ type: 'click', x: 499, y: 499 }, 'click the editor'),
      step({ type: 'type', text: 'hello', press_enter: true }, 'type greeting'),
      step({ type: 'hotkey', keys: ['ctrl', 's'] }, 'save'),
      step({ type: 'done', summary: 'typed hello' })
    ])
    const r = await new ComputerUseLoop(h.deps).run('type hello')
    expect(r.status).toBe('done')
    expect(r.summary).toBe('typed hello')
    expect(h.calls).toEqual(['click left x1 959,539', 'type hello', 'press enter', 'hotkey ctrl+s'])
  })

  it('dry run never sends input but shows the reticle', async () => {
    const h = harness([step({ type: 'click', x: 100, y: 200 }), step({ type: 'done', summary: 'ok' })], { dryRun: true })
    const r = await new ComputerUseLoop(h.deps).run('x')
    expect(r.status).toBe('done')
    expect(h.calls).toEqual([])
    expect(h.overlays.some((o) => (o as { reticle?: { nx: number } }).reticle?.nx === 100 / 999)).toBe(true)
    expect(r.steps[0].outcome).toMatch(/simulated/)
  })

  it('blocks destructive typing via the hardcoded gate', async () => {
    const h = harness([step({ type: 'type', text: 'format C:' })])
    const r = await new ComputerUseLoop(h.deps).run('x')
    expect(r.status).toBe('blocked')
    expect(h.calls).toEqual([])
  })

  it('asks for confirmation on risky intents and stops when declined', async () => {
    let asked = ''
    const h = harness([step({ type: 'click', x: 10, y: 10 }, 'click Send to email the report')], {
      confirm: async (s) => ((asked = s), false)
    })
    const r = await new ComputerUseLoop(h.deps).run('x')
    expect(asked).toMatch(/Send/)
    expect(r.status).toBe('aborted')
    expect(h.calls).toEqual([])
  })

  it('respects the model safety_decision', async () => {
    let asked = false
    const h = harness([step({ type: 'click', x: 10, y: 10 }, 'open menu', 'require_confirmation'), step({ type: 'done', summary: 'ok' })], {
      confirm: async () => ((asked = true), true)
    })
    await new ComputerUseLoop(h.deps).run('x')
    expect(asked).toBe(true)
    expect(h.calls).toHaveLength(1)
  })

  it('pauses when the human moves the mouse away and resumes on request', async () => {
    // the plan made before the takeover is discarded and the screen re-observed
    const h = harness([step({ type: 'click', x: 499, y: 499 }), step({ type: 'click', x: 600, y: 600 }, 'stale'), step({ type: 'click', x: 700, y: 700 }), step({ type: 'done', summary: 'ok' })])
    let clicks = 0
    const loop = new ComputerUseLoop({
      ...h.deps,
      settle: async () => void (clicks++ === 0 && h.setCursor(10, 10)) // user grabs the mouse after the first click
    })
    const p = loop.run('x')
    await new Promise((r) => setTimeout(r, 20))
    expect(loop.paused).toBe(true)
    expect(h.calls).toHaveLength(1)
    loop.resume()
    const r = await p
    expect(r.status).toBe('done')
    expect(h.calls).toHaveLength(2)
    expect(h.overlays.some((o) => (o as { paused?: boolean }).paused)).toBe(true)
  })

  it('abort stops a paused run and clears the overlay', async () => {
    const h = harness([step({ type: 'click', x: 499, y: 499 }), step({ type: 'click', x: 600, y: 600 })])
    const loop = new ComputerUseLoop({ ...h.deps, settle: async () => void h.setCursor(10, 10) })
    const p = loop.run('x')
    await new Promise((r) => setTimeout(r, 20))
    loop.abort()
    const r = await p
    expect(r.status).toBe('aborted')
    expect(h.overlays[h.overlays.length - 1]).toEqual({ active: false })
  })

  it('stops at the step limit and on privacy shield', async () => {
    const h = harness([step({ type: 'scroll', x: 500, y: 500, direction: 'down' })], { maxSteps: 3 })
    expect((await new ComputerUseLoop(h.deps).run('x')).status).toBe('max_steps')
    const h2 = harness([step({ type: 'done' })], { shield: async () => ({ blocked: true, reason: 'bitwarden' }) })
    expect((await new ComputerUseLoop(h2.deps).run('x')).status).toBe('privacy')
  })
})

describe('parsePlan', () => {
  it('parses and clamps planner JSON', () => {
    const p = parsePlan('```json\n{"thought":"t","intent":"open","safety_decision":"allow","action":{"type":"click","x":1200,"y":-5}}\n```')
    expect(p.action).toMatchObject({ type: 'click', x: 999, y: 0 })
  })
  it('rejects unknown actions and missing coordinates', () => {
    expect(() => parsePlan('{"action":{"type":"format_disk"}}')).toThrow()
    expect(() => parsePlan('{"action":{"type":"click"}}')).toThrow()
  })
})

describe('helpers', () => {
  it('maps key names to virtual keys', () => {
    expect(vkFor('Enter')).toBe(0x0d)
    expect(vkFor('ctrl')).toBe(0x11)
    expect(vkFor('a')).toBe(0x41)
    expect(vkFor('F5')).toBe(0x74)
    expect(vkFor('7')).toBe(0x37)
    expect(vkFor('nope')).toBeNull()
  })
  it('privacy shield matches window titles and process names', () => {
    const kw = ['bitwarden', 'inprivate', 'incognito', 'banking']
    expect(matchPrivacy('Vault - Bitwarden', 'Bitwarden', kw)).toBe('bitwarden')
    expect(matchPrivacy('New tab - [InPrivate] - Microsoft Edge', 'msedge', kw)).toBe('inprivate')
    expect(matchPrivacy('Notepad', 'notepad', kw)).toBeNull()
  })
  it('frame diff is 0 for identical frames and large for different ones', () => {
    const a = Buffer.alloc(4 * 64, 10)
    const b = Buffer.alloc(4 * 64, 250)
    expect(frameDiff(a, Buffer.from(a))).toBe(0)
    expect(frameDiff(a, b)).toBeGreaterThan(0.9)
  })
})
