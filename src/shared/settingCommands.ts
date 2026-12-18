// Turns a spoken settings request ("switch to male voice", "humor high") into a settings patch.
import type { LunaSettings } from './types'
import { findVoice, voiceForGender } from './voices'

export const SETTING_KEYS = [
  'voice',
  'voice_gender',
  'wake_word',
  'visual_mode',
  'humor',
  'playfulness',
  'nudge',
  'speech_style',
  'roaming',
  'thinking_hum',
  'read_aloud_provider',
  'size',
  'mute',
  'user_name',
  'city'
] as const
export type SettingKey = (typeof SETTING_KEYS)[number]

const ON = /^(on|true|yes|enable|enabled|start|1)$/i
const OFF = /^(off|false|no|disable|disabled|stop|0)$/i

function flag(v: string): boolean | null {
  return ON.test(v) ? true : OFF.test(v) ? false : null
}

function level(v: string): number | null {
  const n = Number(v)
  if (Number.isFinite(n)) return Math.max(0, Math.min(100, Math.round(n)))
  if (/^(low|less|min|minimum|none)$/i.test(v)) return 20
  if (/^(medium|mid|normal|default|balanced)$/i.test(v)) return 55
  if (/^(high|more|max|maximum|lots)$/i.test(v)) return 90
  return null
}

export function settingPatch(key: string, raw: unknown, s: LunaSettings): { patch: Partial<LunaSettings> } | { error: string } {
  const v = String(raw ?? '').trim()
  const bad = (expect: string): { error: string } => ({ error: `"${v}" is not valid for ${key}; expected ${expect}` })
  switch (key as SettingKey) {
    case 'voice': {
      const p = findVoice(v)
      return p ? { patch: { voice: p.name } } : bad('a voice name like Aoede, Leda, Kore, Zephyr, Sulafat, Puck, Fenrir, Charon or Orus')
    }
    case 'voice_gender': {
      const g = /^(male|man|boy|masculine)$/i.test(v) ? 'male' : /^(female|woman|girl|feminine)$/i.test(v) ? 'female' : null
      return g ? { patch: { voice: voiceForGender(g, s.voice) } } : bad('male or female')
    }
    case 'visual_mode': {
      const m = /gif/i.test(v) && !/eye/i.test(v) ? 'gifs' : /eye|emo/i.test(v) ? 'eyes' : /hybrid|both|mix/i.test(v) ? 'hybrid' : null
      return m ? { patch: { petVisual: m } } : bad('hybrid, eyes or gifs')
    }
    case 'speech_style': {
      const st = (['casual', 'balanced', 'formal', 'hinglish'] as const).find((x) => x === v.toLowerCase())
      return st ? { patch: { speechStyle: st } } : bad('casual, balanced, formal or hinglish')
    }
    case 'read_aloud_provider': {
      const p = (['neural', 'groq', 'gemini', 'elevenlabs', 'system'] as const).find((x) => x === v.toLowerCase().replace(/^(edge|azure|edge neural)$/, 'neural').replace(/^orpheus$/, 'groq'))
      return p ? { patch: { ttsProvider: p } } : bad('neural (edge), groq, gemini, elevenlabs or system')
    }
    case 'humor':
    case 'playfulness':
    case 'nudge': {
      const n = level(v)
      return n === null ? bad('low, medium, high or 0-100') : { patch: { [key]: n } }
    }
    case 'size': {
      const named: Record<string, number> = { small: 180, medium: 240, large: 320, 'extra large': 400, xl: 400 }
      const n = named[v.toLowerCase()] ?? Number(v)
      return Number.isFinite(n) && n >= 160 && n <= 520 ? { patch: { size: Math.round(n) } } : bad('small, medium, large, extra large or 160-520')
    }
    case 'user_name':
    case 'city':
      return v ? { patch: key === 'city' ? { city: v } : { userName: v } } : bad('a non-empty value')
    case 'wake_word':
    case 'roaming':
    case 'thinking_hum':
    case 'mute': {
      const f = flag(v)
      if (f === null) return bad('on or off')
      const field = { wake_word: 'wakeWord', roaming: 'roaming', thinking_hum: 'thinkingHum', mute: 'muted' } as const
      return { patch: { [field[key as keyof typeof field]]: f } }
    }
    default:
      return { error: `unknown setting "${key}"; known: ${SETTING_KEYS.join(', ')}` }
  }
}
