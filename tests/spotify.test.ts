import { describe, expect, it } from 'vitest'
import { authorizeUrl, matchScore, pkceChallenge, SpotifyClient, SPOTIFY_REDIRECT, type SpotifyTokens } from '../src/main/spotify'
import { detectLanguage, languageNote } from '../src/shared/language'
import { toneParams, voiceStyleLine } from '../src/shared/voiceTone'
import { parseEnv } from '../src/main/devEnv'

describe('Spotify PKCE', () => {
  it('matches the RFC 7636 test vector', () => {
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  })
  it('asks for the right scopes and redirect', () => {
    const u = new URL(authorizeUrl('abc', 'ch', 'st'))
    expect(u.searchParams.get('redirect_uri')).toBe(SPOTIFY_REDIRECT)
    expect(u.searchParams.get('code_challenge_method')).toBe('S256')
    expect(u.searchParams.get('scope')).toContain('user-library-read')
    expect(u.searchParams.get('scope')).toContain('playlist-read-collaborative')
  })
  it('refreshes on 401 and retries once', async () => {
    let tok: SpotifyTokens | null = { access: 'old', refresh: 'r1', expires: Date.now() + 3_600_000 }
    const calls: string[] = []
    const f = (async (url: string, init: RequestInit) => {
      if (url.includes('/api/token')) {
        calls.push('refresh ' + String(init.body))
        return new Response(JSON.stringify({ access_token: 'new', expires_in: 3600 }))
      }
      const auth = (init.headers as Record<string, string>).Authorization
      calls.push(`api ${auth}`)
      return auth === 'Bearer old' ? new Response('', { status: 401 }) : new Response(JSON.stringify({ display_name: 'Indy' }))
    }) as unknown as typeof fetch
    const sp = new SpotifyClient(() => 'cid', { get: () => tok, set: (t) => (tok = t) }, f)
    expect(await sp.me()).toBe('Indy')
    expect(calls[0]).toBe('api Bearer old')
    expect(calls[1]).toContain('grant_type=refresh_token')
    expect(calls[1]).toContain('client_id=cid')
    expect(calls[2]).toBe('api Bearer new')
    expect(tok).toMatchObject({ access: 'new', refresh: 'r1' }) // keeps the refresh token when none is returned
  })
  it('plays a matching playlist from the library on the active device', async () => {
    const tok: SpotifyTokens = { access: 'a', refresh: 'r', expires: Date.now() + 3_600_000 }
    let played: unknown = null
    const f = (async (url: string, init: RequestInit) => {
      if (url.includes('/me/tracks')) return new Response(JSON.stringify({ items: [{ track: { name: 'Kesariya', uri: 'spotify:track:k', artists: [{ name: 'Arijit Singh' }] } }], next: null }))
      if (url.includes('/me/playlists')) return new Response(JSON.stringify({ items: [{ name: 'Late Night Lofi', uri: 'spotify:playlist:p' }], next: null }))
      if (url.includes('/me/player/devices')) return new Response(JSON.stringify({ devices: [{ id: 'd1', is_active: true }] }))
      if (url.includes('/me/player/play')) {
        played = JSON.parse(String(init.body))
        return new Response(null, { status: 204 })
      }
      return new Response('{}')
    }) as unknown as typeof fetch
    const sp = new SpotifyClient(() => 'cid', { get: () => tok, set: () => {} }, f)
    expect(await sp.play('late night lofi')).toMatchObject({ ok: true, source: 'playlist' })
    expect(played).toEqual({ context_uri: 'spotify:playlist:p' })
    expect(await sp.play('kesariya arijit')).toMatchObject({ ok: true, source: 'liked' })
    expect(played).toEqual({ uris: ['spotify:track:k'] })
    expect(await sp.play('my liked songs')).toMatchObject({ ok: true, playing: 'your Liked Songs' })
  })
  it('scores library names', () => {
    expect(matchScore('late night lofi', 'Late Night Lofi')).toBe(1)
    expect(matchScore('kesariya', 'Kesariya (From Brahmastra)')).toBeGreaterThan(0.8)
    expect(matchScore('rock workout', 'Sleep sounds')).toBe(0)
  })
})

describe('language lock', () => {
  it('detects Odia, Hindi, Hinglish and English', () => {
    expect(detectLanguage('ମୋ ପାଇଁ ଗୀତ ବଜାଅ')).toBe('Odia')
    expect(detectLanguage('मेरे लिए गाना बजाओ')).toBe('Hindi')
    expect(detectLanguage('yaar koi accha gaana bajao na')).toBe('Hinglish')
    expect(detectLanguage("what's the weather in Pune today")).toBe('English')
  })
  it('tells the model to keep the language after a tool call', () => {
    expect(languageNote('Odia')).toContain('Odia')
    expect(languageNote('Hinglish')).toContain('Do not switch language')
  })
})

describe('voice tone', () => {
  it('is neutral at 50 and moves the EQ both ways', () => {
    expect(toneParams(50, 50, 50)).toEqual({ warmthDb: 0, lowpassHz: 12000, trebleDb: 0, rate: 1 })
    const soft = toneParams(100, 0, 0)
    expect(soft.warmthDb).toBe(5)
    expect(soft.lowpassHz).toBe(4500)
    expect(soft.trebleDb).toBe(-9)
    expect(soft.rate).toBeCloseTo(0.94)
    expect(voiceStyleLine(50, 50)).toBe('')
    expect(voiceStyleLine(10, 95)).toContain('slowly')
  })
})

describe('.env parsing', () => {
  it('reads plain and quoted values, skips comments', () => {
    expect(parseEnv('# c\nGEMINI_API_KEY=abc\nROUTER_BASE_URL="http://x/v1"\nEMPTY=\n')).toEqual({ GEMINI_API_KEY: 'abc', ROUTER_BASE_URL: 'http://x/v1', EMPTY: '' })
  })
})

describe('Spotify login listener', () => {
  it('accepts the callback only with the right state, then exchanges the code with the verifier', async () => {
    const { connectSpotify } = await import('../src/main/spotify')
    let body = ''
    const f = (async (_u: string, init: RequestInit) => {
      body = String(init.body)
      return new Response(JSON.stringify({ access_token: 'acc', refresh_token: 'ref', expires_in: 3600 }))
    }) as unknown as typeof fetch
    // forged state is rejected
    const bad = connectSpotify('cid', (u) => void fetch(`${SPOTIFY_REDIRECT}?code=x&state=wrong`).catch(() => {}), f)
    await expect(bad).rejects.toThrow('state mismatch')
    // real flow: the "browser" follows the consent URL back to the listener with the same state
    const tok = await connectSpotify(
      'cid',
      (u) => {
        const st = new URL(u).searchParams.get('state')
        void fetch(`${SPOTIFY_REDIRECT}?code=thecode&state=${st}`)
      },
      f
    )
    expect(tok).toMatchObject({ access: 'acc', refresh: 'ref' })
    expect(body).toContain('grant_type=authorization_code')
    expect(body).toContain('code=thecode')
    expect(body).toMatch(/code_verifier=[A-Za-z0-9_-]{43,}/)
  })
})
