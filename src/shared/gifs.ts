// Peach & Goma GIF buckets: filenames are sorted into moods by keyword, and the pet's
// state picks a bucket. Pure module (used by main, renderer and tests).

export type GifMood = 'happy' | 'sad' | 'love' | 'sleep' | 'angry' | 'eat' | 'calm' | 'play' | 'sick' | 'idle'
export type PetVisual = 'hybrid' | 'eyes' | 'gifs'

export interface GifInfo {
  name: string
  mood: GifMood
  url: string
}

// first match wins, so the order resolves names like "heart broke" (sad, not love)
// or "fall asleep laptop" (sleep, not play)
const RULES: [GifMood, RegExp][] = [
  ['sad', /\b(cry|crying|broke|sad|unhappy|worried)\b/],
  ['love', /\b(love|loved|kiss|kissing|heart|shy|cute)\b/],
  ['sleep', /\b(sleep|asleep|alseep|bed|nap|tired|yawn)\b/],
  ['angry', /\b(angry|tantrum|tantrums|temper|annoyed|slam|tell off|mad)\b/],
  ['eat', /\b(eat|eating|popcorn|drink|drinking|boba|food|drool|yum|watermelon|refreshments|snack)\b/],
  ['calm', /\b(calm|lotus|reliefed|relieved|zen|thinking|thiinking|meditate)\b/],
  ['play', /\b(play|peekaboo|teasing|climb|ballet|dance|sunglass|style|cape|phone)\b/],
  ['sick', /\b(sick|dizzy|vomit|ill|spin|smashing|confused)\b/],
  ['happy', /\b(happy|victory|excitement|laugh|laughing|lol|thums|thumbs|ok|achived|achieved|wave|jumping)\b/]
]

export function gifMood(fileName: string): GifMood {
  const n = fileName
    .toLowerCase()
    .replace(/\.[a-z0-9]+$/, '')
    .replace(/[^a-z]+/g, ' ')
  for (const [mood, re] of RULES) if (re.test(n)) return mood
  return 'idle'
}

/** What the pet is doing right now, as far as visuals care. */
export interface PetSnapshot {
  state: string
  mood: string
  gesture: string | null
  anger: number
  petting: boolean
  voice: boolean
}

const MOOD_BUCKET: Record<string, GifMood> = {
  love: 'love',
  shy: 'love',
  sheepish: 'love',
  happy: 'happy',
  joy: 'happy',
  giggle: 'happy',
  excited: 'happy',
  proud: 'happy',
  starstruck: 'happy',
  sad: 'sad',
  worried: 'sad',
  scared: 'sad',
  annoyed: 'angry',
  angry: 'angry',
  fuming: 'angry',
  pout: 'angry',
  drowsy: 'sleep',
  sleepy: 'sleep',
  asleep: 'sleep',
  yawn: 'sleep',
  dizzy: 'sick',
  knockedOut: 'sick',
  confused: 'sick',
  hum: 'calm',
  dreamy: 'calm',
  relieved: 'calm',
  thinking: 'calm'
}

/**
 * The GIF bucket the pet should show, or null for EMO eyes.
 * Voice (listening / talking) always wins with eyes in hybrid mode.
 */
export function gifBucket(s: PetSnapshot, mode: PetVisual): GifMood | null {
  if (mode === 'eyes') return null
  if (s.voice) return mode === 'gifs' ? 'idle' : null
  let b: GifMood | null = null
  if (s.state === 'sleep') b = 'sleep'
  else if (s.state === 'dizzy') b = 'sick'
  else if (s.anger >= 0.5) b = 'angry'
  else if (s.petting) b = 'love'
  else if (s.gesture?.startsWith('emotion:')) b = MOOD_BUCKET[s.gesture.slice(8)] ?? null
  return b ?? (mode === 'gifs' ? (MOOD_BUCKET[s.mood] ?? 'idle') : null)
}

export function pickGif(list: GifInfo[], mood: GifMood, avoid?: string): GifInfo | null {
  let pool = list.filter((g) => g.mood === mood)
  if (!pool.length) pool = list.filter((g) => g.mood === 'idle')
  if (!pool.length) pool = list
  if (pool.length > 1 && avoid) pool = pool.filter((g) => g.url !== avoid)
  return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null
}
