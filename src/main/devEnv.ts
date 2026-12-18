// Optional developer keys from a local .env (repo root) in unpackaged dev runs only.
// Packaged builds ignore .env completely: end users bring their own keys through Settings,
// stored encrypted with safeStorage in %APPDATA%, never inside the repo folder.
import { app } from 'electron'
import fs from 'node:fs'
import { join } from 'node:path'
import type { SecretName } from '../shared/types'

export const ENV_KEYS: Partial<Record<SecretName, string>> = {
  gemini: 'GEMINI_API_KEY',
  router: 'ROUTER_API_KEY',
  groq: 'GROQ_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  openai: 'OPENAI_API_KEY',
  elevenlabs: 'ELEVENLABS_API_KEY',
  tavily: 'TAVILY_API_KEY',
  azure: 'AZURE_SPEECH_KEY'
}

export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/)
    if (!m || line.trimStart().startsWith('#')) continue
    out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }
  return out
}

export function loadDevEnv(): void {
  if (app.isPackaged) return
  try {
    const vars = parseEnv(fs.readFileSync(join(app.getAppPath(), '.env'), 'utf8'))
    for (const [k, v] of Object.entries(vars)) if (v && !process.env[k]) process.env[k] = v
  } catch {
    // no .env: fine, keys come from Settings
  }
}

/** A dev key from .env, '' in packaged builds. */
export function devEnv(name: string): string {
  return app.isPackaged ? '' : (process.env[name] ?? '').trim()
}
