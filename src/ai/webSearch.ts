// Web search for providers without built-in grounding (Groq, OpenRouter, FreeLLMAPI...).
// Order in main: Gemini + Google Search grounding (Gemini key) > Tavily (optional key) > Wikipedia (keyless, facts only).
import type { WebSource } from '../shared/types'

export interface WebResult extends WebSource {
  snippet: string
}

const strip = (s: string): string =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()

export async function tavilySearch(apiKey: string, query: string, fetchImpl: typeof fetch = fetch): Promise<{ answer: string; results: WebResult[] }> {
  const r = await fetchImpl('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ query, max_results: 5, include_answer: true, search_depth: 'basic' }),
    signal: AbortSignal.timeout(15_000)
  })
  const d = (await r.json().catch(() => ({}))) as { answer?: string; results?: { title?: string; url?: string; content?: string }[]; detail?: unknown }
  if (!r.ok) throw new Error(`Tavily HTTP ${r.status}`)
  return {
    answer: d.answer ?? '',
    results: (d.results ?? []).filter((x) => x.url).map((x) => ({ title: x.title ?? x.url!, uri: x.url!, snippet: (x.content ?? '').slice(0, 300) }))
  }
}

export async function wikipediaSearch(query: string, fetchImpl: typeof fetch = fetch): Promise<WebResult[]> {
  const u = `https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=4&srsearch=${encodeURIComponent(query)}`
  const r = await fetchImpl(u, { headers: { 'User-Agent': 'LunaAI/1.0 (desktop assistant)' }, signal: AbortSignal.timeout(10_000) })
  if (!r.ok) throw new Error(`Wikipedia HTTP ${r.status}`)
  const d = (await r.json()) as { query?: { search?: { title: string; snippet: string }[] } }
  return (d.query?.search ?? []).map((x) => ({
    title: x.title,
    uri: `https://en.wikipedia.org/wiki/${encodeURIComponent(x.title.replace(/ /g, '_'))}`,
    snippet: strip(x.snippet)
  }))
}

/** A chat reply that only asks for a search: "[mood:x] [search: gold price india today]" */
export function parseSearchTag(raw: string): string | null {
  const m = raw.match(/^\s*(?:\[mood:[^\]]*\]\s*)?\[search:\s*([^\]\n]{2,200})\]/i)
  return m ? m[1].trim() : null
}
