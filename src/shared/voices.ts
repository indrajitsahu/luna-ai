// Gemini prebuilt voices, grouped for the picker. Same names work for Live and Gemini TTS.

export interface VoicePreset {
  name: string
  gender: 'female' | 'male'
  feel: string
}

export const VOICE_PRESETS: VoicePreset[] = [
  { name: 'Aoede', gender: 'female', feel: 'breezy, sweet' },
  { name: 'Leda', gender: 'female', feel: 'youthful, warm' },
  { name: 'Kore', gender: 'female', feel: 'firm, clear' },
  { name: 'Zephyr', gender: 'female', feel: 'bright, cheerful' },
  { name: 'Sulafat', gender: 'female', feel: 'warm, gentle' },
  { name: 'Puck', gender: 'male', feel: 'upbeat, friendly' },
  { name: 'Fenrir', gender: 'male', feel: 'excitable, lively' },
  { name: 'Charon', gender: 'male', feel: 'calm, informative' },
  { name: 'Orus', gender: 'male', feel: 'firm, warm' }
]

export function findVoice(name: string): VoicePreset | undefined {
  return VOICE_PRESETS.find((v) => v.name.toLowerCase() === name.trim().toLowerCase())
}

export function voiceForGender(gender: 'female' | 'male', current: string): string {
  if (findVoice(current)?.gender === gender) return findVoice(current)!.name
  return VOICE_PRESETS.find((v) => v.gender === gender)!.name
}
