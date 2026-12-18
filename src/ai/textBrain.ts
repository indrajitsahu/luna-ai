// Unified text & vision brain: one provider (preset + key + model) with a silent Gemini fallback.
import { GEMINI_FALLBACK, PROVIDERS, type ProviderId } from '../shared/providers'
import type { SecretName } from '../shared/types'
import { geminiChat, GeminiError } from './gemini'
import { RouterError, routerChat, type ChatMessage, type ChatOptions } from './routerClient'

export interface BrainConfig {
  provider: ProviderId
  baseUrl: string
  model: string
  visionModel: string // '' = same as model
  key(name: SecretName): string
}

export interface BrainOptions extends ChatOptions {
  vision?: boolean
  /** skip the Gemini fallback (used by Test connection) */
  noFallback?: boolean
}

export interface BrainResult {
  text: string
  provider: string
  model: string
  fallback: boolean
  ms: number
  primaryError?: string
}

export type ChatFn = (messages: ChatMessage[], opts?: BrainOptions) => Promise<string>

const PRIMARY_TIMEOUT = 15_000

/** Errors that should silently move on to the Gemini fallback. */
export function shouldFallback(e: unknown): boolean {
  if (e instanceof RouterError || e instanceof GeminiError) {
    if (e.status === undefined) return true // offline, timeout, missing key
    return e.status === 429 || e.status >= 500 || e.status === 401 || e.status === 403 || e.status === 404
  }
  return true
}

function modelFor(cfg: BrainConfig, vision?: boolean): string {
  return (vision && cfg.visionModel.trim()) || cfg.model.trim() || PROVIDERS[cfg.provider].model
}

async function callPrimary(cfg: BrainConfig, messages: ChatMessage[], opts: BrainOptions, fetchImpl: typeof fetch): Promise<string> {
  const model = modelFor(cfg, opts.vision)
  const timeoutMs = opts.timeoutMs ?? PRIMARY_TIMEOUT
  if (cfg.provider === 'google') return geminiChat(cfg.key('gemini'), model, messages, { ...opts, timeoutMs }, fetchImpl)
  const preset = PROVIDERS[cfg.provider]
  const apiKey = cfg.key(preset.secret)
  if (!apiKey && cfg.provider !== 'custom') throw new RouterError(`${preset.label} API key not set`)
  return routerChat({ baseURL: cfg.baseUrl || preset.baseUrl, apiKey, model }, messages, { ...opts, timeoutMs }, fetchImpl)
}

export async function brainChat(cfg: BrainConfig, messages: ChatMessage[], opts: BrainOptions = {}, fetchImpl: typeof fetch = fetch): Promise<BrainResult> {
  const t0 = Date.now()
  const model = modelFor(cfg, opts.vision)
  try {
    const text = await callPrimary(cfg, messages, opts, fetchImpl)
    return { text, provider: cfg.provider, model, fallback: false, ms: Date.now() - t0 }
  } catch (e) {
    const gemKey = cfg.key('gemini')
    if (opts.noFallback || !gemKey || !shouldFallback(e)) throw e
    const primaryError = (e as Error).message
    const chain = GEMINI_FALLBACK.filter((m) => !(cfg.provider === 'google' && m === model))
    let last: unknown = e
    for (const m of chain) {
      try {
        const text = await geminiChat(gemKey, m, messages, { ...opts, timeoutMs: Math.max(opts.timeoutMs ?? 0, 60_000) }, fetchImpl)
        console.log(`[luna] text brain fell back to ${m}: ${primaryError}`)
        return { text, provider: 'google', model: m, fallback: true, ms: Date.now() - t0, primaryError }
      } catch (err) {
        last = err
        // one quota covers every Gemini model: stop at the first 429 instead of walking the chain
        if (/\b429\b|quota|resource.?exhausted/i.test((err as Error).message)) break
      }
    }
    throw new Error(`${primaryError} (Gemini fallback also failed: ${(last as Error).message})`)
  }
}

/** Real lightweight completion against the primary provider only. */
export async function brainTest(cfg: BrainConfig, fetchImpl: typeof fetch = fetch): Promise<{ ok: boolean; ms?: number; model?: string; reply?: string; error?: string }> {
  try {
    const r = await brainChat(cfg, [{ role: 'user', content: 'Reply with exactly one word: pong' }], { noFallback: true, timeoutMs: 10_000, temperature: 0 }, fetchImpl)
    return { ok: true, ms: r.ms, model: r.model, reply: r.text.trim().slice(0, 60) }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}
