// Gemini prebuilt voices, grouped for the picker. Same names work for Live and Gemini TTS.

export interface VoicePreset {
  name: string
  gender: 'female' | 'male'
  feel: string
}

export const VOICE_PRESETS: VoicePreset[] = [
  { name: 'Aoede', gender: 'female', feel: 'sweet, warm' },
  { name: 'Sulafat', gender: 'female', feel: 'warm' },
  { name: 'Leda', gender: 'female', feel: 'youthful' },
  { name: 'Zephyr', gender: 'female', feel: 'bright' },
  { name: 'Kore', gender: 'female', feel: 'clear' },
  { name: 'Puck', gender: 'male', feel: 'lively' },
  { name: 'Fenrir', gender: 'male', feel: 'warm' },
  { name: 'Charon', gender: 'male', feel: 'calm' },
  { name: 'Orus', gender: 'male', feel: 'firm' }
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
  { name: 'en-US-AvaMultilingualNeural', gender: 'female', label: 'Ava - warm, expressive' },
  { name: 'en-US-EmmaMultilingualNeural', gender: 'female', label: 'Emma - sweet, soft' },
  { name: 'en-US-AriaNeural', gender: 'female', label: 'Aria - bright, lively' },
  { name: 'en-IN-NeerjaNeural', gender: 'female', label: 'Neerja - warm Indian' },
  { name: 'en-US-AndrewMultilingualNeural', gender: 'male', label: 'Andrew - warm' },
  { name: 'en-US-BrianMultilingualNeural', gender: 'male', label: 'Brian - casual' },
  { name: 'en-IN-PrabhatNeural', gender: 'male', label: 'Prabhat - clear Indian' }
]

/** Groq Orpheus (canopylabs/orpheus-v1-english) voices. */
export const GROQ_VOICES: NamedVoice[] = [
  { name: 'autumn', gender: 'female', label: 'Autumn - warm, sweet' },
  { name: 'diana', gender: 'female', label: 'Diana - soft, elegant' },
  { name: 'hannah', gender: 'female', label: 'Hannah - bright, friendly' },
  { name: 'austin', gender: 'male', label: 'Austin - calm' },
  { name: 'daniel', gender: 'male', label: 'Daniel - warm' },
  { name: 'troy', gender: 'male', label: 'Troy - expressive' }
]

/** Neural voice for a reply: the picked voice, except Odia / Hindi text, which needs a voice of that language. */
export function pickNeuralVoice(picked: string, lang: 'Odia' | 'Hindi' | 'Hinglish' | 'English' | null, gender: 'female' | 'male'): { name: string; locale: string } {
  const v = NEURAL_VOICES.find((n) => n.name === picked)
  if (!v || lang === 'Odia' || (lang === 'Hindi' && !v.name.includes('Multilingual'))) return neuralVoice(lang, v?.gender ?? gender)
  return { name: v.name, locale: v.name.slice(0, 5) }
}
