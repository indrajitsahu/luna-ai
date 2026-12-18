// OpenAI-compatible client for the FreeLLMAPI router (or any /v1/chat/completions endpoint).

export interface RouterConfig {
  baseURL: string
  apiKey: string
  model: string
}

export type ChatContent = string | ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[]

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: ChatContent
}

export interface ChatOptions {
  temperature?: number
  maxTokens?: number
  json?: boolean
  signal?: AbortSignal
  timeoutMs?: number
}

export class RouterError extends Error {
  constructor(
    message: string,
    readonly status?: number
  ) {
    super(message)
  }
}

function endpoint(baseURL: string, p: string): string {
  return `${baseURL.replace(/\/+$/, '')}${p}`
}

export async function routerChat(
  cfg: RouterConfig,
  messages: ChatMessage[],
  opts: ChatOptions = {},
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  if (!cfg.baseURL) throw new RouterError('router base URL not configured')
  if (!cfg.apiKey) throw new RouterError('router API key not configured')
  const body: Record<string, unknown> = {
    model: cfg.model,
    messages,
    temperature: opts.temperature ?? 0.7,
    stream: false
  }
  if (opts.maxTokens) body.max_tokens = opts.maxTokens
  if (opts.json) body.response_format = { type: 'json_object' }

  const send = async (b: Record<string, unknown>): Promise<Response> => {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 90_000)
    opts.signal?.addEventListener('abort', () => ctrl.abort())
    try {
      return await fetchImpl(endpoint(cfg.baseURL, '/chat/completions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify(b),
        signal: ctrl.signal
      })
    } finally {
      clearTimeout(timer)
    }
  }

  let res = await send(body)
  // some routed models reject response_format; retry once without it
  if (!res.ok && opts.json && res.status === 400) {
    delete body.response_format
    res = await send(body)
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new RouterError(`router ${res.status}: ${text.slice(0, 300)}`, res.status)
  }
  const data = (await res.json()) as { choices?: { message?: { content?: unknown } }[] }
  const content = data.choices?.[0]?.message?.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.map((c) => (typeof c === 'string' ? c : (c?.text ?? ''))).join('')
  throw new RouterError('router returned no content')
}

export async function routerModels(cfg: RouterConfig, fetchImpl: typeof fetch = fetch): Promise<string[]> {
  const res = await fetchImpl(endpoint(cfg.baseURL, '/models'), {
    headers: { Authorization: `Bearer ${cfg.apiKey}` }
  })
  if (!res.ok) throw new RouterError(`router ${res.status}`, res.status)
  const data = (await res.json()) as { data?: { id: string }[] }
  return (data.data ?? []).map((m) => m.id)
}

/** Extract the first JSON object from a model reply (handles ```json fences and chatter). */
export function extractJson<T = unknown>(text: string): T {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const raw = fenced ? fenced[1] : text
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('no JSON object in reply')
  return JSON.parse(raw.slice(start, end + 1)) as T
}
