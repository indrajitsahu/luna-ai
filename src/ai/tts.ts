// Read-aloud voices for when Gemini Live is not running: Gemini TTS (same natural voices as Live)
// or ElevenLabs. Both return raw 16-bit mono PCM at 24 kHz, base64, for the pet's PcmPlayer.

// fastest first (measured ~4.5s vs ~13s for the 2.5 preview on a short line)
export const GEMINI_TTS_MODELS = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts', 'gemini-3.1-flash-tts-preview', 'gemini-2.5-flash-preview-tts']
const API = 'https://generativelanguage.googleapis.com/v1beta/models'

export class TtsError extends Error {}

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
