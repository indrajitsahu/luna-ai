// Parses the text brain's chat reply: leading [mood:x] tag and an optional trailing [doc:title] request.

export const CHAT_MOODS = ['happy', 'excited', 'curious', 'love', 'proud', 'shy', 'sad', 'confused', 'annoyed', 'sleepy', 'surprised', 'thinking']

export function parseChatReply(raw: string): { text: string; mood?: string; doc?: string } {
  let text = raw.trim()
  let mood: string | undefined
  let doc: string | undefined
  const m = text.match(/^\s*\[mood:\s*([a-z]+)\s*\]\s*/i)
  if (m) {
    mood = CHAT_MOODS.includes(m[1].toLowerCase()) ? m[1].toLowerCase() : undefined
    text = text.slice(m[0].length)
  }
  const d = text.match(/\n?\s*\[doc:\s*([^\]\n]{1,100})\]\s*$/i)
  if (d) {
    doc = d[1].trim()
    text = text.slice(0, d.index).trim()
  }
  return { text, mood, doc }
}
