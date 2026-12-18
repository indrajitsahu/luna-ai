import { describe, expect, it } from 'vitest'
import { handCommand } from '../src/shared/handCommands'
import { parseSearchTag, tavilySearch, wikipediaSearch } from '../src/ai/webSearch'
import { geminiChat } from '../src/ai/gemini'

describe('spoken hand-tracking commands', () => {
  it('maps short phrases', () => {
    expect(handCommand('Wait')).toBe('pause')
    expect(handCommand('hold on a second')).toBe('pause')
    expect(handCommand('Luna, pause.')).toBe('pause')
    expect(handCommand('resume')).toBe('resume')
    expect(handCommand('okay continue')).toBe('resume')
    expect(handCommand('Stop')).toBe('stop')
    expect(handCommand('close camera')).toBe('stop')
    expect(handCommand('stop hand tracking')).toBe('stop')
    expect(handCommand('track my hands')).toBe('start')
    expect(handCommand("let's build a diagram")).toBe('start')
  })
  it('ignores normal sentences', () => {
    expect(handCommand('what is the gold price in india today')).toBeNull()
    expect(handCommand('I could not wait to tell you about my day at the office and everything')).toBeNull()
    expect(handCommand('add a database node here')).toBeNull()
  })
})

describe('web search', () => {
  it('reads the search tag from a reply', () => {
    expect(parseSearchTag('[mood:curious] [search: gold price india today]')).toBe('gold price india today')
    expect(parseSearchTag('[search:latest react version]')).toBe('latest react version')
    expect(parseSearchTag('Gold is shiny.')).toBeNull()
  })
  it('Tavily returns the answer and sources', async () => {
    let auth = ''
    const f = (async (_u: string, init: RequestInit) => {
      auth = String((init.headers as Record<string, string>).Authorization)
      return new Response(JSON.stringify({ answer: '7,800 per gram', results: [{ title: 'Gold', url: 'https://g.example', content: 'Gold rate today' }] }))
    }) as unknown as typeof fetch
    expect(await tavilySearch('tvly-x', 'gold', f)).toEqual({ answer: '7,800 per gram', results: [{ title: 'Gold', uri: 'https://g.example', snippet: 'Gold rate today' }] })
    expect(auth).toBe('Bearer tvly-x')
  })
  it('Wikipedia results become links', async () => {
    const f = (async () =>
      new Response(JSON.stringify({ query: { search: [{ title: 'Gold as an investment', snippet: 'Gold <span class="searchmatch">price</span> history' }] } }))) as unknown as typeof fetch
    expect(await wikipediaSearch('gold price', f)).toEqual([{ title: 'Gold as an investment', uri: 'https://en.wikipedia.org/wiki/Gold_as_an_investment', snippet: 'Gold price history' }])
  })
  it('Gemini grounding sends google_search and returns sources', async () => {
    let body: Record<string, unknown> = {}
    const f = (async (_u: string, init: RequestInit) => {
      body = JSON.parse(String(init.body))
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: { parts: [{ text: 'About 7,800 per gram.' }] },
              groundingMetadata: { groundingChunks: [{ web: { uri: 'https://a.example', title: 'a.example' } }, { web: { uri: 'https://a.example/2', title: 'a.example' } }] }
            }
          ]
        })
      )
    }) as unknown as typeof fetch
    let sources: { title: string; uri: string }[] = []
    const text = await geminiChat('k', 'm', [{ role: 'user', content: 'gold?' }], { search: true, onSources: (s) => (sources = s) }, f)
    expect(text).toBe('About 7,800 per gram.')
    expect(body.tools).toEqual([{ google_search: {} }])
    expect(sources).toEqual([{ title: 'a.example', uri: 'https://a.example' }])
  })
})
