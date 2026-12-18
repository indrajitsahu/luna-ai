// Read-aloud voices for when Gemini Live is not running: Gemini TTS (same natural voices as Live)
// or ElevenLabs. Both return raw 16-bit mono PCM at 24 kHz, base64, for the pet's PcmPlayer.

// fastest first (measured ~4.5s vs ~13s for the 2.5 preview on a short line)
export const GEMINI_TTS_MODELS = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts', 'gemini-3.1-flash-tts-preview', 'gemini-2.5-flash-preview-tts']
const API = 'https://generativelanguage.googleapis.com/v1beta/models'

export class TtsError extends Error {
  constructor(
    message: string,
    readonly status = 0,
    /** seconds the server asked us to wait (Retry-After), 0 if not given */
    readonly retryAfter = 0
  ) {
    super(message)
  }
}

export async function geminiTts(
  apiKey: string,
  text: string,
  voice: string,
  models: string[] = GEMINI_TTS_MODELS,
  fetchImpl: typeof fetch = fetch
): Promise<{ pcm: string; model: string }> {
  if (!apiKey) throw new TtsError('Gemini API key not set')
  let last = 'no TTS model available'
  for (const model of models) {
    let r: Response
    try {
      r = await fetchImpl(`${API}/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text }] }],
          generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } }
        }),
        signal: AbortSignal.timeout(20_000)
      })
    } catch (e) {
      throw new TtsError((e as Error).name === 'TimeoutError' ? 'Gemini TTS: no answer within 20s' : `Gemini TTS: ${(e as Error).message}`)
    }
    if (!r.ok) {
      const body = (await r.json().catch(() => ({}))) as { error?: { message?: string } }
      last = `HTTP ${r.status}: ${body.error?.message ?? r.statusText}`
      // unknown model or quota: try the next one
      if (r.status === 404 || r.status === 429 || r.status >= 500) continue
      throw new TtsError(`Gemini TTS ${last}`)
    }
    const j = (await r.json()) as { candidates?: { content?: { parts?: { inlineData?: { data?: string } }[] } }[] }
    const pcm = j.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData?.data
    if (pcm) return { pcm, model }
    last = 'no audio in response'
  }
  throw new TtsError(`Gemini TTS ${last}`)
}

/** Azure Speech neural voices (same voices Edge reads aloud with), official free F0 tier, 24 kHz PCM. */
export async function azureTts(apiKey: string, region: string, text: string, voice: { name: string; locale: string }, rate = 1, pitchPct = 0, fetchImpl: typeof fetch = fetch): Promise<string> {
  if (!apiKey || !region) throw new TtsError('Azure Speech key or region not set')
  const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const pct = Math.round((rate - 1) * 100)
  const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${voice.locale}"><voice name="${voice.name}"><prosody rate="${pct >= 0 ? '+' : ''}${pct}%" pitch="${pitchPct >= 0 ? '+' : ''}${pitchPct}%">${esc}</prosody></voice></speak>`
  const r = await fetchImpl(`https://${encodeURIComponent(region.trim())}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST',
    headers: { 'Ocp-Apim-Subscription-Key': apiKey, 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'raw-24khz-16bit-mono-pcm', 'User-Agent': 'Luna' },
    body: ssml,
    signal: AbortSignal.timeout(15_000)
  })
  if (!r.ok) throw new TtsError(`Azure Speech HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 160)}`)
  return Buffer.from(await r.arrayBuffer()).toString('base64')
}

/** 16 kHz mono PCM16 wrapped in a WAV header. */
export function pcm16Wav(pcm: Buffer): Buffer<ArrayBuffer> {
  const wav = Buffer.alloc(44 + pcm.length)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(36 + pcm.length, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(16000, 24)
  wav.writeUInt32LE(32000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(pcm.length, 40)
  pcm.copy(wav, 44)
  return wav
}

/** Speech to text through Groq's free Whisper (any language), 16 kHz mono PCM16 in. */
export async function groqTranscribe(apiKey: string, pcm: Buffer, fetchImpl: typeof fetch = fetch, model = 'whisper-large-v3-turbo'): Promise<string> {
  const wav = pcm16Wav(pcm)
  const form = new FormData()
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'speech.wav')
  form.append('model', model)
  form.append('response_format', 'json')
  const r = await fetchImpl('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(60_000)
  })
  if (!r.ok)
    throw new TtsError(`Groq Whisper HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 160)}`, r.status, Number(r.headers?.get('retry-after')) || 0)
  return String(((await r.json()) as { text?: string }).text ?? '').trim()
}

export async function elevenTts(apiKey: string, voiceId: string, text: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  if (!apiKey) throw new TtsError('ElevenLabs API key not set')
  if (!voiceId) throw new TtsError('ElevenLabs voice ID not set')
  const r = await fetchImpl(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=pcm_24000`, {
    method: 'POST',
    headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, model_id: 'eleven_multilingual_v2' }),
    signal: AbortSignal.timeout(20_000)
  })
  if (!r.ok) throw new TtsError(`ElevenLabs HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 160)}`)
  return Buffer.from(await r.arrayBuffer()).toString('base64')
}

/** Splits text into chunks of at most `max` characters, on sentence ends first, then commas, then spaces. */
export function chunkText(text: string, max = 190): string[] {
  const out: string[] = []
  const push = (s: string): void => {
    let rest = s.trim()
    while (rest.length > max) {
      const head = rest.slice(0, max + 1)
      // cut = length of the piece taken (punctuation kept, the following space dropped)
      let cut = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; '), head.lastIndexOf(': ')) + 1
      if (cut < max / 3) cut = head.lastIndexOf(' ')
      if (cut < max / 3) cut = max
      out.push(rest.slice(0, cut).trim())
      rest = rest.slice(cut).trim()
    }
    if (rest) out.push(rest)
  }
  let cur = ''
  for (const s of text.replace(/\s+/g, ' ').trim().match(/[^.!?]+[.!?]*\s*/g) ?? []) {
    if ((cur + s).trim().length <= max) cur += s
    else {
      if (cur.trim()) push(cur)
      cur = s
    }
  }
  if (cur.trim()) push(cur)
  return out
}

/** PCM16 mono out of a WAV file, resampled to 24 kHz for the pet's player. */
export function wavToPcm24k(wav: Buffer): Buffer {
  if (wav.toString('ascii', 0, 4) !== 'RIFF') return wav
  let rate = 24000
  let channels = 1
  let o = 12
  while (o + 8 <= wav.length) {
    const id = wav.toString('ascii', o, o + 4)
    let size = wav.readUInt32LE(o + 4)
    if (id === 'fmt ') {
      channels = wav.readUInt16LE(o + 10)
      rate = wav.readUInt32LE(o + 12)
    } else if (id === 'data') {
      // streamed WAVs may carry a 0 / 0xFFFFFFFF size
      if (!size || o + 8 + size > wav.length) size = wav.length - o - 8
      const n = Math.floor(size / 2 / channels)
      const src = new Int16Array(n)
      for (let i = 0; i < n; i++) src[i] = wav.readInt16LE(o + 8 + i * 2 * channels)
      if (rate === 24000) return Buffer.from(src.buffer)
      const m = Math.floor((n * 24000) / rate)
      const dst = new Int16Array(m)
      for (let i = 0; i < m; i++) {
        const p = (i * rate) / 24000
        const a = Math.floor(p)
        const b = Math.min(a + 1, n - 1)
        dst[i] = Math.round(src[a] + (src[b] - src[a]) * (p - a))
      }
      return Buffer.from(dst.buffer)
    }
    o += 8 + size + (size % 2)
  }
  throw new TtsError('no audio data in WAV')
}

export const GROQ_TTS_MODEL = 'canopylabs/orpheus-v1-english'

/** Groq Orpheus TTS; replies are sent in <200 character chunks (the endpoint's input limit) and joined. */
/** Orpheus vocal direction for Luna's mood; only when Expressiveness is above neutral. */
export function orpheusDirection(mood: string | undefined, expressiveness: number): string {
  if (expressiveness <= 50) return ''
  const m: Record<string, string> = {
    happy: 'cheerful',
    excited: 'excited',
    proud: 'cheerful',
    love: 'warm',
    curious: 'friendly',
    surprised: 'excited',
    shy: 'softly',
    sad: 'softly',
    sleepy: 'softly',
    thinking: 'friendly',
    confused: 'friendly',
    annoyed: 'friendly'
  }
  return m[mood ?? ''] ?? (expressiveness > 75 ? 'cheerful' : 'warm')
}

/**
 * Groq Orpheus TTS, one request per <200 character chunk (the endpoint's input limit). Returns the
 * chunks separately (24 kHz PCM16, base64) so the player can crossfade them instead of hard-cutting.
 * `direction` (e.g. "cheerful") is spoken as a vocal direction at the start of every chunk.
 */
export async function groqTts(apiKey: string, text: string, voice: string, direction = '', fetchImpl: typeof fetch = fetch): Promise<string[]> {
  if (!apiKey) throw new TtsError('Groq API key not set')
  const tag = direction ? `[${direction}] ` : ''
  const parts: string[] = []
  for (const input of chunkText(text, 190 - tag.length)) {
    const r = await fetchImpl('https://api.groq.com/openai/v1/audio/speech', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: GROQ_TTS_MODEL, input: tag + input, voice: voice || 'hannah', response_format: 'wav' }),
      signal: AbortSignal.timeout(20_000)
    })
    if (!r.ok) {
      const body = await r.text().catch(() => '')
      if (/terms acceptance/i.test(body))
        throw new TtsError('Groq Orpheus needs a one-time terms acceptance on your Groq account: open console.groq.com > Playground, pick canopylabs/orpheus-v1-english and accept its terms')
      throw new TtsError(`Groq TTS HTTP ${r.status}: ${body.slice(0, 160)}`, r.status, Number(r.headers?.get('retry-after')) || 0)
    }
    parts.push(wavToPcm24k(Buffer.from(await r.arrayBuffer())).toString('base64'))
  }
  return parts
}

/** Speech to text through Gemini audio understanding (voice-note fallback when there is no Groq key). */
export async function geminiTranscribe(apiKey: string, model: string, pcm: Buffer, fetchImpl: typeof fetch = fetch): Promise<string> {
  if (!apiKey) throw new TtsError('Gemini API key not set')
  const r = await fetchImpl(`${API}/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [
            { text: 'Transcribe this voice note exactly, in the language spoken. Reply with only the transcript, nothing else. If there is no speech reply with nothing.' },
            { inlineData: { mimeType: 'audio/wav', data: pcm16Wav(pcm).toString('base64') } }
          ]
        }
      ],
      generationConfig: { temperature: 0 }
    }),
    signal: AbortSignal.timeout(60_000)
  })
  if (!r.ok) throw new TtsError(`Gemini transcription HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 160)}`)
  const j = (await r.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] }
  return (j.candidates?.[0]?.content?.parts ?? []).map((x) => x.text ?? '').join('').trim()
}
