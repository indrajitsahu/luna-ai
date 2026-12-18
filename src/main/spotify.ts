// Spotify Web API: OAuth 2.0 Authorization Code + PKCE (no client secret), tokens kept encrypted by the
// caller (safeStorage), silent refresh on expiry or 401, library-aware search and playback on the
// user's active device.
import http from 'node:http'
import { createHash, randomBytes } from 'node:crypto'

export const SPOTIFY_REDIRECT = 'http://127.0.0.1:43821/callback'
export const SPOTIFY_SCOPES = [
  'user-modify-playback-state',
  'user-read-playback-state',
  'user-read-currently-playing',
  'user-library-read',
  'playlist-read-private',
  'playlist-read-collaborative'
]
const AUTH = 'https://accounts.spotify.com'
const API = 'https://api.spotify.com/v1'

export interface SpotifyTokens {
  access: string
  refresh: string
  /** epoch ms */
  expires: number
}

export interface TokenStore {
  get(): SpotifyTokens | null
  set(t: SpotifyTokens | null): void
}

const b64url = (b: Buffer): string => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = b64url(randomBytes(48))
  return { verifier, challenge: pkceChallenge(verifier) }
}

export function pkceChallenge(verifier: string): string {
  return b64url(createHash('sha256').update(verifier).digest())
}

export function authorizeUrl(clientId: string, challenge: string, state: string): string {
  const q = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: SPOTIFY_REDIRECT,
    code_challenge_method: 'S256',
    code_challenge: challenge,
    scope: SPOTIFY_SCOPES.join(' '),
    state
  })
  return `${AUTH}/authorize?${q}`
}

const page = (title: string, body: string): string =>
  `<!doctype html><meta charset="utf-8"><title>Luna - Spotify</title><body style="font-family:system-ui;background:#08080b;color:#e4e4e7;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><h2 style="color:#5ae8ff">${title}</h2><p>${body}</p></div>`

/**
 * Opens the consent page and waits for the redirect on a temporary 127.0.0.1:43821 listener
 * (closed as soon as the code arrives, on error, or after 3 minutes).
 */
export async function connectSpotify(clientId: string, openUrl: (u: string) => void, fetchImpl: typeof fetch = fetch): Promise<SpotifyTokens> {
  const { verifier, challenge } = pkcePair()
  const state = b64url(randomBytes(16))
  const code = await new Promise<string>((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url ?? '/', SPOTIFY_REDIRECT)
      if (u.pathname !== '/callback') {
        res.writeHead(404).end()
        return
      }
      const err = u.searchParams.get('error')
      const got = u.searchParams.get('code')
      const ok = !err && got && u.searchParams.get('state') === state
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(ok ? page('Spotify connected', 'You can close this tab and go back to Luna.') : page('Spotify not connected', err ? `Spotify said: ${err}` : 'The login did not match. Try Connect again.'))
      finish(ok ? null : new Error(err ? `Spotify: ${err}` : 'state mismatch'), got ?? '')
    })
    const timer = setTimeout(() => finish(new Error('Spotify login timed out (3 min)'), ''), 180_000)
    const finish = (e: Error | null, c: string): void => {
      clearTimeout(timer)
      server.close()
      if (e) reject(e)
      else resolve(c)
    }
    server.on('error', (e) => finish(new Error(`Cannot listen on 127.0.0.1:43821 (${(e as Error).message})`), ''))
    server.listen(43821, '127.0.0.1', () => openUrl(authorizeUrl(clientId, challenge, state)))
  })
  return tokenRequest(
    { grant_type: 'authorization_code', code, redirect_uri: SPOTIFY_REDIRECT, client_id: clientId, code_verifier: verifier },
    '',
    fetchImpl
  )
}

async function tokenRequest(form: Record<string, string>, oldRefresh: string, fetchImpl: typeof fetch): Promise<SpotifyTokens> {
  const r = await fetchImpl(`${AUTH}/api/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(15_000)
  })
  const d = (await r.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error_description?: string; error?: string }
  if (!r.ok || !d.access_token) throw new Error(`Spotify token: ${d.error_description ?? d.error ?? r.status}`)
  return { access: d.access_token, refresh: d.refresh_token ?? oldRefresh, expires: Date.now() + (d.expires_in ?? 3600) * 1000 }
}

interface Track {
  name: string
  uri: string
  artists?: { name: string }[]
}
interface Playlist {
  name: string
  uri: string
}

export interface PlayResult {
  ok: boolean
  playing?: string
  source?: string
  error?: string
  fallback?: string
}

const norm = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9\u0900-\u0dff ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** 0..1: how well a library item name matches the request */
export function matchScore(query: string, name: string, artist = ''): number {
  const q = norm(query)
  const n = norm(name)
  const full = norm(`${name} ${artist}`)
  if (!q || !n) return 0
  if (n === q || full === q) return 1
  if (n.includes(q) || q.includes(n)) return 0.85
  const words = q.split(' ').filter((w) => w.length > 1)
  const hit = words.filter((w) => full.includes(w)).length
  return words.length ? (hit / words.length) * 0.75 : 0
}

export class SpotifyClient {
  private cache: { at: number; liked: Track[]; playlists: Playlist[] } | null = null

  constructor(
    private clientId: () => string,
    private store: TokenStore,
    private fetchImpl: typeof fetch = fetch
  ) {}

  get connected(): boolean {
    return !!this.store.get()
  }

  private async token(force = false): Promise<string> {
    const t = this.store.get()
    if (!t) throw new Error('Spotify is not connected. Connect it in Settings > Integrations.')
    if (!force && Date.now() < t.expires - 60_000) return t.access
    const fresh = await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh, client_id: this.clientId() }, t.refresh, this.fetchImpl)
    this.store.set(fresh)
    return fresh.access
  }

  /** Web API call; refreshes and retries once on 401. */
  async api<T = unknown>(path: string, init: RequestInit = {}): Promise<{ status: number; data: T | null }> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const tok = await this.token(attempt > 0)
      const r = await this.fetchImpl(path.startsWith('http') ? path : `${API}${path}`, {
        ...init,
        headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${tok}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
        signal: AbortSignal.timeout(15_000)
      })
      if (r.status === 401 && attempt === 0) continue
      const text = await r.text()
      let data: T | null = null
      try {
        data = text ? (JSON.parse(text) as T) : null
      } catch {
        data = null
      }
      return { status: r.status, data }
    }
    return { status: 401, data: null }
  }

  async me(): Promise<string> {
    const r = await this.api<{ display_name?: string; id?: string }>('/me')
    return r.data?.display_name || r.data?.id || ''
  }

  /** Liked Songs (up to 500) and playlists, cached for 10 minutes. */
  async library(): Promise<{ liked: Track[]; playlists: Playlist[] }> {
    if (this.cache && Date.now() - this.cache.at < 600_000) return this.cache
    const liked: Track[] = []
    let next: string | null = '/me/tracks?limit=50'
    while (next && liked.length < 500) {
      const r: { data: { items?: { track: Track }[]; next?: string | null } | null } = await this.api(next)
      liked.push(...(r.data?.items ?? []).map((i) => i.track).filter(Boolean))
      next = r.data?.next ?? null
    }
    const playlists: Playlist[] = []
    next = '/me/playlists?limit=50'
    while (next && playlists.length < 200) {
      const r: { data: { items?: Playlist[]; next?: string | null } | null } = await this.api(next)
      playlists.push(...(r.data?.items ?? []).filter(Boolean))
      next = r.data?.next ?? null
    }
    this.cache = { at: Date.now(), liked, playlists }
    return this.cache
  }

  /** Best matches across Liked Songs, playlists and the catalog. */
  async search(query: string): Promise<{ liked: string[]; playlists: string[]; catalog: string[] }> {
    const lib = await this.library()
    const liked = lib.liked
      .map((t) => ({ t, s: matchScore(query, t.name, t.artists?.map((a) => a.name).join(' ')) }))
      .filter((x) => x.s >= 0.6)
      .sort((a, b) => b.s - a.s)
      .slice(0, 5)
      .map((x) => `${x.t.name} - ${x.t.artists?.map((a) => a.name).join(', ')}`)
    const playlists = lib.playlists
      .filter((p) => matchScore(query, p.name) >= 0.6)
      .slice(0, 5)
      .map((p) => p.name)
    const c = await this.api<{ tracks?: { items?: Track[] } }>(`/search?type=track&limit=5&q=${encodeURIComponent(query)}`)
    const catalog = (c.data?.tracks?.items ?? []).map((t) => `${t.name} - ${t.artists?.map((a) => a.name).join(', ')}`)
    return { liked, playlists, catalog }
  }

  private async device(): Promise<string | null | undefined> {
    const r = await this.api<{ devices?: { id: string; is_active: boolean; is_restricted?: boolean }[] }>('/me/player/devices')
    const ds = (r.data?.devices ?? []).filter((d) => !d.is_restricted)
    if (!ds.length) return null
    return ds.some((d) => d.is_active) ? undefined : ds[0].id // undefined = the active one
  }

  /**
   * Plays the best match: a playlist of yours by name, "liked songs", a liked track, then the catalog.
   * Returns ok:false with fallback set when no Spotify device is open.
   */
  async play(query: string, source: 'any' | 'liked' | 'playlist' | 'catalog' = 'any'): Promise<PlayResult & { uri?: string }> {
    const lib = source === 'catalog' ? { liked: [], playlists: [] } : await this.library()
    let body: Record<string, unknown> | null = null
    let label = ''
    let from = ''
    const q = query.trim()
    if (/^(my )?(liked|favou?rite|saved)( songs?| tracks?| music)?$/i.test(q) || (source === 'liked' && !q)) {
      const uris = lib.liked.slice(0, 100).map((t) => t.uri)
      if (uris.length) {
        body = { uris }
        label = 'your Liked Songs'
        from = 'liked'
      }
    }
    if (!body && source !== 'liked' && source !== 'catalog') {
      const best = lib.playlists.map((p) => ({ p, s: matchScore(q, p.name) })).sort((a, b) => b.s - a.s)[0]
      if (best && best.s >= 0.75) {
        body = { context_uri: best.p.uri }
        label = `playlist ${best.p.name}`
        from = 'playlist'
      }
    }
    if (!body && source !== 'playlist' && source !== 'catalog') {
      const best = lib.liked.map((t) => ({ t, s: matchScore(q, t.name, t.artists?.map((a) => a.name).join(' ')) })).sort((a, b) => b.s - a.s)[0]
      if (best && best.s >= 0.75) {
        body = { uris: [best.t.uri] }
        label = `${best.t.name} - ${best.t.artists?.map((a) => a.name).join(', ')}`
        from = 'liked'
      }
    }
    if (!body) {
      const c = await this.api<{ tracks?: { items?: Track[] }; playlists?: { items?: (Playlist | null)[] } }>(
        `/search?type=track,playlist&limit=3&q=${encodeURIComponent(q)}`
      )
      const t = c.data?.tracks?.items?.[0]
      const p = c.data?.playlists?.items?.find((x) => x)
      if (p && /\b(playlist|mix|hits|songs|lofi|lo-fi)\b/i.test(q)) {
        body = { context_uri: p.uri }
        label = `playlist ${p.name}`
      } else if (t) {
        body = { uris: [t.uri] }
        label = `${t.name} - ${t.artists?.map((a) => a.name).join(', ')}`
      }
      from = 'catalog'
    }
    if (!body) return { ok: false, error: `Nothing found on Spotify for "${q}"` }
    const dev = await this.device()
    const uri = String((body.context_uri as string) ?? (body.uris as string[])[0])
    if (dev === null) return { ok: false, error: 'no Spotify device is open', fallback: 'uri', uri, playing: label, source: from }
    const r = await this.api(`/me/player/play${dev ? `?device_id=${dev}` : ''}`, { method: 'PUT', body: JSON.stringify(body) })
    if (r.status >= 300) return { ok: false, error: playError(r), fallback: 'uri', uri, playing: label, source: from }
    return { ok: true, playing: label, source: from }
  }

  async queue(query: string): Promise<PlayResult> {
    const c = await this.api<{ tracks?: { items?: Track[] } }>(`/search?type=track&limit=1&q=${encodeURIComponent(query)}`)
    const t = c.data?.tracks?.items?.[0]
    if (!t) return { ok: false, error: `Nothing found for "${query}"` }
    const r = await this.api(`/me/player/queue?uri=${encodeURIComponent(t.uri)}`, { method: 'POST' })
    return r.status < 300 ? { ok: true, playing: `queued ${t.name}` } : { ok: false, error: playError(r) }
  }

  async control(action: string): Promise<Record<string, unknown> & { ok: boolean }> {
    if (action === 'now_playing') {
      const r = await this.api<{ is_playing?: boolean; item?: Track }>('/me/player/currently-playing')
      if (r.status === 204 || !r.data?.item) return { ok: true, playing: null, note: 'nothing is playing' }
      return { ok: true, playing: `${r.data.item.name} - ${r.data.item.artists?.map((a) => a.name).join(', ')}`, is_playing: r.data.is_playing }
    }
    const map: Record<string, [string, string]> = {
      pause: ['PUT', '/me/player/pause'],
      resume: ['PUT', '/me/player/play'],
      next: ['POST', '/me/player/next'],
      previous: ['POST', '/me/player/previous']
    }
    const m = map[action]
    if (!m) return { ok: false, error: `unknown action ${action}` }
    const r = await this.api(m[1], { method: m[0] })
    return r.status < 300 ? { ok: true, done: action } : { ok: false, error: playError(r) }
  }
}

function playError(r: { status: number; data: unknown }): string {
  const msg = (r.data as { error?: { message?: string; reason?: string } } | null)?.error
  if (r.status === 404) return 'no active Spotify device (open Spotify on this PC or phone)'
  if (r.status === 403) return `Spotify refused (${msg?.reason ?? msg?.message ?? 'Premium is required for playback control'})`
  return `Spotify ${r.status}: ${msg?.message ?? 'error'}`
}
