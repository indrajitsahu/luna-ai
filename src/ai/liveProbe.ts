// Main-process Live handshake used by "Test Voice Connection": opens BidiGenerateContent, waits for setupComplete.
import { LIVE_WS_URL, liveCloseText, liveModelChain, liveRetryable } from '../shared/providers'

export interface LiveProbeResult {
  ok: boolean
  model?: string
  ms?: number
  code?: number
  error?: string
  tried: string[]
}

function handshake(apiKey: string, model: string, setup: Record<string, unknown>, timeoutMs: number): Promise<{ ok: boolean; code?: number; reason?: string }> {
  return new Promise((resolve) => {
    let done = false
    const finish = (r: { ok: boolean; code?: number; reason?: string }, ws?: WebSocket): void => {
      if (done) return
      done = true
      clearTimeout(t)
      try {
        ws?.close(1000)
      } catch {
        // ignore
      }
      resolve(r)
    }
    const ws = new WebSocket(`${LIVE_WS_URL}?key=${encodeURIComponent(apiKey)}`)
    const t = setTimeout(() => finish({ ok: false, code: 0, reason: `no setupComplete within ${timeoutMs / 1000}s` }, ws), timeoutMs)
    ws.onopen = () => ws.send(JSON.stringify({ setup: { ...setup, model: `models/${model}` } }))
    ws.onmessage = async (m) => {
      const txt = typeof m.data === 'string' ? m.data : await (m.data as Blob).text()
      if (txt.includes('setupComplete')) finish({ ok: true }, ws)
    }
    ws.onclose = (e) => finish({ ok: false, code: e.code, reason: e.reason })
  })
}

export async function probeLive(apiKey: string, primary: string, setup: Record<string, unknown> = {}, timeoutMs = 12_000): Promise<LiveProbeResult> {
  if (!apiKey) return { ok: false, error: 'Gemini API key not set', tried: [] }
  const tried: string[] = []
  let last = { code: 0, reason: '' }
  for (const model of liveModelChain(primary)) {
    tried.push(model)
    const t0 = Date.now()
    const r = await handshake(apiKey, model, { generationConfig: { responseModalities: ['AUDIO'] }, ...setup }, timeoutMs)
    if (r.ok) return { ok: true, model, ms: Date.now() - t0, tried }
    last = { code: r.code ?? 0, reason: r.reason ?? '' }
    if (!liveRetryable(last.code, last.reason)) break
  }
  return { ok: false, code: last.code, error: liveCloseText(last.code, last.reason), tried }
}
