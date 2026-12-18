import { describe, expect, it } from 'vitest'
import { GifScheduler, rotationPool, ROTATE_MAX_MS, MIN_HOLD_MS } from '../src/pet/gifScheduler'
import { gifMood, type GifInfo } from '../src/shared/gifs'

const names = [
  '39-peach-&-goma-emojis-fallen alseep.gif',
  'peach-cat-fall-asleep-laptop.gif',
  'peach-cat-goma-creep-bed-sleep.gif',
  'peach-cat-drool-yum-food-dreaming.gif',
  '14-peach-&-goma-emojis-whatever look.gif',
  '28-peach-&-goma-emojis-happy.gif',
  '05-peach-&-goma-emojis-happy victory sign.gif',
  '20-peach-&-goma-emojis-happy with excitement.gif',
  '13-peach-&-goma-emojis angry.gif',
  '18-peach-&-goma-emojis-nose itching.gif'
]
const list: GifInfo[] = names.map((name) => ({ name, mood: gifMood(name), url: `luna-gif://f/${name}` }))

describe('GIF rotation graph', () => {
  it('sleep rotates across sleeping, tired and bored GIFs', () => {
    const pool = rotationPool(list, 'sleep').map((g) => g.name)
    expect(pool).toEqual(expect.arrayContaining([names[0], names[1], names[2], names[3], names[4]]))
    expect(pool).not.toContain(names[5])
  })

  it('cycles every GIF of a state before repeating, never back to back', () => {
    let seed = 7
    const s = new GifScheduler(() => ((seed = (seed * 16807) % 2147483647) / 2147483647))
    const pool = rotationPool(list, 'sleep')
    const seen: string[] = []
    let t = 0
    seen.push(s.update(list, 'sleep', t)!.url)
    for (let i = 0; i < pool.length * 3; i++) {
      expect(s.update(list, 'sleep', t + 1000)).toBeUndefined() // holds between rotations
      t += ROTATE_MAX_MS + 1
      const g = s.update(list, 'sleep', t)!
      expect(g.url).not.toBe(seen[seen.length - 1])
      seen.push(g.url)
    }
    expect(new Set(seen.slice(0, pool.length))).toEqual(new Set(pool.map((g) => g.url)))
  })

  it('wakes immediately when unmuted, holds brief flickers otherwise', () => {
    const s = new GifScheduler()
    s.update(list, 'sleep', 0)
    expect(s.update(list, 'happy', 100)?.mood).toBe('happy') // leaving sleep never waits
    expect(s.update(list, 'angry', 200)).toBeUndefined() // flicker held
    expect(s.update(list, 'angry', 200 + MIN_HOLD_MS)?.mood).toBe('angry')
    expect(s.update(list, null, 300 + MIN_HOLD_MS, true)).toBeNull() // voice / eyes mode: hide now
    expect(s.update(list, null, 400 + MIN_HOLD_MS)).toBeUndefined()
  })
})

describe('GIF loop count', () => {
  it('rewrites a play-once GIF to loop forever', async () => {
    const { loopForever } = await import('../src/main/gifs')
    const fs = await import('node:fs')
    const src = fs.readFileSync('assets/gifs/14-peach-&-goma-emojis-whatever look.gif')
    const i = src.indexOf('NETSCAPE2.0')
    expect(src.readUInt16LE(i + 13)).toBe(1)
    const out = Buffer.from(loopForever(src))
    expect(out.readUInt16LE(i + 13)).toBe(0)
    expect(out.length).toBe(src.length)
  })
  it('inserts the loop block when a GIF has none', async () => {
    const { loopForever } = await import('../src/main/gifs')
    // minimal GIF89a header, no global colour table, then the trailer
    const gif = Buffer.from([...Buffer.from('GIF89a'), 1, 0, 1, 0, 0, 0, 0, 0x3b])
    const out = Buffer.from(loopForever(gif))
    const i = out.indexOf('NETSCAPE2.0')
    expect(i).toBe(16)
    expect(out.readUInt16LE(i + 13)).toBe(0)
    expect(out[out.length - 1]).toBe(0x3b)
  })
})
