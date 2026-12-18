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

/** Microsoft neural voices (the same family Edge reads aloud with), picked by language and Luna's gender. */
export function neuralVoice(lang: 'Odia' | 'Hindi' | 'Hinglish' | 'English' | null, gender: 'female' | 'male'): { name: string; locale: string } {
  const f = gender === 'female'
  if (lang === 'Odia') return { name: f ? 'or-IN-SubhasiniNeural' : 'or-IN-SukantNeural', locale: 'or-IN' }
  if (lang === 'Hindi') return { name: f ? 'hi-IN-SwaraNeural' : 'hi-IN-MadhurNeural', locale: 'hi-IN' }
  return { name: f ? 'en-IN-NeerjaNeural' : 'en-IN-PrabhatNeural', locale: 'en-IN' }
}
