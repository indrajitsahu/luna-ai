import { useEffect, useState } from 'react'
import type { LunaSettings } from '@shared/types'
import { btn } from './ui'

const REDIRECT = 'http://127.0.0.1:43821/callback'

/** Spotify connect: the user's own app Client ID + OAuth PKCE (no secret, no pasted tokens). */
export function SpotifyCard({ s, patch }: { s: LunaSettings; patch: (p: Partial<LunaSettings>) => void }): React.JSX.Element {
  const [id, setId] = useState(s.spotifyClientId)
  const [st, setSt] = useState<{ connected: boolean; user?: string; error?: string } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => setId(s.spotifyClientId), [s.spotifyClientId])
  useEffect(() => {
    void window.luna.spotifyStatus().then(setSt)
  }, [s.hasSpotifyToken])

  const connect = async (): Promise<void> => {
    if (id.trim() !== s.spotifyClientId) patch({ spotifyClientId: id.trim() })
    setBusy(true)
    setSt((v) => ({ connected: false, ...v, error: undefined }))
    await new Promise((r) => setTimeout(r, 150))
    const r = await window.luna.spotifyConnect()
    setBusy(false)
    setSt(r.ok ? { connected: true, user: r.user } : { connected: false, error: r.error })
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="text-xs text-zinc-400">Spotify</div>
        <div className={`text-[11px] ${st?.connected ? 'text-emerald-300' : 'text-zinc-500'}`}>
          {st?.connected ? `Connected${st.user ? ` as ${st.user}` : ''}` : 'Not connected'}
        </div>
      </div>
      <input
        value={id}
        onChange={(e) => setId(e.target.value)}
        onBlur={() => id.trim() !== s.spotifyClientId && patch({ spotifyClientId: id.trim() })}
        placeholder="Spotify Client ID"
        spellCheck={false}
        className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 font-mono text-xs outline-none focus:border-luna/50"
      />
      <div className="flex items-center gap-2">
        {st?.connected ? (
          <button className={btn} onClick={() => void window.luna.spotifyDisconnect().then(() => setSt({ connected: false }))}>
            Disconnect
          </button>
        ) : (
          <button className={btn} disabled={busy || !id.trim()} onClick={() => void connect()}>
            {busy ? 'Waiting for Spotify login...' : 'Connect Spotify'}
          </button>
        )}
        {st?.error && <span className="min-w-0 flex-1 break-words text-[11px] text-amber-300">{st.error}</span>}
      </div>
      <div className="text-[11px] leading-snug text-zinc-500">
        Create an app at developer.spotify.com, add the redirect URI <span className="select-all font-mono text-zinc-400">{REDIRECT}</span>, tick Web API, and paste its Client ID. Luna then plays your Liked Songs, playlists and any song directly (playback control needs Spotify Premium). Tokens are stored encrypted on this PC.
      </div>
    </div>
  )
}
