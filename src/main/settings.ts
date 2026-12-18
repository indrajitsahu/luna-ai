import { app, safeStorage } from 'electron'
import { devEnv, ENV_KEYS } from './devEnv'
import { join } from 'node:path'
import fs from 'node:fs'
import { SECRET_NAMES, type LunaSettings, type SecretName } from '../shared/types'
import { LIVE_MODELS, PROVIDERS } from '../shared/providers'

export const DEFAULT_PRIVACY = ['password', '1password', 'bitwarden', 'keepass', 'lastpass', 'dashlane', 'inprivate', 'incognito', 'private browsing', 'banking', 'bank']

type Stored = Omit<LunaSettings, 'hasGeminiKey' | 'hasRouterKey' | 'hasSpotifyToken' | 'secretsSet'> & { x?: number; y?: number; ttsV2?: boolean }

const DEFAULTS: Stored = {
  muted: false,
  roaming: true,
  size: 280,
  petVisual: 'hybrid',
  gifDir: '',
  edgeResize: false,
  thinkingHum: true,
  // neural voices by default: Gemini TTS shares the Live quota, so it is opt-in
  ttsProvider: 'neural',
  azureRegion: '',
  neuralVoice: '',
  groqVoice: 'hannah',
  systemVoice: '',
  voiceEngine: 'live',
  ttsV2: true,
  elevenVoiceId: '',
  spotifyClientId: '',
  voiceSoftness: 50,
  voiceTreble: 50,
  voicePace: 50,
  voiceExpressiveness: 50,
  userName: '',
  city: '',
  liveModel: LIVE_MODELS[0],
  textProvider: 'freellmapi',
  voice: 'Leda',
  routerBaseUrl: 'http://127.0.0.1:31415/v1',
  routerModel: PROVIDERS.freellmapi.model,
  visionModel: '',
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
      const raw = JSON.parse(fs.readFileSync(file('luna-settings.json'), 'utf8')) as Partial<Stored>
      this.data = { ...DEFAULTS, ...raw }
      // migrate pre-provider settings: the old router fields become the FreeLLMAPI / custom provider
      if (!raw.textProvider) {
        this.data.textProvider = (raw.routerBaseUrl ?? DEFAULTS.routerBaseUrl).includes(':31415') ? 'freellmapi' : 'custom'
        if (raw.visionModel === raw.routerModel) this.data.visionModel = ''
      }
      if (!(this.data.textProvider in PROVIDERS)) this.data.textProvider = 'freellmapi'
      // one-time: the old Gemini TTS default moves to neural voices (an explicit choice later is kept)
      if (!raw.ttsV2) {
        if (this.data.ttsProvider === 'gemini') this.data.ttsProvider = 'neural'
        this.data.ttsV2 = true
      }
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
    const { x: _x, y: _y, ttsV2: _v, ...rest } = this.data
    return {
      ...rest,
      routerBaseUrl: rest.routerBaseUrl || devEnv('ROUTER_BASE_URL'),
      spotifyClientId: rest.spotifyClientId || devEnv('SPOTIFY_CLIENT_ID'),
      azureRegion: rest.azureRegion || devEnv('AZURE_SPEECH_REGION'),
      hasGeminiKey: this.has('gemini'),
      hasRouterKey: this.has('router'),
      hasSpotifyToken: !!this.secrets.spotify,
      secretsSet: SECRET_NAMES.filter((n) => this.has(n))
    }
  }

  patch(p: Partial<LunaSettings>): void {
    for (const k of Object.keys(p) as (keyof LunaSettings)[]) {
      if (k.startsWith('has')) continue
      const v = p[k]
      if (v === undefined || typeof v !== typeof DEFAULTS[k as keyof Stored]) continue
      if (k === 'textProvider' && !((v as string) in PROVIDERS)) continue
      if (k === 'ttsProvider' && !['neural', 'groq', 'gemini', 'elevenlabs', 'system'].includes(v as string)) continue
      if (k === 'voiceEngine' && !['live', 'groq'].includes(v as string)) continue
      if (k === 'petVisual' && !['hybrid', 'eyes', 'gifs'].includes(v as string)) continue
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

  private has(name: SecretName): boolean {
    return !!this.secrets[name] || !!(ENV_KEYS[name] && devEnv(ENV_KEYS[name]))
  }

  getSecret(name: SecretName): string {
    const enc = this.secrets[name]
    if (!enc) return ENV_KEYS[name] ? devEnv(ENV_KEYS[name]) : ''
    try {
      return safeStorage.decryptString(Buffer.from(enc, 'base64'))
    } catch {
      return ''
    }
  }
}

export const settings = new SettingsStore()
