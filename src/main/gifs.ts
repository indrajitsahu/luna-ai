// GIF packs: scans the bundled folder plus the user's folder and serves single files
// on demand through luna-gif:// (the pet loads only the one it is showing).
import { app, ipcMain, protocol } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { gifMood, type GifInfo } from '../shared/gifs'

const EXT = /\.(gif|webp)$/i

export function gifDirs(userDir: string): string[] {
  const bundled = app.isPackaged ? path.join(process.resourcesPath, 'gifs') : path.join(app.getAppPath(), 'assets', 'gifs')
  const user = userDir.trim() || path.join(os.homedir(), 'Luna', 'gifs')
  return [...new Set([bundled, user].map((d) => path.resolve(d)))]
}

function scan(dir: string, depth = 2): string[] {
  let out: string[] = []
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of entries) {
    const p = path.join(dir, e.name)
    if (e.isDirectory() && depth > 0) out = out.concat(scan(p, depth - 1))
    else if (e.isFile() && EXT.test(e.name)) out.push(p)
  }
  return out
}

export function listGifs(userDir: string): GifInfo[] {
  return gifDirs(userDir).flatMap((d) =>
    scan(d).map((file) => ({ name: path.basename(file), mood: gifMood(path.basename(file)), url: `luna-gif://f/${encodeURIComponent(file)}` }))
  )
}

/**
 * Many sticker GIFs carry a finite loop count (play once or 3x, then stop on the last frame, which
 * looks frozen). Rewrite it to "loop forever": patch the NETSCAPE2.0 / WebP ANIM count, or insert the
 * NETSCAPE block when a GIF has none (no block = play once).
 */
export function loopForever(src: Uint8Array): Uint8Array {
  const b = Buffer.from(src)
  const isGif = b.subarray(0, 3).toString('latin1') === 'GIF'
  if (isGif) {
    const i = b.indexOf('NETSCAPE2.0', 0, 'latin1')
    if (i >= 0) {
      if (b[i + 11] === 3 && b[i + 12] === 1) b.writeUInt16LE(0, i + 13)
      return b
    }
    // header (6) + logical screen descriptor (7) + global colour table, then the app extension
    const flags = b[10]
    const at = 13 + (flags & 0x80 ? 3 * (1 << ((flags & 7) + 1)) : 0)
    const ext = Buffer.from([0x21, 0xff, 0x0b, ...Buffer.from('NETSCAPE2.0', 'latin1'), 0x03, 0x01, 0x00, 0x00, 0x00])
    return Buffer.concat([b.subarray(0, at), ext, b.subarray(at)])
  }
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') {
    const i = b.indexOf('ANIM', 12, 'latin1')
    if (i >= 0) b.writeUInt16LE(0, i + 8 + 4) // chunk header (8) + background colour (4)
  }
  return b
}

export function initGifs(userDir: () => string): void {
  protocol.handle('luna-gif', (req) => {
    const file = path.resolve(decodeURIComponent(new URL(req.url).pathname.replace(/^\/+/, '')))
    const ok = EXT.test(file) && gifDirs(userDir()).some((d) => file.startsWith(d + path.sep)) && fs.existsSync(file)
    if (!ok) return new Response('not found', { status: 404 })
    const body = loopForever(fs.readFileSync(file))
    return new Response(body as Uint8Array<ArrayBuffer>, { headers: { 'Content-Type': file.toLowerCase().endsWith('.webp') ? 'image/webp' : 'image/gif', 'Cache-Control': 'no-store' } })
  })
  ipcMain.handle('gifs:list', () => listGifs(userDir()))
}
