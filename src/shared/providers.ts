// Text & vision brain presets. Switching providers only changes provider, key and model.
import type { SecretName } from './types'

export type ProviderId = 'google' | 'freellmapi' | 'groq' | 'openrouter' | 'openai' | 'custom'

export interface ProviderPreset {
  label: string
  baseUrl: string
  model: string
  models: string[]
  secret: SecretName
  keyHint: string
}

export const PROVIDERS: Record<ProviderId, ProviderPreset> = {
  google: {
    label: 'Google AI Studio (Free / Paid)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-3.5-flash-lite',
    models: ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen'],
    secret: 'gemini',
    keyHint: 'AIza... from aistudio.google.com/apikey (same key as voice)'
  },
  freellmapi: {
    label: 'FreeLLMAPI (Local Router)',
    baseUrl: 'http://127.0.0.1:31415/v1',
    model: 'auto',
    models: ['auto'],
    secret: 'router',
    keyHint: 'From your local FreeLLMAPI app'
  },
  groq: {
    label: 'Groq (Free / Fast)',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'openai/gpt-oss-120b',
    models: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b', 'llama-3.3-70b-versatile'],
    secret: 'groq',
    keyHint: 'gsk_... from console.groq.com/keys'
  },
  openrouter: {
    label: 'OpenRouter (Free / Paid)',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'google/gemma-4-31b-it:free',
    models: ['google/gemma-4-31b-it:free'],
    secret: 'openrouter',
    keyHint: 'sk-or-... from openrouter.ai/keys'
  },
  openai: {
    label: 'OpenAI (Paid)',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    models: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4.1'],
    secret: 'openai',
    keyHint: 'sk-... from platform.openai.com/api-keys'
  },
  custom: {
    label: 'Custom OpenAI-Compatible',
    baseUrl: 'http://localhost:8000/v1',
    model: '',
    models: [],
    secret: 'custom',
    keyHint: 'Key for your endpoint (leave empty if none)'
  }
}

export const PROVIDER_IDS = Object.keys(PROVIDERS) as ProviderId[]

/** Gemini models used when the primary text provider fails. */
export const GEMINI_FALLBACK = ['gemini-3.5-flash-lite', 'gemini-3.8-flash']

/** Live models tried in order when the chosen one is unavailable or out of quota. */
export const LIVE_MODELS = ['gemini-live-1', 'gemini-4-live', 'gemini-3.8-live']

export const LIVE_WS_URL = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent'

/** A Live close before setupComplete that another model might not hit (quota, unknown or unsupported model). */
export function liveRetryable(code: number, reason: string): boolean {
  return /quota|not found|not supported|unsupported|resource.?exhausted|overloaded|unavailable/i.test(reason) || code === 1011 || code === 1013
}

/** Human-readable text for a Live WebSocket close. */
export function liveCloseText(code: number, reason: string): string {
  const r = reason.trim()
  if (/quota/i.test(r)) return `Quota exceeded for this Live model (code ${code})`
  if (code === 1006 && !r) return 'Connection dropped before the server answered (code 1006: network, firewall or proxy)'
  return r ? `${r} (code ${code})` : `Connection closed (code ${code})`
}

export function liveModelChain(primary: string): string[] {
  return [...new Set([primary.replace(/^models\//, '').trim(), ...LIVE_MODELS].filter(Boolean))]
}
