// Observe -> plan -> verify -> act loop for driving the desktop. Every action passes the hardcoded
// safety gate; Dry-Run shows the reticle without sending input; a human moving the mouse pauses it.
import { extractJson } from '../ai/routerClient'
import type { GateDecision } from '../tools/safetyGate'

export type ActionType =
  | 'click'
  | 'double_click'
  | 'right_click'
  | 'move'
  | 'drag_and_drop'
  | 'type'
  | 'press_key'
  | 'hotkey'
  | 'scroll'
  | 'wait'
  | 'done'

export interface AgentAction {
  type: ActionType
  x?: number
  y?: number
  x2?: number
  y2?: number
  text?: string
  press_enter?: boolean
  key?: string
  keys?: string[]
  direction?: 'up' | 'down' | 'left' | 'right'
  amount?: number
  ms?: number
  summary?: string
}

export interface PlannedStep {
  thought: string
  intent: string
  safety_decision: 'allow' | 'require_confirmation'
  action: AgentAction
}

export interface OverlayState {
  active: boolean
  step?: number
  maxSteps?: number
  label?: string
  reticle?: { nx: number; ny: number } | null
  mode?: 'dry' | 'live'
  paused?: boolean
}

export interface StepRecord {
  step: number
  intent: string
  action: AgentAction
  outcome: string
}

export interface AgentResult {
  status: 'done' | 'aborted' | 'max_steps' | 'blocked' | 'error' | 'privacy'
  summary: string
  steps: StepRecord[]
}

export interface AgentDeps {
  snapshot(): Promise<{ jpeg: string; width: number; height: number }>
  shield(): Promise<{ blocked: boolean; reason?: string }>
  plan(task: string, history: StepRecord[], jpeg: string, step: number, maxSteps: number): Promise<PlannedStep>
  gate(action: AgentAction & { intent?: string; safety_decision?: string }, context: string): GateDecision
  confirm(summary: string, reason: string): Promise<boolean>
  input: {
    cursor(): Promise<{ x: number; y: number }>
    move(x: number, y: number): Promise<unknown>
    click(x: number, y: number, button?: 'left' | 'right' | 'middle', count?: number): Promise<unknown>
    drag(x1: number, y1: number, x2: number, y2: number): Promise<unknown>
    scroll(x: number, y: number, direction: 'up' | 'down' | 'left' | 'right', amount?: number): Promise<unknown>
    type(text: string): Promise<unknown>
    press(key: string): Promise<unknown>
    hotkey(keys: string[]): Promise<unknown>
  }
  /** normalized 0..999 screenshot coordinate -> physical screen pixel */
  toPhysical(nx: number, ny: number): { x: number; y: number }
  overlay(s: OverlayState): void
  settle(): Promise<void>
  sleep(ms: number): Promise<void>
  dryRun: boolean
  maxSteps: number
  log?(s: string): void
}

export const PLANNER_SYSTEM = `You are Luna's computer-use planner. You operate a Windows PC by looking at screenshots.
Each turn you receive the user's task, the actions taken so far, and a fresh screenshot of the current screen.
Reply with ONLY one JSON object, no prose:
{"thought": "what you see and why", "intent": "short description of this one action", "safety_decision": "allow" | "require_confirmation",
 "action": {"type": "click|double_click|right_click|move|drag_and_drop|type|press_key|hotkey|scroll|wait|done",
            "x": 0-999, "y": 0-999, "x2": 0-999, "y2": 0-999, "text": "...", "press_enter": false,
            "key": "enter", "keys": ["ctrl","s"], "direction": "down", "amount": 3, "ms": 1000, "summary": "..."}}
Rules:
- Coordinates are normalized 0-999 across the screenshot width (x) and height (y). Aim for the center of the target.
- Exactly one action per turn. Include only the fields that action needs.
- type: text is typed into the focused field; set press_enter to submit. Click the field first if it is not focused.
- Use safety_decision "require_confirmation" before sending messages or emails, deleting anything, purchases/payments/orders,
  changing system or account settings, or running commands. Never type passwords or payment details.
- If the last action did not have the expected effect, try a different approach rather than repeating it.
- When the task is finished (or impossible), use {"type":"done","summary":"what happened"}.`

export function plannerUserText(task: string, history: StepRecord[], step: number, maxSteps: number): string {
  const h = history.length
    ? history.map((s) => `${s.step}. ${s.action.type}${s.action.x !== undefined ? ` (${s.action.x},${s.action.y})` : ''}${s.action.text ? ` "${s.action.text.slice(0, 60)}"` : ''} - ${s.intent} -> ${s.outcome}`).join('\n')
    : '(none yet)'
  return `Task: ${task}\nStep ${step} of at most ${maxSteps}.\nActions so far:\n${h}\nThe screenshot shows the screen right now. What is the next single action?`
}

const ACTIONS = new Set<ActionType>(['click', 'double_click', 'right_click', 'move', 'drag_and_drop', 'type', 'press_key', 'hotkey', 'scroll', 'wait', 'done'])
const clamp999 = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? Math.min(999, Math.max(0, Math.round(v))) : undefined)

export function parsePlan(text: string): PlannedStep {
  const raw = extractJson<Record<string, unknown>>(text)
  const a = (raw.action ?? {}) as Record<string, unknown>
  const type = String(a.type ?? '') as ActionType
  if (!ACTIONS.has(type)) throw new Error(`planner returned unknown action "${type}"`)
  const action: AgentAction = {
    type,
    x: clamp999(a.x),
    y: clamp999(a.y),
    x2: clamp999(a.x2),
    y2: clamp999(a.y2),
    text: typeof a.text === 'string' ? a.text : undefined,
    press_enter: a.press_enter === true,
    key: typeof a.key === 'string' ? a.key : undefined,
    keys: Array.isArray(a.keys) ? a.keys.map(String) : undefined,
    direction: ['up', 'down', 'left', 'right'].includes(String(a.direction)) ? (a.direction as AgentAction['direction']) : undefined,
    amount: typeof a.amount === 'number' ? a.amount : undefined,
    ms: typeof a.ms === 'number' ? a.ms : undefined,
    summary: typeof a.summary === 'string' ? a.summary : undefined
  }
  const needsXY = ['click', 'double_click', 'right_click', 'move', 'drag_and_drop', 'scroll'].includes(type)
  if (needsXY && (action.x === undefined || action.y === undefined)) throw new Error(`${type} without coordinates`)
  if (type === 'drag_and_drop' && (action.x2 === undefined || action.y2 === undefined)) throw new Error('drag without end point')
  return {
    thought: String(raw.thought ?? ''),
    intent: String(raw.intent ?? type),
    safety_decision: raw.safety_decision === 'require_confirmation' ? 'require_confirmation' : 'allow',
    action
  }
}

const VERB: Partial<Record<ActionType, string>> = {
  click: 'Clicking',
  double_click: 'Double-clicking',
  right_click: 'Right-clicking',
  move: 'Moving',
  drag_and_drop: 'Dragging',
  type: 'Typing',
  press_key: 'Pressing',
  hotkey: 'Shortcut',
  scroll: 'Scrolling',
  wait: 'Waiting'
}

export class ComputerUseLoop {
  private aborted = false
  private resumeWaiter: (() => void) | null = null
  paused = false
  running = false

  constructor(private d: AgentDeps) {}

  abort(): void {
    this.aborted = true
    this.resumeWaiter?.()
  }

  resume(): void {
    this.paused = false
    this.resumeWaiter?.()
  }

  private async waitForResume(step: number, label: string): Promise<void> {
    this.paused = true
    this.d.overlay({ active: true, step, maxSteps: this.d.maxSteps, label: `Paused: you moved the mouse. ${label}`, paused: true, mode: this.d.dryRun ? 'dry' : 'live' })
    await new Promise<void>((r) => (this.resumeWaiter = r))
    this.resumeWaiter = null
    this.paused = false
  }

  async run(task: string): Promise<AgentResult> {
    this.running = true
    const steps: StepRecord[] = []
    const mode = this.d.dryRun ? 'dry' : 'live'
    let lastTarget: { x: number; y: number } | null = null
    const finish = (status: AgentResult['status'], summary: string): AgentResult => {
      this.running = false
      this.d.overlay({ active: false })
      return { status, summary, steps }
    }

    try {
      for (let step = 1; step <= this.d.maxSteps; step++) {
        if (this.aborted) return finish('aborted', 'Stopped by the user.')
        this.d.overlay({ active: true, step, maxSteps: this.d.maxSteps, label: 'Looking at the screen...', reticle: null, mode })

        const sh = await this.d.shield()
        if (sh.blocked) return finish('privacy', `Paused for privacy: ${sh.reason}`)
        const shot = await this.d.snapshot()
        if (this.aborted) return finish('aborted', 'Stopped by the user.')

        this.d.overlay({ active: true, step, maxSteps: this.d.maxSteps, label: 'Planning...', reticle: null, mode })
        let plan: PlannedStep
        try {
          plan = await this.d.plan(task, steps, shot.jpeg, step, this.d.maxSteps)
        } catch (e) {
          return finish('error', `Planner failed: ${(e as Error).message}`)
        }
        if (this.aborted) return finish('aborted', 'Stopped by the user.')
        const a = plan.action
        this.d.log?.(`step ${step}: ${a.type} ${plan.intent}`)

        if (a.type === 'done') {
          steps.push({ step, intent: plan.intent, action: a, outcome: 'finished' })
          return finish('done', a.summary || plan.intent || 'Done.')
        }

        const decision = this.d.gate({ ...a, intent: plan.intent, safety_decision: plan.safety_decision }, `${plan.thought} ${plan.intent}`)
        if (decision.action === 'block') {
          steps.push({ step, intent: plan.intent, action: a, outcome: `blocked: ${decision.reason}` })
          return finish('blocked', `Blocked by safety gate: ${decision.reason}`)
        }

        const reticle = a.x !== undefined && a.y !== undefined ? { nx: a.x / 999, ny: a.y / 999 } : null
        const label = `${VERB[a.type] ?? a.type}: ${plan.intent}`.slice(0, 90)
        this.d.overlay({ active: true, step, maxSteps: this.d.maxSteps, label, reticle, mode })

        if (decision.action === 'confirm') {
          const ok = await this.d.confirm(`Step ${step}: ${plan.intent}`, decision.reason)
          if (this.aborted) return finish('aborted', 'Stopped by the user.')
          if (!ok) {
            steps.push({ step, intent: plan.intent, action: a, outcome: 'rejected by user' })
            return finish('aborted', `You declined: ${plan.intent}`)
          }
        }

        if (this.d.dryRun) {
          await this.d.sleep(a.type === 'wait' ? Math.min(a.ms ?? 800, 2000) : 900)
          steps.push({ step, intent: plan.intent, action: a, outcome: 'simulated (dry run, screen unchanged)' })
          continue
        }

        // human takeover: if the cursor left the agent's last target, the user is driving
        if (lastTarget) {
          const cur = await this.d.input.cursor()
          if (Math.hypot(cur.x - lastTarget.x, cur.y - lastTarget.y) > 35) {
            await this.waitForResume(step, label)
            if (this.aborted) return finish('aborted', 'Stopped by the user.')
            lastTarget = null
            step--
            continue // re-observe after the human is done
          }
        }

        try {
          lastTarget = (await this.execute(a)) ?? lastTarget
        } catch (e) {
          steps.push({ step, intent: plan.intent, action: a, outcome: `failed: ${(e as Error).message}` })
          continue
        }
        steps.push({ step, intent: plan.intent, action: a, outcome: 'executed' })
        await this.d.settle()
      }
      return finish('max_steps', `Reached the ${this.d.maxSteps}-step limit.`)
    } catch (e) {
      return finish('error', (e as Error).message)
    }
  }

  /** Performs the action; returns the physical point the mouse was left at (if it moved). */
  private async execute(a: AgentAction): Promise<{ x: number; y: number } | null> {
    const i = this.d.input
    const p = a.x !== undefined && a.y !== undefined ? this.d.toPhysical(a.x, a.y) : null
    switch (a.type) {
      case 'click':
        await i.click(p!.x, p!.y, 'left', 1)
        return p
      case 'double_click':
        await i.click(p!.x, p!.y, 'left', 2)
        return p
      case 'right_click':
        await i.click(p!.x, p!.y, 'right', 1)
        return p
      case 'move':
        await i.move(p!.x, p!.y)
        return p
      case 'drag_and_drop': {
        const q = this.d.toPhysical(a.x2!, a.y2!)
        await i.drag(p!.x, p!.y, q.x, q.y)
        return q
      }
      case 'scroll':
        await i.scroll(p!.x, p!.y, a.direction ?? 'down', a.amount ?? 3)
        return p
      case 'type':
        if (a.text) await i.type(a.text)
        if (a.press_enter) await i.press('enter')
        return null
      case 'press_key':
        await i.press(a.key ?? 'enter')
        return null
      case 'hotkey':
        await i.hotkey(a.keys ?? [])
        return null
      case 'wait':
        await this.d.sleep(Math.min(Math.max(a.ms ?? 1000, 100), 5000))
        return null
      default:
        return null
    }
  }
}
