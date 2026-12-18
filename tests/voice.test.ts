import { describe, expect, it } from 'vitest'
import { settingPatch } from '../src/shared/settingCommands'
import { voiceForGender, findVoice } from '../src/shared/voices'
import { geminiTts, elevenTts } from '../src/ai/tts'
import { MemoryStore } from '../src/memory/store'
import type { LunaSettings } from '../src/shared/types'

const s = { voice: 'Leda' } as LunaSettings

describe('update_app_setting', () => {
  it('maps spoken requests to patches', () => {
    expect(settingPatch('voice', 'leda', s)).toEqual({ patch: { voice: 'Leda' } })
    expect(settingPatch('voice_gender', 'male', s)).toEqual({ patch: { voice: 'Puck' } })
    expect(settingPatch('voice_gender', 'female', s)).toEqual({ patch: { voice: 'Leda' } })
    expect(settingPatch('wake_word', 'on', s)).toEqual({ patch: { wakeWord: true } })
    expect(settingPatch('visual_mode', 'EMO eyes only', s)).toEqual({ patch: { petVisual: 'eyes' } })
    expect(settingPatch('visual_mode', 'gifs', s)).toEqual({ patch: { petVisual: 'gifs' } })
    expect(settingPatch('humor', 'high', s)).toEqual({ patch: { humor: 90 } })
    expect(settingPatch('size', 'large', s)).toEqual({ patch: { size: 320 } })
    expect(settingPatch('thinking_hum', 'off', s)).toEqual({ patch: { thinkingHum: false } })
  })
  it('rejects bad values with a readable error', () => {
    expect(settingPatch('voice', 'Darth', s)).toHaveProperty('error')
    expect(settingPatch('humor', 'banana', s)).toHaveProperty('error')
    expect(settingPatch('nope', 'x', s)).toHaveProperty('error')
  })
  it('knows voice genders', () => {
    expect(findVoice('aoede')?.gender).toBe('female')
    expect(voiceForGender('male', 'Charon')).toBe('Charon')
  })
})

describe('read-aloud TTS', () => {
  it('Gemini TTS sends the voice and falls through unknown models', async () => {
    const urls: string[] = []
    const f = (async (url: string, init: RequestInit) => {
      urls.push(url)
      if (url.includes('model-a')) return new Response(JSON.stringify({ error: { message: 'not found' } }), { status: 404 })
      const body = JSON.parse(String(init.body))
      expect(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe('Aoede')
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { data: 'UENN' } }] } }] }))
    }) as unknown as typeof fetch
    const r = await geminiTts('k', 'hello', 'Aoede', ['model-a', 'model-b'], f)
    expect(r).toEqual({ pcm: 'UENN', model: 'model-b' })
    expect(urls).toHaveLength(2)
  })
  it('Gemini TTS stops on auth errors', async () => {
    const f = (async () => new Response(JSON.stringify({ error: { message: 'API key not valid' } }), { status: 400 })) as unknown as typeof fetch
    await expect(geminiTts('k', 'hi', 'Leda', ['a', 'b'], f)).rejects.toThrow('API key not valid')
  })
  it('ElevenLabs requests 24 kHz PCM', async () => {
    let url = ''
    const f = (async (u: string) => {
      url = u
      return new Response(new Uint8Array([1, 2, 3, 4]))
    }) as unknown as typeof fetch
    expect(await elevenTts('k', 'voice1', 'hi', f)).toBe(Buffer.from([1, 2, 3, 4]).toString('base64'))
    expect(url).toContain('/voice1?output_format=pcm_24000')
    await expect(elevenTts('k', '', 'hi', f)).rejects.toThrow('voice ID')
  })
})

describe('fast memory', () => {
  it('recalls by keyword via FTS5 and stays under 5 ms', () => {
    const m = new MemoryStore(':memory:')
    for (let i = 0; i < 400; i++) m.addMemory('other', `filler fact number ${i} about nothing much`)
    m.addMemory('projects', 'Indrajit is building Luna, a desktop pet in Electron')
    m.addMemory('preferences', 'Loves filter coffee in the morning')
    const t = performance.now()
    const found = m.recall('how is the electron desktop project going?')
    const ms = performance.now() - t
    expect(found[0].content).toContain('Luna')
    expect(ms).toBeLessThan(5)
    expect(m.recall('coffee')[0].content).toContain('coffee')
    m.close()
  })
  it('keeps the FTS index in sync and caches the prompt until a write', () => {
    const m = new MemoryStore(':memory:')
    const a = m.addMemory('habits', 'Runs every Sunday morning')
    const p1 = m.memoryPrompt()
    expect(m.memoryPrompt()).toBe(p1)
    m.updateMemory(a.id, 'Swims every Sunday morning')
    expect(m.recall('runs')).toHaveLength(0)
    expect(m.recall('swims')).toHaveLength(1)
    expect(m.memoryPrompt()).toContain('Swims')
    m.deleteMemory(a.id)
    expect(m.recall('swims')).toHaveLength(0)
    expect(m.memoryPrompt()).not.toContain('Swims')
    m.close()
  })
})
