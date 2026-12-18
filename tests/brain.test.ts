import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { brainChat, brainTest, shouldFallback, type BrainConfig } from '../src/ai/textBrain'
import { RouterError } from '../src/ai/routerClient'
import { GeminiError, geminiChat } from '../src/ai/gemini'
import { parseChatReply } from '../src/ai/chatReply'
import { liveCloseText, liveModelChain, liveRetryable, PROVIDERS } from '../src/shared/providers'
import { inside, listDocs, slugTitle } from '../src/main/docFiles'
import type { SecretName } from '../src/shared/types'

type Call = { url: string; body: Record<string, unknown>; headers: Record<string, string> }

function fakeFetch(handler: (c: Call) => { status: number; body: unknown } | Error) {
  const calls: Call[] = []
  const f = (async (url: string, init: RequestInit) => {
    const c: Call = { url: String(url), body: JSON.parse(String(init.body)), headers: init.headers as Record<string, string> }
    calls.push(c)
    const r = handler(c)
    if (r instanceof Error) throw r
    return new Response(JSON.stringify(r.body), { status: r.status })
  }) as unknown as typeof fetch
  return { f, calls }
}

const openaiOk = (text: string) => ({ status: 200, body: { choices: [{ message: { content: text } }] } })
const geminiOk = (text: string) => ({ status: 200, body: { candidates: [{ content: { parts: [{ text }] } }] } })

function cfg(over: Partial<BrainConfig> = {}, keys: Partial<Record<SecretName, string>> = { router: 'rk', gemini: 'gk' }): BrainConfig {
  return { provider: 'freellmapi', baseUrl: PROVIDERS.freellmapi.baseUrl, model: 'auto', visionModel: '', key: (n) => keys[n] ?? '', ...over }
}

describe('text brain', () => {
  it('uses the primary OpenAI-compatible provider', async () => {
    const { f, calls } = fakeFetch(() => openaiOk('hi'))
    const r = await brainChat(cfg(), [{ role: 'user', content: 'yo' }], {}, f)
    expect(r).toMatchObject({ text: 'hi', provider: 'freellmapi', model: 'auto', fallback: false })
    expect(calls[0].url).toBe('http://127.0.0.1:31415/v1/chat/completions')
    expect(calls[0].headers.Authorization).toBe('Bearer rk')
  })

  it.each([429, 502, 503, 504])('silently falls back to Gemini on HTTP %i', async (status) => {
    const { f, calls } = fakeFetch((c) => (c.url.includes('generativelanguage') ? geminiOk('from gemini') : { status, body: { error: 'busy' } }))
    const r = await brainChat(cfg(), [{ role: 'user', content: 'yo' }], {}, f)
    expect(r).toMatchObject({ text: 'from gemini', provider: 'google', model: 'gemini-3.5-flash-lite', fallback: true })
    expect(r.primaryError).toContain(String(status))
    expect(calls[1].headers['x-goog-api-key']).toBe('gk')
  })

  it('falls back when the router is offline and walks the Gemini chain', async () => {
    const { f, calls } = fakeFetch((c) => {
      if (!c.url.includes('generativelanguage')) return new TypeError('fetch failed')
      return c.url.includes('flash-lite') ? { status: 503, body: { error: { message: 'overloaded' } } } : geminiOk('second')
    })
    const r = await brainChat(cfg(), [{ role: 'user', content: 'yo' }], {}, f)
    expect(r.model).toBe('gemini-3.8-flash')
    expect(r.primaryError).toMatch(/cannot reach/)
    expect(calls).toHaveLength(3)
  })

  it('falls back when the provider key is missing', async () => {
    const { f } = fakeFetch(() => geminiOk('ok'))
    const r = await brainChat(cfg({ provider: 'groq', baseUrl: PROVIDERS.groq.baseUrl }), [{ role: 'user', content: 'x' }], {}, f)
    expect(r.fallback).toBe(true)
    expect(r.primaryError).toMatch(/Groq.*key not set/)
  })

  it('does not fall back on a 400 or without a Gemini key, and never in Test connection', async () => {
    const bad = fakeFetch(() => ({ status: 400, body: { error: { message: 'bad model' } } }))
    await expect(brainChat(cfg(), [{ role: 'user', content: 'x' }], {}, bad.f)).rejects.toThrow('HTTP 400: bad model')
    const down = fakeFetch(() => ({ status: 503, body: {} }))
    await expect(brainChat(cfg({}, { router: 'rk' }), [{ role: 'user', content: 'x' }], {}, down.f)).rejects.toThrow('503')
    const t = await brainTest(cfg(), down.f)
    expect(t.ok).toBe(false)
    expect(down.calls.filter((c) => c.url.includes('generativelanguage'))).toHaveLength(0)
  })

  it('Test connection reports latency and model', async () => {
    const { f } = fakeFetch(() => openaiOk('pong'))
    const t = await brainTest(cfg({ model: 'gpt-x' }), f)
    expect(t).toMatchObject({ ok: true, model: 'gpt-x', reply: 'pong' })
    expect(typeof t.ms).toBe('number')
  })

  it('Google provider calls Gemini directly and maps roles, system and images', async () => {
    const { f, calls } = fakeFetch(() => geminiOk('seen'))
    await brainChat(
      cfg({ provider: 'google', model: 'gemini-3.8-flash', visionModel: 'gemini-4-hydrogen' }),
      [
        { role: 'system', content: 'be brief' },
        { role: 'assistant', content: 'earlier' },
        { role: 'user', content: [{ type: 'text', text: 'what is this' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } }] }
      ],
      { vision: true },
      f
    )
    expect(calls[0].url).toContain('/models/gemini-4-hydrogen:generateContent')
    const b = calls[0].body as { systemInstruction: unknown; contents: { role: string; parts: unknown[] }[] }
    expect(b.systemInstruction).toEqual({ parts: [{ text: 'be brief' }] })
    expect(b.contents[0].role).toBe('user') // conversation must start with the user
    expect(b.contents[1].role).toBe('model')
    expect(b.contents[2].parts[1]).toEqual({ inline_data: { mime_type: 'image/jpeg', data: 'AAAA' } })
  })

  it('classifies retryable errors', () => {
    expect(shouldFallback(new RouterError('x', 429))).toBe(true)
    expect(shouldFallback(new RouterError('timeout'))).toBe(true)
    expect(shouldFallback(new RouterError('x', 400))).toBe(false)
    expect(shouldFallback(new GeminiError('x', 500))).toBe(true)
  })

  it('gemini reports a readable timeout', async () => {
    const f = (async () => {
      throw Object.assign(new Error('t'), { name: 'TimeoutError' })
    }) as unknown as typeof fetch
    await expect(geminiChat('k', 'm', [{ role: 'user', content: 'x' }], { timeoutMs: 10_000 }, f)).rejects.toThrow('within 10s')
  })
})

describe('live helpers', () => {
  it('builds a deduplicated model chain', () => {
    expect(liveModelChain('models/gemini-4-live')).toEqual(['gemini-4-live', 'gemini-live-1', 'gemini-3.8-live'])
  })
  it('retries quota and unknown models but not auth errors', () => {
    expect(liveRetryable(1011, 'You exceeded your current quota')).toBe(true)
    expect(liveRetryable(1008, 'models/x is not found for API version v1beta')).toBe(true)
    expect(liveRetryable(1008, 'Permission denied on the service.')).toBe(false)
    expect(liveRetryable(1007, 'Invalid JSON payload')).toBe(false)
  })
  it('explains close codes', () => {
    expect(liveCloseText(1011, 'You exceeded your current quota, please check')).toMatch(/Quota exceeded.*1011/)
    expect(liveCloseText(1006, '')).toMatch(/1006/)
    expect(liveCloseText(1007, 'Invalid value')).toBe('Invalid value (code 1007)')
  })
})

describe('chat reply parsing', () => {
  it('strips the mood tag and doc request', () => {
    expect(parseChatReply('[mood:happy] Sure thing!\n[doc:Rust ownership guide]')).toEqual({ text: 'Sure thing!', mood: 'happy', doc: 'Rust ownership guide' })
    expect(parseChatReply('[mood:banana] hi')).toEqual({ text: 'hi', mood: undefined, doc: undefined })
    expect(parseChatReply('plain')).toEqual({ text: 'plain', mood: undefined, doc: undefined })
  })
})

describe('docs helpers', () => {
  it('lists text docs newest first and keeps paths inside the workspace', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'luna-docs-'))
    fs.mkdirSync(path.join(dir, 'interviews'))
    fs.writeFileSync(path.join(dir, 'a.md'), '# a')
    fs.writeFileSync(path.join(dir, 'interviews', 'b.txt'), 'b')
    fs.writeFileSync(path.join(dir, 'clip.webm'), 'x')
    fs.utimesSync(path.join(dir, 'a.md'), new Date(1000), new Date(1000))
    const files = listDocs(dir)
    expect(files.map((f) => f.name)).toEqual(['interviews/b.txt', 'a.md'])
    expect(inside(dir, 'a.md')).toBe(path.join(dir, 'a.md'))
    expect(inside(dir, '../escape.md')).toBeNull()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  it('slugs titles', () => {
    expect(slugTitle('  Rust: Ownership & Borrowing!  ')).toBe('rust-ownership-borrowing')
    expect(slugTitle('???')).toBe('untitled')
  })
})

describe('gif buckets', async () => {
  const { gifMood, gifBucket, pickGif } = await import('../src/shared/gifs')
  const base = { state: 'idle', mood: 'calm', gesture: null, anger: 0, petting: false, voice: false }
  it('sorts filenames by keyword', () => {
    expect(gifMood('09-peach-&-goma-emojis-heart broke.gif')).toBe('sad')
    expect(gifMood('peach-goma-kissing-bed-love.gif')).toBe('love')
    expect(gifMood('peach-cat-fall-asleep-laptop.gif')).toBe('sleep')
    expect(gifMood('peach-goma-cat-eating-popcorn.gif')).toBe('eat')
    expect(gifMood('peach-cat-blooming-lotus-flower.gif')).toBe('calm')
    expect(gifMood('goma-spin-round-peach-cat.gif')).toBe('sick')
    expect(gifMood('31-peach-&-goma-emojis-happy jumping.gif')).toBe('happy')
    expect(gifMood('14-peach-&-goma-emojis-whatever look.gif')).toBe('idle')
  })
  it('voice always wins with eyes in hybrid mode', () => {
    expect(gifBucket({ ...base, state: 'sleep', voice: true }, 'hybrid')).toBeNull()
    expect(gifBucket({ ...base, voice: true }, 'gifs')).toBe('idle')
    expect(gifBucket({ ...base, state: 'sleep' }, 'eyes')).toBeNull()
  })
  it('maps states and emotions', () => {
    expect(gifBucket({ ...base, state: 'sleep' }, 'hybrid')).toBe('sleep')
    expect(gifBucket({ ...base, state: 'dizzy' }, 'hybrid')).toBe('sick')
    expect(gifBucket({ ...base, petting: true }, 'hybrid')).toBe('love')
    expect(gifBucket({ ...base, anger: 0.6 }, 'hybrid')).toBe('angry')
    expect(gifBucket({ ...base, gesture: 'emotion:excited' }, 'hybrid')).toBe('happy')
    expect(gifBucket({ ...base, gesture: 'starEyes' }, 'hybrid')).toBeNull()
    expect(gifBucket(base, 'gifs')).toBe('idle')
  })
  it('picks from the bucket, falling back to idle', () => {
    const list = [
      { name: 'a', mood: 'idle' as const, url: 'u1' },
      { name: 'b', mood: 'happy' as const, url: 'u2' }
    ]
    expect(pickGif(list, 'happy')?.url).toBe('u2')
    expect(pickGif(list, 'eat')?.url).toBe('u1')
    expect(pickGif([], 'eat')).toBeNull()
  })
})
