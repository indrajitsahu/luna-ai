// Some OpenAI-compatible models (e.g. gpt-oss on Groq) answer a text chat with a raw tool call like
// {"tool": "update_app_setting", "parameters": {...}}. These are pulled out of the reply so they can be
// run in the background and never shown in a chat bubble.

export interface TextToolCall {
  name: string
  args: Record<string, unknown>
}

/** End index (exclusive) of the balanced JSON object starting at `start`, or -1. */
function objectEnd(s: string, start: number): number {
  let depth = 0
  let str = false
  for (let i = start; i < s.length; i++) {
    const c = s[i]
    if (str) {
      if (c === '\\') i++
      else if (c === '"') str = false
    } else if (c === '"') str = true
    else if (c === '{') depth++
    else if (c === '}' && --depth === 0) return i + 1
  }
  return -1
}

function asArgs(v: unknown): Record<string, unknown> | null {
  if (v === undefined || v === null) return {}
  if (typeof v === 'string') {
    try {
      return asArgs(JSON.parse(v))
    } catch {
      return null
    }
  }
  return typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

function toCalls(v: unknown, known: (n: string) => boolean, hinted?: string): TextToolCall[] | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (Array.isArray(o.tool_calls)) {
    const all = o.tool_calls.map((c) => toCalls(c, known))
    return all.every(Boolean) ? (all as TextToolCall[][]).flat() : null
  }
  const fn = o.function && typeof o.function === 'object' ? (o.function as Record<string, unknown>) : null
  const name = String(fn?.name ?? o.tool ?? o.name ?? o.tool_name ?? o.action ?? '')
  if (name && known(name)) {
    const args = asArgs(fn ? (fn.arguments ?? fn.parameters) : (o.parameters ?? o.arguments ?? o.args ?? o.input ?? o.params))
    return args ? [{ name, args }] : null
  }
  // harmony leak: "to=functions.update_app_setting {"setting": ...}" carries only the arguments
  if (hinted && known(hinted)) return [{ name: hinted, args: o }]
  return null
}

/**
 * Pulls tool calls for known tools out of a reply and returns the remaining human text.
 * JSON that does not name a known tool (say, an example the user asked for) is left alone.
 */
export function extractToolCalls(raw: string, known: (name: string) => boolean): { text: string; calls: TextToolCall[] } {
  let text = raw
  const calls: TextToolCall[] = []
  let from = 0
  for (;;) {
    const start = text.indexOf('{', from)
    if (start < 0) break
    const end = objectEnd(text, start)
    if (end < 0) break
    let parsed: unknown
    try {
      parsed = JSON.parse(text.slice(start, end))
    } catch {
      from = start + 1
      continue
    }
    const before = text.slice(0, start)
    const hint = before.match(/(?:to=)?functions\.([a-z_][a-z0-9_]*)[^{\n]{0,40}$/i)
    const found = toCalls(parsed, known, hint?.[1])
    if (!found) {
      from = end
      continue
    }
    calls.push(...found)
    // drop the block together with a ```json fence and any harmony markers around it
    let a = start
    let b = end
    const pre = before.match(/(?:<\|[a-z_]+\|>|\bto=functions\.[a-z0-9_]+|\bcommentary\b|\s|json|```)*$/i)
    if (pre) a -= pre[0].length
    const post = text.slice(end).match(/^(?:\s|```|<\|[a-z_]+\|>)*/)
    if (post) b += post[0].length
    text = `${text.slice(0, a)}${a > 0 && b < text.length ? '\n' : ''}${text.slice(b)}`
    from = a
  }
  return { text: text.trim(), calls }
}

/** Short human confirmation for a tool run from a text reply. */
export function toolConfirmation(call: TextToolCall, result: { ok: boolean; [k: string]: unknown }): string {
  if (result.status === 'pending_confirmation') return `I need your OK first: ${String(result.summary ?? call.name)}. Approve it in the confirmation card.`
  if (result.blocked) return `I can't do that one: ${String(result.reason ?? 'blocked for safety')}.`
  if (!result.ok) return `Hmm, that didn't work: ${String(result.error ?? 'unknown error')}.`
  if (call.name === 'update_app_setting') {
    const key = String(call.args.setting ?? '')
    const on = /^(on|true|yes|enable|enabled|1)$/i.test(String(call.args.value ?? ''))
    if (key === 'mute') return on ? 'Muted myself!' : "Unmuted! I'm back."
    return `Done! ${key.replace(/_/g, ' ')} is now ${String(call.args.value ?? '')}.`
  }
  return 'Done!'
}
