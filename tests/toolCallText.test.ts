import { describe, expect, it } from 'vitest'
import { extractToolCalls, toolConfirmation } from '../src/ai/toolCallText'
import { chunkText, groqTts, wavToPcm24k } from '../src/ai/tts'
import { pickNeuralVoice } from '../src/shared/voices'

const known = (n: string): boolean => ['update_app_setting', 'get_weather', 'set_pet_mood'].includes(n)

describe('extractToolCalls', () => {
  it('pulls a bare tool JSON reply', () => {
    const r = extractToolCalls('{"tool": "update_app_setting", "parameters": {"setting": "mute", "value": "on"}}', known)
    expect(r.text).toBe('')
    expect(r.calls).toEqual([{ name: 'update_app_setting', args: { setting: 'mute', value: 'on' } }])
  })

  it('keeps surrounding text and drops a json fence', () => {
    const r = extractToolCalls('Sure thing!\n```json\n{"name":"get_weather","arguments":"{\\"city\\":\\"Pune\\"}"}\n```', known)
    expect(r.text).toBe('Sure thing!')
    expect(r.calls).toEqual([{ name: 'get_weather', args: { city: 'Pune' } }])
  })

  it('handles OpenAI function shape and tool_calls arrays', () => {
    const r = extractToolCalls('{"tool_calls":[{"function":{"name":"set_pet_mood","arguments":{"mood":"happy"}}},{"function":{"name":"get_weather","arguments":{}}}]}', known)
    expect(r.calls.map((c) => c.name)).toEqual(['set_pet_mood', 'get_weather'])
    expect(r.text).toBe('')
  })

  it('handles harmony leaks that carry only arguments', () => {
    const r = extractToolCalls('<|channel|>commentary to=functions.update_app_setting <|message|>{"setting":"mute","value":"off"}', known)
    expect(r.calls).toEqual([{ name: 'update_app_setting', args: { setting: 'mute', value: 'off' } }])
    expect(r.text).toBe('')
  })

  it('leaves JSON for unknown tools and plain JSON examples alone', () => {
    const t = 'Here is an example: {"tool": "hammer", "parameters": {}} and {"a": 1}'
    expect(extractToolCalls(t, known)).toEqual({ text: t, calls: [] })
  })

  it('confirms mute in a human line', () => {
    expect(toolConfirmation({ name: 'update_app_setting', args: { setting: 'mute', value: 'on' } }, { ok: true })).toBe('Muted myself!')
    expect(toolConfirmation({ name: 'x', args: {} }, { ok: false, status: 'pending_confirmation', summary: 'delete a.txt' })).toMatch(/OK first/)
  })
})

describe('Groq TTS', () => {
  it('chunks under 200 characters on sentence boundaries', () => {
    const long = 'This is a sentence that goes on for a while. '.repeat(12) + 'x'.repeat(450)
    const parts = chunkText(long, 190)
    expect(parts.every((p) => p.length <= 190 && p.length > 0)).toBe(true)
    expect(parts.join(' ').replace(/\s+/g, '')).toBe(long.replace(/\s+/g, ''))
    expect(parts[0].endsWith('.')).toBe(true)
  })

  it('decodes WAV and resamples to 24 kHz', () => {
    const n = 480
    const wav = Buffer.alloc(44 + n * 2)
    wav.write('RIFF', 0)
    wav.write('WAVEfmt ', 8)
    wav.writeUInt32LE(16, 16)
    wav.writeUInt16LE(1, 20)
    wav.writeUInt16LE(1, 22)
    wav.writeUInt32LE(48000, 24)
    wav.write('data', 36)
    wav.writeUInt32LE(n * 2, 40)
    for (let i = 0; i < n; i++) wav.writeInt16LE(1000, 44 + i * 2)
    const pcm = wavToPcm24k(wav)
    expect(pcm.length).toBe(n) // half the samples, 2 bytes each
    expect(pcm.readInt16LE(10)).toBe(1000)
  })

  it('sends each chunk to /audio/speech with the Orpheus model', async () => {
    const bodies: { model: string; input: string; voice: string }[] = []
    const fake = (async (_u: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)))
      return new Response(new Uint8Array(4))
    }) as unknown as typeof fetch
    const chunks = await groqTts('k', 'Hello there. '.repeat(30), 'diana', 'cheerful', fake)
    expect(chunks.length).toBe(bodies.length)
    expect(bodies.length).toBeGreaterThan(1)
    expect(bodies.every((b) => b.model === 'canopylabs/orpheus-v1-english' && b.voice === 'diana' && b.input.length < 200 && b.input.startsWith('[cheerful] '))).toBe(true)
  })

  it('maps mood to a vocal direction only above neutral expressiveness', async () => {
    const { orpheusDirection } = await import('../src/ai/tts')
    expect(orpheusDirection('happy', 50)).toBe('')
    expect(orpheusDirection('happy', 70)).toBe('cheerful')
    expect(orpheusDirection('shy', 90)).toBe('softly')
    expect(orpheusDirection(undefined, 60)).toBe('warm')
  })

  it('explains the one-time Orpheus terms acceptance', async () => {
    const fake = (async () => new Response('{"error":{"message":"The model requires terms acceptance."}}', { status: 400 })) as unknown as typeof fetch
    await expect(groqTts('k', 'hi', 'troy', '', fake)).rejects.toThrow(/accept its terms/)
  })
})

describe('pickNeuralVoice', () => {
  it('uses the picked voice, but a native voice for Odia and non-multilingual Hindi', () => {
    expect(pickNeuralVoice('en-US-AvaMultilingualNeural', 'English', 'female').name).toBe('en-US-AvaMultilingualNeural')
    expect(pickNeuralVoice('en-US-AvaMultilingualNeural', 'Hindi', 'female').name).toBe('en-US-AvaMultilingualNeural')
    expect(pickNeuralVoice('en-IN-PrabhatNeural', 'Hindi', 'female').name).toBe('hi-IN-MadhurNeural')
    expect(pickNeuralVoice('en-US-EmmaMultilingualNeural', 'Odia', 'male').name).toBe('or-IN-SubhasiniNeural')
    expect(pickNeuralVoice('', 'English', 'male').name).toBe('en-IN-PrabhatNeural')
  })
})

describe('geminiTranscribe', () => {
  it('sends the note as inline WAV audio and returns the transcript', async () => {
    const { geminiTranscribe } = await import('../src/ai/tts')
    let body: { contents: { parts: { inlineData?: { mimeType: string; data: string } }[] }[] } | null = null
    const fake = (async (url: string, init: RequestInit) => {
      expect(url).toContain('/gemini-x:generateContent')
      body = JSON.parse(String(init.body))
      return Response.json({ candidates: [{ content: { parts: [{ text: ' hello luna ' }] } }] })
    }) as unknown as typeof fetch
    expect(await geminiTranscribe('k', 'gemini-x', Buffer.alloc(3200), fake)).toBe('hello luna')
    const audio = body!.contents[0].parts.find((p) => p.inlineData)!.inlineData!
    expect(audio.mimeType).toBe('audio/wav')
    expect(Buffer.from(audio.data, 'base64').toString('ascii', 0, 4)).toBe('RIFF')
  })
})
