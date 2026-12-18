import { describe, expect, it } from 'vitest'
import { Cooldown, SpeechGate, UtteranceCutter, isQuotaClose } from '../src/shared/voiceQuota'
import { azureTts, groqTranscribe } from '../src/ai/tts'
import { neuralVoice } from '../src/shared/voices'

describe('quota close detection', () => {
  it('treats 1011, 1013, 429 and quota reasons as quota', () => {
    expect(isQuotaClose(1011, '')).toBe(true)
    expect(isQuotaClose(1013, '')).toBe(true)
    expect(isQuotaClose(1008, 'You exceeded your current quota')).toBe(true)
    expect(isQuotaClose(0, 'RESOURCE_EXHAUSTED')).toBe(true)
    expect(isQuotaClose(1000, '')).toBe(false)
    expect(isQuotaClose(1006, '')).toBe(false)
    expect(isQuotaClose(1008, 'models/x is not found')).toBe(false)
  })
})

describe('cooldown', () => {
  it('backs off 60s, 2, 4, 8 min, capped at 10 min, and clears', () => {
    const c = new Cooldown()
    const t = 1_000_000
    expect(c.hit(t) - t).toBe(60_000)
    expect(c.hit(t) - t).toBe(120_000)
    expect(c.hit(t) - t).toBe(240_000)
    expect(c.hit(t) - t).toBe(480_000)
    expect(c.hit(t) - t).toBe(600_000)
    expect(c.active(t + 599_000)).toBe(true)
    expect(c.left(t + 599_000)).toBe(1)
    c.clear()
    expect(c.active(t)).toBe(false)
    expect(c.hit(t) - t).toBe(60_000)
  })
})

describe('speech gate', () => {
  it('streams nothing in silence, pre-roll + speech + tail, then one stream end', () => {
    const g = new SpeechGate<number>(0.012, 3, 2)
    const sent: number[] = []
    let ends = 0
    const levels = [0, 0, 0, 0, 0.1, 0.2, 0, 0, 0, 0, 0, 0, 0]
    levels.forEach((rms, i) => {
      const r = g.push(i, rms)
      sent.push(...r.send)
      if (r.end) ends++
    })
    // chunks 2,3 are pre-roll, 4,5 speech, 6,7,8 the tail; 0,1 and 9.. never sent
    expect(sent).toEqual([2, 3, 4, 5, 6, 7, 8])
    expect(ends).toBe(1)
    expect(g.open).toBe(false)
  })
})

describe('utterance cutter', () => {
  const chunk = (v: number): Int16Array => new Int16Array(1600).fill(v)
  it('returns one utterance after ~0.8 s of quiet, with pre-roll', () => {
    const c = new UtteranceCutter()
    const out: Int16Array[] = []
    const feed = (rms: number, v: number): void => {
      const u = c.push(chunk(v), rms)
      if (u) out.push(u)
    }
    feed(0, 1)
    for (let i = 0; i < 5; i++) feed(0.1, 2)
    for (let i = 0; i < 8; i++) feed(0, 3)
    expect(out).toHaveLength(1)
    expect(out[0].length).toBe(1600 * 14)
    expect(out[0][0]).toBe(1)
  })
  it('drops sounds shorter than 0.4 s', () => {
    const c = new UtteranceCutter()
    let got = 0
    for (let i = 0; i < 3; i++) if (c.push(chunk(1), 0.1)) got++
    for (let i = 0; i < 10; i++) if (c.push(chunk(0), 0)) got++
    expect(got).toBe(0)
  })
  it('ignores steady background noise above the fixed threshold', () => {
    const c = new UtteranceCutter()
    let got = 0
    // a noisy room settles the floor; the same hum then never opens an utterance
    for (let i = 0; i < 200; i++) if (c.push(chunk(0), 0.012)) got++
    for (let i = 0; i < 40; i++) if (c.push(chunk(0), 0.02 + (i % 3) * 0.004)) got++
    expect(got).toBe(0)
    expect(c.floor).toBeGreaterThan(0.009)
  })
})

describe('neural voices', () => {
  it('follows language and gender', () => {
    expect(neuralVoice('Odia', 'female').name).toBe('or-IN-SubhasiniNeural')
    expect(neuralVoice('Hindi', 'male').name).toBe('hi-IN-MadhurNeural')
    expect(neuralVoice('Hinglish', 'female').name).toBe('en-IN-NeerjaNeural')
  })
  it('calls Azure Speech with SSML and raw 24 kHz PCM output', async () => {
    let req: { url: string; init: RequestInit } | null = null
    const f = (async (url: string, init: RequestInit) => {
      req = { url, init }
      return new Response(new Uint8Array([1, 2, 3, 4]))
    }) as unknown as typeof fetch
    const pcm = await azureTts('k', 'centralindia', 'Tom & Jerry <3', neuralVoice('English', 'female'), 1.06, 3, f)
    expect(pcm).toBe(Buffer.from([1, 2, 3, 4]).toString('base64'))
    expect(req!.url).toBe('https://centralindia.tts.speech.microsoft.com/cognitiveservices/v1')
    const h = req!.init.headers as Record<string, string>
    expect(h['X-Microsoft-OutputFormat']).toBe('raw-24khz-16bit-mono-pcm')
    expect(h['Ocp-Apim-Subscription-Key']).toBe('k')
    expect(String(req!.init.body)).toContain('<voice name="en-IN-NeerjaNeural"><prosody rate="+6%" pitch="+3%">Tom &amp; Jerry &lt;3</prosody>')
  })
})

describe('Groq Whisper upload', () => {
  it('wraps PCM in a 16 kHz mono WAV', async () => {
    let file: Blob | null = null
    const f = (async (_u: string, init: RequestInit) => {
      const form = init.body as FormData
      file = form.get('file') as Blob
      expect(form.get('model')).toBe('whisper-large-v3-turbo')
      return new Response(JSON.stringify({ text: ' namaste ' }))
    }) as unknown as typeof fetch
    expect(await groqTranscribe('k', Buffer.alloc(3200), f)).toBe('namaste')
    const wav = Buffer.from(await file!.arrayBuffer())
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF')
    expect(wav.readUInt32LE(24)).toBe(16000)
    expect(wav.readUInt32LE(40)).toBe(3200)
    expect(wav.length).toBe(3244)
  })
})

describe('Groq Whisper rate limits', () => {
  it('uses the asked model and reports 429 with Retry-After', async () => {
    let model = ''
    const f = (async (_u: string, init: RequestInit) => {
      model = String((init.body as FormData).get('model'))
      return new Response('{"error":{"message":"Rate limit reached"}}', { status: 429, headers: { 'retry-after': '7' } })
    }) as unknown as typeof fetch
    const err = await groqTranscribe('k', Buffer.alloc(3200), f, 'whisper-large-v3').catch((e) => e)
    expect(model).toBe('whisper-large-v3')
    expect(err.status).toBe(429)
    expect(err.retryAfter).toBe(7)
  })
})
