import { app, safeStorage } from 'electron'
import { join } from 'node:path'
import fs from 'node:fs'
import type { LunaSettings, SecretName } from '../shared/types'

export const DEFAULT_PRIVACY = ['password', '1password', 'bitwarden', 'keepass', 'lastpass', 'dashlane', 'inprivate', 'incognito', 'private browsing', 'banking', 'bank']

type Stored = Omit<LunaSettings, 'hasGeminiKey' | 'hasRouterKey' | 'hasSpotifyToken'> & { x?: number; y?: number }

const DEFAULTS: Stored = {
  muted: false,
  roaming: true,
  size: 280,
  userName: '',
  city: '',
  liveModel: 'gemini-4-live',
  voice: 'Leda',
  routerBaseUrl: 'http://127.0.0.1:31415/v1',
  routerModel: 'gemini-3.5-flash',
  visionModel: 'gemini-3.5-flash',
  humor: 60,
  playfulness: 70,
  nudge: 40,
  speechStyle: 'balanced',
  wakeWord: false,
  alexaBridge: false,
  alexaMaxTurns: 4,
  onboarded: false,
  dryRun: true,
  agentMaxSteps: 15,
  agentPlanner: 'gemini',
  agentModel: 'gemini-3.5-flash',
  recordMic: true,
  recordSystemAudio: true,
  privacyKeywords: DEFAULT_PRIVACY
}

const file = (n: string): string => join(app.getPath('userData'), n)

class SettingsStore {
  data: Stored = { ...DEFAULTS }
  private secrets: Partial<Record<SecretName, string>> = {}

  load(): void {
    try {
      this.data = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file('luna-settings.json'), 'utf8')) }
    } catch {
      this.data = { ...DEFAULTS }
    }
    try {
      this.secrets = JSON.parse(fs.readFileSync(file('luna-secrets.json'), 'utf8'))
    } catch {
      this.secrets = {}
    }
  }

  save(): void {
    try {
      fs.writeFileSync(file('luna-settings.json'), JSON.stringify(this.data, null, 2))
    } catch {
      // non-fatal
    }
  }

  public(): LunaSettings {
    const { x: _x, y: _y, ...rest } = this.data
    return {
      ...rest,
      hasGeminiKey: !!this.secrets.gemini,
      hasRouterKey: !!this.secrets.router,
      hasSpotifyToken: !!this.secrets.spotify
    }
  }

  patch(p: Partial<LunaSettings>): void {
    for (const k of Object.keys(p) as (keyof LunaSettings)[]) {
      if (k.startsWith('has')) continue
      const v = p[k]
      if (v === undefined || typeof v !== typeof DEFAULTS[k as keyof Stored]) continue
      ;(this.data as unknown as Record<string, unknown>)[k] = v
    }
    this.data.size = Math.min(520, Math.max(160, Math.round(this.data.size)))
    this.data.alexaMaxTurns = Math.min(8, Math.max(1, Math.round(this.data.alexaMaxTurns)))
    this.data.agentMaxSteps = Math.min(40, Math.max(1, Math.round(this.data.agentMaxSteps)))
    this.save()
  }

  // ---------- secrets: encrypted with DPAPI via safeStorage, never plain text ----------

  setSecret(name: SecretName, value: string): boolean {
    const v = value.trim()
    if (!v) {
      delete this.secrets[name]
    } else {
      if (!safeStorage.isEncryptionAvailable()) return false
      this.secrets[name] = safeStorage.encryptString(v).toString('base64')
    }
    fs.writeFileSync(file('luna-secrets.json'), JSON.stringify(this.secrets))
    return true
  }

  getSecret(name: SecretName): string {
    const enc = this.secrets[name]
    if (!enc) return ''
    try {
      return safeStorage.decryptString(Buffer.from(enc, 'base64'))
    } catch {
      return ''
    }
  }
}

export const settings = new SettingsStore()
