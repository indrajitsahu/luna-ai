// Which language the user is speaking, so Luna keeps replying in it, also after tool calls.
export type Lang = 'Odia' | 'Hindi' | 'Hinglish' | 'English'

const HINGLISH = new Set(
  'hai hain ho tha thi kya kyu kyun kaise kaisa kaun kahan kab nahi nahin mat haan ha accha acha achha theek thik yaar yar bhai mera meri mere mujhe mujhko tum tumhe tera teri aap apna apni hum humko ko ka ki ke se mein me par pe aur bhi bas abhi kal aaj kuch sab bahut bohot zara thoda karo kar karna kardo kijiye dena de do bata batao bolo chalao chala bajao baja sunao gaana gana gaane kitna kitne wala wali raha rahi rahe hoga hogi chahiye matlab samjha samjho dekho dekh suno ruko'.split(' ')
)

export function detectLanguage(text: string): Lang | null {
  const t = text.trim()
  if (!t) return null
  if (/[\u0B00-\u0B7F]/.test(t)) return 'Odia'
  if (/[\u0900-\u097F]/.test(t)) return 'Hindi'
  const words = t.toLowerCase().match(/[a-z]+/g) ?? []
  if (!words.length) return null
  const hits = words.filter((w) => HINGLISH.has(w)).length
  if (hits >= 2 || (words.length <= 3 && hits >= 1)) return 'Hinglish'
  return words.length >= 2 ? 'English' : null
}

/** The note added to every tool result so a tool call never resets her language or tone. */
export function languageNote(lang: Lang | null): string {
  if (!lang) return 'Keep replying in the language and tone the user is using.'
  const how = {
    Odia: 'natural spoken Odia',
    Hindi: 'Hindi',
    Hinglish: 'Hinglish (Hindi-English mix, Roman script)',
    English: 'English'
  }[lang]
  return `The user is speaking ${lang}. Tell them the result in ${how}, in the same mood and tone as before. Do not switch language or restart the conversation.`
}
