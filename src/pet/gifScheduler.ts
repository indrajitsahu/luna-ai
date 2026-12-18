// State-aware GIF rotation: which GIFs belong to each pet state (rotation graph), and when to switch.
// Every GIF of a state is shown once (shuffle bag) before any repeats, never the same one back to back.
import type { GifInfo, GifMood } from '../shared/gifs'

/** Extra GIFs that also fit a state, by filename keyword (on top of the state's own bucket). */
const GRAPH: Record<GifMood, { moods: GifMood[]; also?: RegExp }> = {
  sleep: { moods: ['sleep'], also: /bed|dream|drool|whatever|bored|tired|yawn|lotus/i },
  idle: { moods: ['idle'], also: /wave|look|peekaboo|thinking|thiinking/i },
  play: { moods: ['play'], also: /dance|jump|spin|cape/i },
  happy: { moods: ['happy'], also: /dance|cute|excite/i },
  love: { moods: ['love'] },
  sad: { moods: ['sad'] },
  angry: { moods: ['angry'] },
  sick: { moods: ['sick'], also: /shocked|confused|spin/i },
  calm: { moods: ['calm'], also: /look|reliefed|lotus/i },
  eat: { moods: ['eat'] }
}

export const ROTATE_MIN_MS = 12_000
export const ROTATE_MAX_MS = 20_000
/** a mood change is held off this long after a switch, so quick flickers don't thrash GIFs */
export const MIN_HOLD_MS = 1_500

export function rotationPool(list: GifInfo[], state: GifMood): GifInfo[] {
  const g = GRAPH[state]
  const pool = list.filter((x) => g.moods.includes(x.mood) || (g.also?.test(x.name) ?? false))
  if (pool.length) return pool
  const idle = list.filter((x) => x.mood === 'idle')
  return idle.length ? idle : list
}

export interface Shown {
  gif: GifInfo
  state: GifMood
  at: number
  until: number
}

/** undefined = keep what is on screen, null = hide GIFs (eyes), GifInfo = show this one now */
export type GifDecision = GifInfo | null | undefined

export class GifScheduler {
  cur: Shown | null = null
  private bags = new Map<GifMood, string[]>()

  constructor(private rand: () => number = Math.random) {}

  /**
   * @param want the state's bucket, or null for EMO eyes
   * @param urgent switch right away (voice started, unmuted, visual mode changed)
   */
  update(list: GifInfo[], want: GifMood | null, now: number, urgent = false): GifDecision {
    const cur = this.cur
    if (!want) {
      if (!cur) return undefined
      if (!urgent && now - cur.at < MIN_HOLD_MS) return undefined
      this.cur = null
      return null
    }
    if (cur && cur.state === want && now < cur.until) return undefined
    // leaving sleep (unmuted / woken) never waits
    const wake = cur?.state === 'sleep' && want !== 'sleep'
    if (cur && cur.state !== want && !urgent && !wake && now - cur.at < MIN_HOLD_MS) return undefined
    const gif = this.draw(list, want, cur?.gif.url)
    if (!gif) return undefined
    this.cur = { gif, state: want, at: now, until: now + ROTATE_MIN_MS + this.rand() * (ROTATE_MAX_MS - ROTATE_MIN_MS) }
    return gif
  }

  reset(): void {
    this.cur = null
  }

  private draw(list: GifInfo[], state: GifMood, avoid?: string): GifInfo | null {
    const pool = rotationPool(list, state)
    if (!pool.length) return null
    const urls = new Set(pool.map((g) => g.url))
    let bag = (this.bags.get(state) ?? []).filter((u) => urls.has(u))
    if (!bag.length) {
      bag = [...urls]
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(this.rand() * (i + 1))
        ;[bag[i], bag[j]] = [bag[j], bag[i]]
      }
    }
    // never the same GIF twice in a row (also across a bag refill)
    let i = bag.length - 1
    if (bag.length > 1 && bag[i] === avoid) i--
    const url = bag[i]
    bag.splice(i, 1)
    this.bags.set(state, bag)
    return pool.find((g) => g.url === url) ?? null
  }
}
