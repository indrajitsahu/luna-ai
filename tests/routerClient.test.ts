import { describe, expect, it, vi } from 'vitest'
import { extractJson, routerChat, routerModels, RouterError } from '../src/ai/routerClient'

const cfg = { baseURL: 'http://127.0.0.1:31415/v1/', apiKey: 'test-key', model: 'gemini-3.5-flash' }

function res(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

describe('routerChat', () => {
  it('posts an OpenAI-compatible request and returns the text', async () => {
    const f = vi.fn(async () => res(200, { choices: [{ message: { content: 'pong' } }] }))
    const out = await routerChat(cfg, [{ role: 'user', content: 'ping' }], { temperature: 0.2 }, f as unknown as typeof fetch)
    expect(out).toBe('pong')
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('http://127.0.0.1:31415/v1/chat/completions')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-key')
    const body = JSON.parse(String(init.body))
    expect(body.model).toBe('gemini-3.5-flash')
    expect(body.temperature).toBe(0.2)
  })

  it('joins array content parts', async () => {
    const f = vi.fn(async () => res(200, { choices: [{ message: { content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] } }] }))
    expect(await routerChat(cfg, [{ role: 'user', content: 'x' }], {}, f as unknown as typeof fetch)).toBe('ab')
  })

  it('retries without response_format when the server rejects json mode', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(res(400, { error: { message: 'response_format not supported' } }))
      .mockResolvedValueOnce(res(200, { choices: [{ message: { content: '{"a":1}' } }] }))
    const out = await routerChat(cfg, [{ role: 'user', content: 'x' }], { json: true }, f as unknown as typeof fetch)
    expect(out).toBe('{"a":1}')
    expect(JSON.parse(String((f.mock.calls[0][1] as RequestInit).body)).response_format).toBeDefined()
    expect(JSON.parse(String((f.mock.calls[1][1] as RequestInit).body)).response_format).toBeUndefined()
  })

  it('surfaces server errors', async () => {
    const f = vi.fn(async () => res(401, { error: { message: 'Invalid API key' } }))
    await expect(routerChat(cfg, [{ role: 'user', content: 'x' }], {}, f as unknown as typeof fetch)).rejects.toThrow(RouterError)
    await expect(routerChat(cfg, [{ role: 'user', content: 'x' }], {}, f as unknown as typeof fetch)).rejects.toThrow(/Invalid API key/)
  })
})

describe('routerModels', () => {
  it('lists model ids', async () => {
    const f = vi.fn(async () => res(200, { data: [{ id: 'm1' }, { id: 'm2' }] }))
    expect(await routerModels(cfg, f as unknown as typeof fetch)).toEqual(['m1', 'm2'])
  })
})

describe('extractJson', () => {
  it('handles fenced and chatty output', () => {
    expect(extractJson('```json\n{"x":2}\n```')).toEqual({ x: 2 })
    expect(extractJson('Sure! Here you go: {"y":[1,2]} hope that helps')).toEqual({ y: [1, 2] })
  })
})
