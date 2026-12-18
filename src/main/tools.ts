import { app, clipboard, shell } from 'electron'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { gateTool, normalize } from '../tools/safetyGate'
import { getWeather } from '../tools/weather'
import type { ChatFn } from '../ai/textBrain'
import { interviewPrompt, interviewScoringPrompt } from '../ai/prompts'
import type { MemoryStore } from '../memory/store'
import type { DocPayload, PendingConfirmation, ToolResult } from '../shared/types'
import type { SpotifyClient } from './spotify'

export type ToolHandler = (args: Record<string, unknown>) => Promise<ToolResult>

export interface ToolHostDeps {
  memory: MemoryStore
  chat: ChatFn
  homeCity: () => string
  spotify: SpotifyClient
  showDoc: (d: DocPayload) => void
  notifyChat: (text: string) => void
  notifyVoice: (text: string) => void
  onConfirmations: (list: PendingConfirmation[]) => void
  onState?: () => void
}

interface Pending extends PendingConfirmation {
  args: Record<string, unknown>
  waiter?: (approved: boolean) => void
}

const KNOWN_SITES: Record<string, string> = {
  youtube: 'https://www.youtube.com',
  instagram: 'https://www.instagram.com',
  spotify: 'https://open.spotify.com',
  github: 'https://github.com',
  gmail: 'https://mail.google.com',
  'google drive': 'https://drive.google.com',
  drive: 'https://drive.google.com',
  google: 'https://www.google.com',
  linkedin: 'https://www.linkedin.com',
  twitter: 'https://x.com',
  x: 'https://x.com',
  whatsapp: 'https://web.whatsapp.com',
  chatgpt: 'https://chatgpt.com',
  netflix: 'https://www.netflix.com',
  maps: 'https://maps.google.com',
  calendar: 'https://calendar.google.com',
  leetcode: 'https://leetcode.com',
  stackoverflow: 'https://stackoverflow.com'
}

// Fixed launchers for common system apps; everything else must be a Start Menu shortcut.
const SYSTEM_APPS: Record<string, string> = {
  notepad: 'notepad.exe',
  calculator: 'calc.exe',
  calc: 'calc.exe',
  paint: 'mspaint.exe',
  explorer: 'explorer.exe',
  'file explorer': 'explorer.exe',
  terminal: 'wt.exe',
  'windows terminal': 'wt.exe',
  'task manager': 'taskmgr.exe',
  'snipping tool': 'snippingtool.exe',
  settings: 'ms-settings:',
  spotify: 'spotify:',
  store: 'ms-windows-store:'
}

// Documents/Luna by default. If Windows blocks it (Controlled Folder Access), fall back to ~/Luna.
let workspaceCache = ''
export function workspaceDir(): string {
  if (workspaceCache) return workspaceCache
  const preferred = path.join(app.getPath('documents'), 'Luna')
  try {
    fs.mkdirSync(preferred, { recursive: true })
    // probe real writability (Controlled Folder Access can allow the folder but block writes inside it)
    const probe = path.join(preferred, `.luna-probe-${process.pid}`)
    fs.mkdirSync(probe)
    fs.rmdirSync(probe)
    workspaceCache = preferred
  } catch (e) {
    const fallback = path.join(app.getPath('home'), 'Luna')
    console.log(`[luna] cannot use ${preferred} (${(e as Error).message}); using ${fallback}`)
    workspaceCache = fallback
  }
  return workspaceCache
}

export function ensureWorkspace(sub = ''): string {
  const dir = path.join(workspaceDir(), sub)
  try {
    fs.mkdirSync(dir, { recursive: true })
  } catch (e) {
    console.log('[luna] cannot create workspace folder:', (e as Error).message)
  }
  return dir
}

const truncate = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}\n...[truncated ${s.length - n} chars]` : s)

function resolveDir(dir: string): string {
  const d = dir.trim().toLowerCase()
  const map: Record<string, string> = {
    desktop: app.getPath('desktop'),
    documents: app.getPath('documents'),
    downloads: app.getPath('downloads'),
    home: app.getPath('home'),
    workspace: workspaceDir(),
    luna: workspaceDir()
  }
  return map[d] ?? normalize(dir.replace(/^~(?=[\\/]|$)/, app.getPath('home')))
}

function safeDocName(name: string): { file: string; kind: DocPayload['kind'] } {
  const base = path.basename(name.replace(/[<>:"|?*\x00-\x1f]/g, '_')).trim() || 'note.md'
  const ext = path.extname(base).toLowerCase()
  if (ext === '.txt') return { file: base, kind: 'txt' }
  if (ext === '.html' || ext === '.htm') return { file: base, kind: 'html' }
  if (ext === '.md') return { file: base, kind: 'md' }
  return { file: `${base}.md`, kind: 'md' }
}

function walkShortcuts(dir: string, out: string[], depth = 0): void {
  if (depth > 3) return
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walkShortcuts(p, out, depth + 1)
    else if (/\.(lnk|url)$/i.test(e.name)) out.push(p)
  }
}

export function findStartMenuApp(name: string): string | null {
  const roots = [
    path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'Microsoft\\Windows\\Start Menu\\Programs'),
    path.join(app.getPath('appData'), 'Microsoft\\Windows\\Start Menu\\Programs')
  ]
  const all: string[] = []
  for (const r of roots) walkShortcuts(r, all)
  const want = name.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (!want) return null
  const scored = all
    .map((p) => {
      const n = path.basename(p).replace(/\.(lnk|url)$/i, '').toLowerCase().replace(/[^a-z0-9]/g, '')
      if (/uninstall|readme|help|website|documentation/.test(n)) return null
      const score = n === want ? 0 : n.startsWith(want) ? 1 : n.includes(want) ? 2 : -1
      return score < 0 ? null : { p, score, len: n.length }
    })
    .filter((x): x is { p: string; score: number; len: number } => !!x)
    .sort((a, b) => a.score - b.score || a.len - b.len)
  return scored[0]?.p ?? null
}

export class ToolHost {
  readonly extra: Record<string, ToolHandler> = {}
  readonly localTools = new Set(['set_pet_mood', 'start_alexa_bridge', 'end_alexa_bridge'])
  interview: { topic: string; difficulty: string; start: number } | null = null
  private pending = new Map<string, Pending>()

  constructor(private deps: ToolHostDeps) {
    ensureWorkspace()
  }

  pendingList(): PendingConfirmation[] {
    return [...this.pending.values()].map(({ args: _a, waiter: _w, ...p }) => p)
  }

  clearPending(): void {
    for (const p of this.pending.values()) p.waiter?.(false)
    this.pending.clear()
    this.deps.onConfirmations([])
  }

  async run(name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
    if (name === 'confirm_action') return this.resolve(String(args.id ?? ''), args.approved === true, 'voice')
    // resolve aliases like ~ or 'desktop' before the gate sees the path
    for (const k of ['path', 'dir']) if (typeof args[k] === 'string' && args[k]) args = { ...args, [k]: resolveDir(String(args[k])) }
    const decision = gateTool(name, args, workspaceDir())
    if (decision.action === 'block') return { ok: false, blocked: true, reason: decision.reason }
    if (decision.action === 'confirm') {
      const id = randomUUID().slice(0, 8)
      const p: Pending = { id, tool: name, args, summary: summarize(name, args), reason: decision.reason, created: Date.now() }
      this.pending.set(id, p)
      this.deps.onConfirmations(this.pendingList())
      setTimeout(() => {
        if (this.pending.delete(id)) this.deps.onConfirmations(this.pendingList())
      }, 120_000)
      return {
        ok: false,
        status: 'pending_confirmation',
        id,
        summary: p.summary,
        reason: decision.reason,
        instruction: `Ask the user to confirm: "${p.summary}". Only after an explicit yes call confirm_action with id "${id}" and approved=true. The user can also click Approve in the workspace.`
      }
    }
    try {
      return await this.execute(name, args)
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  }

  /** Ask the user (toast or voice) and wait for the answer; used by long-running jobs like the agent. */
  requestConfirmation(tool: string, summary: string, reason: string, timeoutMs = 120_000): Promise<boolean> {
    return new Promise((resolve) => {
      const id = randomUUID().slice(0, 8)
      this.pending.set(id, { id, tool, args: {}, summary, reason, created: Date.now(), waiter: resolve })
      this.deps.onConfirmations(this.pendingList())
      this.deps.notifyVoice(`[System] Confirmation needed: "${summary}" (${reason}). Ask the user; on an explicit yes call confirm_action with id "${id}" and approved=true, on no approved=false.`)
      setTimeout(() => {
        if (this.pending.delete(id)) {
          this.deps.onConfirmations(this.pendingList())
          resolve(false)
        }
      }, timeoutMs)
    })
  }

  /** Approve/reject a pending action (voice via confirm_action, or the workspace button). */
  async resolve(id: string, approved: boolean, via: 'voice' | 'ui'): Promise<ToolResult> {
    const p = this.pending.get(id)
    if (!p) return { ok: false, error: `no pending action with id ${id}` }
    this.pending.delete(id)
    this.deps.onConfirmations(this.pendingList())
    if (p.waiter) {
      p.waiter(approved)
      return { ok: true, status: approved ? 'approved' : 'rejected' }
    }
    if (!approved) {
      if (via === 'ui') this.deps.notifyVoice(`[System] The user rejected the pending action: ${p.summary}.`)
      return { ok: true, status: 'rejected' }
    }
    let result: ToolResult
    try {
      result = await this.execute(p.tool, p.args)
    } catch (e) {
      result = { ok: false, error: (e as Error).message }
    }
    if (via === 'ui') {
      const msg = `Approved: ${p.summary} -> ${result.ok ? 'done' : `failed: ${String(result.error ?? '')}`}`
      this.deps.notifyChat(msg)
      this.deps.notifyVoice(`[System] The user approved "${p.summary}" with a click. Result: ${JSON.stringify(result).slice(0, 1500)}`)
    }
    return result
  }

  private async execute(name: string, a: Record<string, unknown>): Promise<ToolResult> {
    const s = (k: string): string => String(a[k] ?? '').trim()
    if (this.extra[name]) return this.extra[name](a)
    switch (name) {
      case 'set_pet_mood':
      case 'start_alexa_bridge':
      case 'end_alexa_bridge':
        return { ok: true }

      case 'get_weather': {
        const city = s('city') || this.deps.homeCity()
        if (!city) return { ok: false, error: 'No home city configured. Ask the user which city, then call again with it.' }
        return await getWeather(city)
      }

      case 'open_url': {
        let url = s('url')
        const known = KNOWN_SITES[url.toLowerCase()]
        if (known) url = known
        else if (!/^[a-z]+:/i.test(url)) url = `https://${url}`
        const g = gateTool('open_url', { url }, workspaceDir())
        if (g.action !== 'allow') return { ok: false, blocked: true, reason: (g as { reason: string }).reason }
        await shell.openExternal(url)
        return { ok: true, opened: url }
      }

      case 'open_app': {
        const n = s('name').toLowerCase()
        const sys = SYSTEM_APPS[n]
        if (sys) {
          if (sys.endsWith(':')) await shell.openExternal(sys)
          else execFile(sys, [], { windowsHide: false }).unref()
          return { ok: true, launched: n }
        }
        const lnk = findStartMenuApp(n)
        if (!lnk) return { ok: false, error: `No installed app found matching "${n}"` }
        const err = await shell.openPath(lnk)
        return err ? { ok: false, error: err } : { ok: true, launched: path.basename(lnk).replace(/\.(lnk|url)$/i, '') }
      }

      case 'play_spotify':
        return this.playSpotify(s('query'), s('source'))
      case 'spotify_control':
        if (!this.deps.spotify.connected) return { ok: false, error: 'Spotify is not connected. Connect it in Settings > Integrations.' }
        return this.deps.spotify.control(s('action'))
      case 'spotify_queue':
        if (!this.deps.spotify.connected) return { ok: false, error: 'Spotify is not connected. Connect it in Settings > Integrations.' }
        return { ...(await this.deps.spotify.queue(s('query'))) }
      case 'spotify_search':
        if (!this.deps.spotify.connected) return { ok: false, error: 'Spotify is not connected. Connect it in Settings > Integrations.' }
        return { ok: true, ...(await this.deps.spotify.search(s('query'))) }

      case 'read_clipboard': {
        const text = await clipboard.readText()
        return text ? { ok: true, text: truncate(text, 8000) } : { ok: true, text: '', note: 'clipboard has no text' }
      }

      case 'list_files': {
        const dir = resolveDir(s('dir'))
        const entries = fs.readdirSync(dir, { withFileTypes: true }).slice(0, 200)
        return {
          ok: true,
          dir,
          entries: entries.map((e) => {
            let size: number | undefined
            if (e.isFile()) {
              try {
                size = fs.statSync(path.join(dir, e.name)).size
              } catch {
                size = undefined
              }
            }
            return { name: e.name, dir: e.isDirectory(), size }
          })
        }
      }

      case 'read_file': {
        const p = resolveDir(s('path'))
        const st = fs.statSync(p)
        if (!st.isFile()) return { ok: false, error: 'not a file' }
        if (st.size > 200 * 1024) return { ok: false, error: `file is ${Math.round(st.size / 1024)} KB, limit 200 KB` }
        const buf = fs.readFileSync(p)
        if (buf.subarray(0, 4096).includes(0)) return { ok: false, error: 'binary file' }
        return { ok: true, path: p, content: buf.toString('utf8') }
      }

      case 'write_workspace_doc': {
        const { file, kind } = safeDocName(s('filename'))
        const full = path.join(ensureWorkspace(), file)
        const content = String(a.content ?? '')
        fs.writeFileSync(full, content, 'utf8')
        this.deps.showDoc({ path: full, content, kind })
        return { ok: true, path: full }
      }

      case 'generate_document': {
        const { file, kind } = safeDocName(s('filename'))
        const request = s('request')
        void this.generateDoc(request, file, kind)
        return { ok: true, status: 'writing in the background; it will open in the workspace when ready', file }
      }

      case 'write_file': {
        const p = normalize(s('path'))
        fs.mkdirSync(path.dirname(p), { recursive: true })
        fs.writeFileSync(p, String(a.content ?? ''), 'utf8')
        return { ok: true, path: p }
      }

      case 'delete_file': {
        const p = normalize(s('path'))
        if (!fs.statSync(p).isFile()) return { ok: false, error: 'only single files can be deleted' }
        await shell.trashItem(p)
        return { ok: true, trashed: p, note: 'moved to the Recycle Bin' }
      }

      case 'run_command':
        return await runPowerShell(s('command'), s('cwd') || workspaceDir())

      case 'remember_fact': {
        const m = this.deps.memory.addMemory(s('category') || 'other', s('content'))
        return { ok: true, id: m.id }
      }

      case 'start_mock_interview': {
        const topic = s('topic') || 'software engineering'
        const difficulty = s('difficulty') || 'medium'
        this.interview = { topic, difficulty, start: Date.now() }
        this.deps.onState?.()
        return { ok: true, instruction: interviewPrompt(topic, difficulty) }
      }

      case 'end_mock_interview': {
        const iv = this.interview
        if (!iv) return { ok: false, error: 'no interview in progress' }
        this.interview = null
        this.deps.onState?.()
        void this.scoreInterview(iv)
        return { ok: true, status: 'scoring in the background; feedback will open in the workspace' }
      }
    }
    return { ok: false, error: `unknown tool ${name}` }
  }

  private async playSpotify(query: string, source: string): Promise<ToolResult> {
    const sp = this.deps.spotify
    if (sp.connected) {
      try {
        const src = (['liked', 'playlist', 'catalog'].includes(source) ? source : 'any') as 'any' | 'liked' | 'playlist' | 'catalog'
        const r = await sp.play(query, src)
        if (r.ok) return { ok: true, playing: r.playing, from: r.source }
        if (r.fallback === 'uri' && r.uri) {
          // no open Spotify device: launch the app on the exact item
          await shell.openExternal(r.uri)
          return { ok: true, opened: r.playing, note: `${r.error}; opened it in the Spotify app, the user may need to press play` }
        }
        if (r.error && !r.fallback) return { ok: false, error: r.error }
      } catch (e) {
        console.warn('[spotify]', (e as Error).message)
      }
    }
    await shell.openExternal(`spotify:search:${encodeURIComponent(query)}`)
    return { ok: true, opened: 'Spotify search', note: 'Spotify opened on the search; the user may need to press play' }
  }

  private async generateDoc(request: string, file: string, kind: DocPayload['kind']): Promise<void> {
    try {
      const format = kind === 'html' ? 'a complete standalone HTML document' : kind === 'txt' ? 'plain text' : 'clean GitHub-flavored Markdown'
      const content = await this.deps.chat(
        [
          { role: 'system', content: `You write thorough, accurate, well-structured documents. Output only ${format}, no preamble.` },
          { role: 'user', content: request }
        ],
        { temperature: 0.4, timeoutMs: 180_000 }
      )
      const clean = content.replace(/^```(?:markdown|md|html)?\s*\n([\s\S]*?)\n```\s*$/i, '$1')
      const full = path.join(ensureWorkspace(), file)
      fs.writeFileSync(full, clean, 'utf8')
      this.deps.showDoc({ path: full, content: clean, kind })
      this.deps.notifyChat(`Document ready: ${file}`)
      this.deps.notifyVoice(`[System] The document ${file} is ready and open in the workspace. Tell the user in one short sentence.`)
    } catch (e) {
      this.deps.notifyChat(`Document failed: ${(e as Error).message}`)
      this.deps.notifyVoice(`[System] Writing ${file} failed: ${(e as Error).message}. Tell the user briefly.`)
    }
  }

  private async scoreInterview(iv: { topic: string; difficulty: string; start: number }): Promise<void> {
    try {
      const turns = this.deps.memory.turnsSince(iv.start - 1)
      const transcript = turns.map((t) => `${t.role === 'user' ? 'Candidate' : 'Interviewer'}: ${t.text}`).join('\n')
      const md = await this.deps.chat(
        [{ role: 'user', content: interviewScoringPrompt(iv.topic, iv.difficulty, transcript || '(empty)') }],
        { temperature: 0.3, timeoutMs: 180_000 }
      )
      const dir = ensureWorkspace('interviews')
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')
      const full = path.join(dir, `${stamp}-${iv.topic.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.md`)
      fs.writeFileSync(full, md, 'utf8')
      this.deps.showDoc({ path: full, content: md, kind: 'md' })
      this.deps.notifyChat('Interview feedback is ready in the workspace.')
      this.deps.notifyVoice('[System] Interview feedback is ready in the workspace. Mention it in one sentence.')
    } catch (e) {
      this.deps.notifyChat(`Interview scoring failed: ${(e as Error).message}`)
    }
  }
}

function summarize(name: string, a: Record<string, unknown>): string {
  switch (name) {
    case 'run_command':
      return `Run command: ${String(a.command).slice(0, 200)}`
    case 'write_file':
      return `Write file ${String(a.path)}`
    case 'delete_file':
      return `Delete ${String(a.path)} (to Recycle Bin)`
    default:
      return `${name} ${JSON.stringify(a).slice(0, 200)}`
  }
}

function runPowerShell(command: string, cwd: string): Promise<ToolResult> {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command],
      { cwd: fs.existsSync(cwd) ? cwd : workspaceDir(), timeout: 30_000, maxBuffer: 2 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          exitCode: err && 'code' in err ? (err as { code?: number }).code : 0,
          stdout: truncate(String(stdout), 4000),
          stderr: truncate(String(stderr), 2000)
        })
      }
    )
  })
}
