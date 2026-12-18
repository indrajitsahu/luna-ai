// Minimal Gemini REST client (generateContent) for vision tasks: computer-use planning and
// recording analysis. The Live voice session uses the SDK in the renderer instead.

export interface GeminiImage {
  mime: string
  data: string // base64
}

export async function geminiGenerate(
  apiKey: string,
  model: string,
  prompt: { system?: string; text: string; images?: GeminiImage[]; json?: boolean; temperature?: number },
  fetchImpl: typeof fetch = fetch
): Promise<string> {
  const parts: Record<string, unknown>[] = [{ text: prompt.text }]
  for (const img of prompt.images ?? []) parts.push({ inline_data: { mime_type: img.mime, data: img.data } })
  const body: Record<string, unknown> = {
    contents: [{ role: 'user', parts }],
    generationConfig: { temperature: prompt.temperature ?? 0.2, ...(prompt.json ? { responseMimeType: 'application/json' } : {}) }
  }
  if (prompt.system) body.systemInstruction = { parts: [{ text: prompt.system }] }
  const res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90_000)
  })
  const data = (await res.json().catch(() => ({}))) as {
    error?: { message?: string }
    candidates?: { content?: { parts?: { text?: string }[] } }[]
  }
  if (!res.ok) throw new Error(`Gemini ${res.status}: ${data.error?.message ?? res.statusText}`)
  const text = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('')
  if (!text) throw new Error('Gemini returned no text')
  return text
}
