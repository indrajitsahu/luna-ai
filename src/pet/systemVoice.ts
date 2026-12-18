// Windows (speechSynthesis) read-aloud voice: the one picked in Settings, else the best match for the language.

export const systemVoicePrefs = { name: '', rate: 1.05, pitch: 1.2 }

export function pickSystemVoice(langPrefix = 'en'): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis?.getVoices() ?? []
  const picked = voices.find((v) => v.name === systemVoicePrefs.name)
  // the picked voice is used for its own language; Hindi / Odia text still needs a voice of that language
  if (picked && (langPrefix === 'en' || picked.lang.startsWith(langPrefix))) return picked
  return (
    voices.find((v) => v.lang.startsWith(langPrefix) && /natural|aria|jenny|zira|heera|kalpana|female/i.test(v.name)) ??
    voices.find((v) => v.lang.startsWith(langPrefix)) ??
    picked ??
    voices.find((v) => v.lang.startsWith('en')) ??
    null
  )
}
