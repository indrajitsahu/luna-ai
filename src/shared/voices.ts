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

export interface NamedVoice {
  name: string
  gender: 'female' | 'male'
  label: string
}

/** Microsoft neural voices offered in the Edge Neural picker ('' = follow language and Luna's gender). */
export const NEURAL_VOICES: NamedVoice[] = [
  { name: 'en-US-AvaMultilingualNeural', gender: 'female', label: 'Ava - sweet, multilingual' },
  { name: 'en-US-EmmaMultilingualNeural', gender: 'female', label: 'Emma - cheerful, multilingual' },
  { name: 'en-IN-NeerjaNeural', gender: 'female', label: 'Neerja - warm, Indian English' },
  { name: 'en-US-AndrewMultilingualNeural', gender: 'male', label: 'Andrew - warm, multilingual' },
  { name: 'en-IN-PrabhatNeural', gender: 'male', label: 'Prabhat - friendly, Indian English' }
]

/** Groq Orpheus (canopylabs/orpheus-v1-english) voices. */
export const GROQ_VOICES: NamedVoice[] = [
  { name: 'hannah', gender: 'female', label: 'Hannah - warm' },
  { name: 'diana', gender: 'female', label: 'Diana - soft' },
  { name: 'autumn', gender: 'female', label: 'Autumn - bright' },
  { name: 'troy', gender: 'male', label: 'Troy - friendly' },
  { name: 'austin', gender: 'male', label: 'Austin - upbeat' },
  { name: 'daniel', gender: 'male', label: 'Daniel - calm' }
]

/** Neural voice for a reply: the picked voice, except Odia / Hindi text, which needs a voice of that language. */
export function pickNeuralVoice(picked: string, lang: 'Odia' | 'Hindi' | 'Hinglish' | 'English' | null, gender: 'female' | 'male'): { name: string; locale: string } {
  const v = NEURAL_VOICES.find((n) => n.name === picked)
  if (!v || lang === 'Odia' || (lang === 'Hindi' && !v.name.includes('Multilingual'))) return neuralVoice(lang, v?.gender ?? gender)
  return { name: v.name, locale: v.name.slice(0, 5) }
}
