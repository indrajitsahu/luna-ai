// Minimal Gemini REST client (generateContent) used by the text brain, vision and the agent.
import type { ChatMessage, ChatOptions } from './routerClient'

export interface GeminiImage {
  mime: string
  data: string // base64
}

export class GeminiError extends Error {
  constructor(
    message: string,
    readonly status?: number
  ) {
    super(message)
  }
}

const API = 'https://generativelanguage.googleapis.com/v1beta/models'

/** OpenAI-style messages -> Gemini generateContent. */
export async function geminiChat(
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  opts: ChatOptions = {},
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  if (!apiKey) throw new GeminiError('Gemini API key not set')
  const system = messages.filter((m) => m.role === 'system').map((m) => (typeof m.content === 'string' ? m.content : '')).join('\n\n')
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts:
        typeof m.content === 'string'
          ? [{ text: m.content }]
          : m.content.map((c) => {
              if (c.type === 'text') return { text: c.text }
              const match = c.image_url.url.match(/^data:([^;]+);base64,(.*)$/)
              return match ? { inline_data: { mime_type: match[1], data: match[2] } } : { text: c.image_url.url }
            })
    }))
  // Gemini requires alternating turns starting with user; merge consecutive same-role turns
  const merged: typeof contents = []
  for (const c of contents) {
    const last = merged[merged.length - 1]
    if (last && last.role === c.role) last.parts.push(...c.parts)
    else merged.push(c)
  }
  if (merged[0]?.role === 'model') merged.unshift({ role: 'user', parts: [{ text: '(conversation start)' }] })
  const body: Record<string, unknown> = {
    contents: merged,
    generationConfig: {
      temperature: opts.temperature ?? 0.7,
      ...(opts.maxTokens ? { maxOutputTokens: opts.maxTokens } : {}),
      ...(opts.json ? { responseMimeType: 'application/json' } : {})
    }
  }
  if (system) body.systemInstruction = { parts: [{ text: system }] }
  if (opts.search) body.tools = [{ google_search: {} }]
  const timeout = opts.timeoutMs ?? 90_000
  let res: Response
  try {
    res = await fetchImpl(`${API}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout)
    })
  } catch (e) {
    const err = e as Error
    if (err.name === 'TimeoutError' || err.name === 'AbortError') throw new GeminiError(`Gemini did not answer within ${Math.round(timeout / 1000)}s`)
    throw new GeminiError(`Cannot reach Gemini: ${err.message}`)
  }
  const data = (await res.json().catch(() => ({}))) as {
    error?: { message?: string }
    candidates?: {
      content?: { parts?: { text?: string; thought?: boolean }[] }
      finishReason?: string
      groundingMetadata?: { groundingChunks?: { web?: { uri?: string; title?: string } }[]; webSearchQueries?: string[] }
    }[]
  }
  if (!res.ok) throw new GeminiError(`Gemini ${res.status}: ${data.error?.message ?? res.statusText}`, res.status)
  const text = (data.candidates?.[0]?.content?.parts ?? [])
    .filter((p) => !p.thought)
    .map((p) => p.text ?? '')
    .join('')
  if (!text) throw new GeminiError(`Gemini returned no text (${data.candidates?.[0]?.finishReason ?? 'empty'})`)
  const chunks = data.candidates?.[0]?.groundingMetadata?.groundingChunks ?? []
  if (opts.onSources && chunks.length) {
    const seen = new Set<string>()
    const sources = chunks
      .map((c) => ({ title: c.web?.title ?? '', uri: c.web?.uri ?? '' }))
      .filter((s) => s.uri && !seen.has(s.title || s.uri) && seen.add(s.title || s.uri))
    if (sources.length) opts.onSources(sources.slice(0, 6))
  }
  return text
}

export async function geminiGenerate(
  apiKey: string,
  model: string,
  prompt: { system?: string; text: string; images?: GeminiImage[]; json?: boolean; temperature?: number },
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const messages: ChatMessage[] = []
  if (prompt.system) messages.push({ role: 'system', content: prompt.system })
  messages.push({
    role: 'user',
    content: [
      { type: 'text', text: prompt.text },
      ...(prompt.images ?? []).map((i) => ({ type: 'image_url' as const, image_url: { url: `data:${i.mime};base64,${i.data}` } }))
    ]
  })
  return geminiChat(apiKey, model, messages, { json: prompt.json, temperature: prompt.temperature ?? 0.2 }, fetchImpl)
}
