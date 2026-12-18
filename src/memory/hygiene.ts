import { extractJson } from '../ai/routerClient'
import type { ChatFn } from '../ai/textBrain'
import { MEMORY_CATEGORIES, type HygieneResult, type Memory, type MemoryStore, type Turn } from './store'

export function hygienePrompt(memories: Memory[], turns: Turn[], previousSummary?: string): string {
  const mem = memories.map((m) => `${m.id} | ${m.category} | ${m.content}`).join('\n') || '(none)'
  const conv = turns.map((t) => `${t.role === 'user' ? 'User' : 'Luna'}: ${t.text}`).join('\n')
  return `You maintain the long-term memory of Luna, a desktop AI companion, about her user.

EXISTING MEMORIES (id | category | content):
${mem}

NEW CONVERSATION:
${conv}

${previousSummary ? `TODAY'S SUMMARY SO FAR: ${previousSummary}\n` : ''}
Task:
1. Extract new durable facts about the user worth remembering for weeks (preferences, coding stack, projects, recurring habits, inside jokes, personal details they shared). Ignore small talk and one-off requests.
2. Merge duplicates (update one, delete the others), fix outdated facts, delete trivial or stale ones.
3. Keep every memory one short sentence. The whole list must stay under 60 items.
4. Write a 1-3 sentence summary of today's interactions (merge with the existing summary).

Categories: ${MEMORY_CATEGORIES.join(', ')}.

Reply with ONLY a JSON object:
{"add":[{"category":"...","content":"..."}],"update":[{"id":1,"content":"...","category":"..."}],"delete":[2],"daily_summary":"..."}`
}

export function parseHygiene(text: string): HygieneResult {
  const r = extractJson<HygieneResult>(text)
  return {
    add: Array.isArray(r.add) ? r.add.filter((a) => a && typeof a.content === 'string') : [],
    update: Array.isArray(r.update) ? r.update.filter((u) => u && typeof u.id === 'number' && typeof u.content === 'string') : [],
    delete: Array.isArray(r.delete) ? r.delete.filter((d) => typeof d === 'number') : [],
    daily_summary: typeof r.daily_summary === 'string' ? r.daily_summary : undefined
  }
}

/** Distill turns since the last run into memory. Returns number of turns processed. */
export async function runHygiene(store: MemoryStore, chat: ChatFn, day: string): Promise<number> {
  const since = Number(store.getMeta('hygiene_ts') ?? 0)
  const turns = store.turnsSince(since)
  if (turns.length === 0) return 0
  const reply = await chat(
    [{ role: 'user', content: hygienePrompt(store.listMemories(), turns.slice(-120), store.getDailySummary(day)) }],
    { json: true, temperature: 0.2, timeoutMs: 30_000 }
  )
  store.applyHygiene(parseHygiene(reply), day)
  store.setMeta('hygiene_ts', String(turns[turns.length - 1].ts))
  store.pruneConversations()
  return turns.length
}
