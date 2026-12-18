// Pure helpers for the Docs tab (no Electron imports, unit-tested).
import fs from 'node:fs'
import path from 'node:path'
import type { DocFile } from '../shared/types'

export const EXT = /\.(md|markdown|txt|html?)$/i

export function inside(dir: string, p: string): string | null {
  const full = path.resolve(dir, p)
  return full === dir || full.startsWith(dir + path.sep) ? full : null
}

export function listDocs(dir: string, depth = 2): DocFile[] {
  const out: DocFile[] = []
  const walk = (d: string, level: number): void => {
    let entries: fs.Dirent[] = []
    try {
      entries = fs.readdirSync(d, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue
      const full = path.join(d, e.name)
      if (e.isDirectory() && level < depth) walk(full, level + 1)
      else if (e.isFile() && EXT.test(e.name)) {
        const st = fs.statSync(full)
        out.push({ name: path.relative(dir, full).replace(/\\/g, '/'), path: full, size: st.size, mtime: st.mtimeMs })
      }
    }
  }
  walk(dir, 0)
  return out.sort((a, b) => b.mtime - a.mtime)
}

export function slugTitle(title: string): string {
  return (
    title
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'untitled'
  )
}
