// Docs tab backend: lists, reads, edits and creates text documents inside the Luna workspace.
import { ipcMain, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { ensureWorkspace } from './tools'
import { EXT, inside, listDocs, slugTitle } from './docFiles'

export function initDocs(send: (channel: string, ...args: unknown[]) => void): void {
  const dir = (): string => ensureWorkspace()
  let timer: NodeJS.Timeout | null = null
  try {
    fs.watch(dir(), { recursive: true }, (_ev, name) => {
      if (name && !EXT.test(String(name))) return
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => send('docs:changed'), 250)
    })
  } catch (e) {
    console.log('[luna] docs watcher unavailable:', (e as Error).message)
  }

  ipcMain.handle('docs:list', () => ({ dir: dir(), files: listDocs(dir()) }))
  ipcMain.handle('docs:read', (_e, p: string) => {
    const full = inside(dir(), String(p))
    if (!full) return { ok: false, error: 'outside the workspace' }
    try {
      return { ok: true, path: full, content: fs.readFileSync(full, 'utf8') }
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  })
  ipcMain.handle('docs:save', (_e, p: string, content: string) => {
    const full = inside(dir(), String(p))
    if (!full || !EXT.test(full)) return { ok: false, error: 'only text documents inside the workspace can be edited here' }
    try {
      fs.writeFileSync(full, String(content), 'utf8')
      send('docs:changed')
      return { ok: true, path: full }
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  })
  ipcMain.handle('docs:create', (_e, title: string) => {
    const base = slugTitle(String(title))
    let name = `${base}.md`
    for (let i = 2; fs.existsSync(path.join(dir(), name)); i++) name = `${base}-${i}.md`
    const full = path.join(dir(), name)
    try {
      fs.writeFileSync(full, `# ${String(title).trim() || 'Untitled'}\n\n`, 'utf8')
      send('docs:changed')
      return { ok: true, path: full, name }
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  })
  ipcMain.on('docs:open-folder', () => void shell.openPath(dir()))
}
