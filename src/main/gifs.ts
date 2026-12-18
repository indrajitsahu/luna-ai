// GIF packs: scans the bundled folder plus the user's folder and serves single files
// on demand through luna-gif:// (the pet loads only the one it is showing).
import { app, ipcMain, net, protocol } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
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

export function initGifs(userDir: () => string): void {
  protocol.handle('luna-gif', (req) => {
    const file = path.resolve(decodeURIComponent(new URL(req.url).pathname.replace(/^\/+/, '')))
    const ok = EXT.test(file) && gifDirs(userDir()).some((d) => file.startsWith(d + path.sep)) && fs.existsSync(file)
    return ok ? net.fetch(pathToFileURL(file).toString()) : new Response('not found', { status: 404 })
  })
  ipcMain.handle('gifs:list', () => listGifs(userDir()))
}
