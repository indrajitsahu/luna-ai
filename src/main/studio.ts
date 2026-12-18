// 3D Studio: diagram state lives here (main), the Studio window only renders and edits it.
import { app, BrowserWindow, ipcMain } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { ensureWorkspace, type ToolHost } from './tools'
import type { Diagram, DiagramNode, NodeType } from '../shared/types'
import type { HandCommand } from '../shared/handCommands'

export const NODE_COLORS: Record<NodeType, string> = {
  Service: '#5ae8ff',
  Database: '#a78bfa',
  Cache: '#f472b6',
  Queue: '#fbbf24',
  Client: '#34d399',
  'AI Agent': '#ff8a3d'
}
const TYPES = Object.keys(NODE_COLORS) as NodeType[]

export type HandMode = 'off' | 'studio' | 'pet'

export interface StudioDeps {
  tools: ToolHost
  send: (channel: string, ...args: unknown[]) => void
  loadView: (win: BrowserWindow, view: string) => void
  webPreferences: Electron.WebPreferences
  attachKillSwitch: (win: BrowserWindow) => void
  onKill: (h: () => void) => void
  register: (win: BrowserWindow) => void
}

export function toMermaid(d: Diagram): string {
  const id = (n: DiagramNode): string => `n_${n.id.replace(/[^a-z0-9]/gi, '')}`
  const esc = (s: string): string => s.replace(/"/g, "'")
  const shape = (n: DiagramNode): string => {
    const l = `"${esc(n.label)}"`
    switch (n.type) {
      case 'Database':
        return `[(${l})]`
      case 'Cache':
        return `{{${l}}}`
      case 'Queue':
        return `[[${l}]]`
      case 'Client':
        return `([${l}])`
      case 'AI Agent':
        return `>${l}]`
      default:
        return `[${l}]`
    }
  }
  const byId = new Map(d.nodes.map((n) => [n.id, n]))
  const lines = ['graph LR']
  for (const n of d.nodes) lines.push(`  ${id(n)}${shape(n)}`)
  for (const e of d.edges) {
    const a = byId.get(e.from)
    const b = byId.get(e.to)
    if (a && b) lines.push(`  ${id(a)} -->${e.label ? `|${esc(e.label)}|` : ''} ${id(b)}`)
  }
  return lines.join('\n') + '\n'
}

export function findNode(d: Diagram, ref: string): DiagramNode | undefined {
  const r = ref.trim().toLowerCase()
  return (
    d.nodes.find((n) => n.id === ref) ??
    d.nodes.find((n) => n.label.toLowerCase() === r) ??
    d.nodes.find((n) => n.label.toLowerCase().includes(r) || r.includes(n.label.toLowerCase()))
  )
}

export function nextPosition(i: number): { x: number; y: number; z: number } {
  const cols = 4
  return { x: ((i % cols) - (cols - 1) / 2) * 2.8, y: 2 - Math.floor(i / cols) * 2.4, z: 0 }
}

export function initStudio(deps: StudioDeps): { handMode: () => HandMode; setHandMode: (m: HandMode) => void; handCommand: (c: HandCommand) => { ok: boolean } & Record<string, unknown> } {
  const file = path.join(app.getPath('userData'), 'luna-diagram.json')
  let diagram: Diagram = { nodes: [], edges: [] }
  try {
    diagram = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    // first run
  }
  let win: BrowserWindow | null = null
  let handMode: HandMode = 'off'
  let handPaused = false
  let focus: { point: { x: number; y: number; z: number } | null; touched: string[]; at: number } = { point: null, touched: [], at: 0 }

  const changed = (): void => {
    try {
      fs.writeFileSync(file, JSON.stringify(diagram))
    } catch {
      // non-fatal
    }
    win?.webContents.send('studio:diagram', diagram)
  }

  const setHandPaused = (p: boolean): void => {
    handPaused = p
    deps.send('studio:hand-paused', p)
  }

  const setHandMode = (m: HandMode): void => {
    handMode = m
    if (m === 'off' && handPaused) setHandPaused(false)
    deps.send('studio:hand-mode', m)
  }

  const handCommand = (c: HandCommand): { ok: boolean } & Record<string, unknown> => {
    if (c === 'start') {
      open()
      setHandPaused(false)
      if (handMode !== 'studio') setHandMode('studio')
      return { ok: true, state: 'tracking', note: 'Camera on, processed locally. Say "wait" to freeze, "stop" to turn the camera off.' }
    }
    if (handMode === 'off') return { ok: true, state: 'off', note: 'Hand tracking is already off.' }
    if (c === 'pause') setHandPaused(true)
    else if (c === 'resume') setHandPaused(false)
    else setHandMode('off')
    return { ok: true, state: c === 'stop' ? 'off (camera released)' : c === 'pause' ? 'paused (diagram stays open)' : 'tracking' }
  }

  function open(): BrowserWindow {
    if (win && !win.isDestroyed()) {
      win.show()
      return win
    }
    win = new BrowserWindow({
      width: 1100,
      height: 720,
      minWidth: 700,
      minHeight: 480,
      frame: false,
      backgroundColor: '#08080B',
      title: 'Luna Studio',
      show: false,
      webPreferences: deps.webPreferences
    })
    deps.register(win)
    deps.attachKillSwitch(win)
    win.once('ready-to-show', () => win?.show())
    win.on('closed', () => {
      win = null
      if (handMode === 'studio') setHandMode('off')
    })
    deps.loadView(win, 'studio')
    return win
  }

  const addNode = (label: string, type: string, color?: string, at?: { x: number; y: number; z: number } | null): DiagramNode => {
    const t = TYPES.find((x) => x.toLowerCase() === type.toLowerCase()) ?? 'Service'
    const node: DiagramNode = {
      id: randomUUID().slice(0, 6),
      label: label.trim().slice(0, 40) || t,
      type: t,
      color: /^#[0-9a-f]{3,8}$|^[a-z]+$/i.test(color ?? '') ? color! : NODE_COLORS[t],
      ...(at ?? nextPosition(diagram.nodes.length))
    }
    diagram.nodes.push(node)
    changed()
    return node
  }

  const connect = (from: string, to: string, label?: string): { ok: boolean; error?: string; id?: string } => {
    const a = findNode(diagram, from)
    const b = findNode(diagram, to)
    if (!a || !b) return { ok: false, error: `node not found: ${!a ? from : to}` }
    if (a.id === b.id) return { ok: false, error: 'cannot connect a node to itself' }
    const existing = diagram.edges.find((e) => e.from === a.id && e.to === b.id)
    if (existing) return { ok: true, id: existing.id }
    const id = randomUUID().slice(0, 6)
    diagram.edges.push({ id, from: a.id, to: b.id, label: label?.slice(0, 30) || undefined })
    changed()
    return { ok: true, id }
  }

  const removeNode = (ref: string): boolean => {
    const n = findNode(diagram, ref)
    if (!n) return false
    diagram.nodes = diagram.nodes.filter((x) => x.id !== n.id)
    diagram.edges = diagram.edges.filter((e) => e.from !== n.id && e.to !== n.id)
    changed()
    return true
  }

  const exportDiagram = async (format: string, name?: string): Promise<Record<string, unknown> & { ok: boolean }> => {
    const dir = ensureWorkspace('diagrams')
    const base = (name || `diagram-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}`).replace(/[^a-z0-9_-]+/gi, '-')
    if (format === 'json') {
      const f = path.join(dir, `${base}.json`)
      fs.writeFileSync(f, JSON.stringify(diagram, null, 2))
      return { ok: true, path: f }
    }
    if (format === 'mermaid') {
      const f = path.join(dir, `${base}.mmd`)
      fs.writeFileSync(f, toMermaid(diagram))
      return { ok: true, path: f, mermaid: toMermaid(diagram) }
    }
    const w = open()
    if (w.webContents.isLoading()) await new Promise<void>((r) => w.webContents.once('did-finish-load', () => r()))
    await new Promise((r) => setTimeout(r, 600))
    const img = await w.webContents.capturePage()
    const f = path.join(dir, `${base}.png`)
    fs.writeFileSync(f, img.toPNG())
    return { ok: true, path: f }
  }

  const t = deps.tools.extra
  t.toggle_hand_tracking = async (a) => {
    const on = a.enabled !== false
    const mode: HandMode = on ? (a.mode === 'pet' ? 'pet' : 'studio') : 'off'
    if (mode === 'studio') open()
    setHandMode(mode)
    return {
      ok: true,
      mode,
      note: on ? 'Camera is on and processed locally. Say "stop hand tracking" or press Esc twice to turn it off.' : 'Camera off.'
    }
  }
  t.hand_tracking_control = async (a) => {
    const c = String(a.action ?? '') as HandCommand
    return ['start', 'pause', 'resume', 'stop'].includes(c) ? handCommand(c) : { ok: false, error: 'action must be start, pause, resume or stop' }
  }
  t.add_diagram_node = async (a) => {
    open()
    // "here" = where the hand cursor was in the last few seconds
    const here = a.here === true && focus.point && Date.now() - focus.at < 8000 ? focus.point : null
    const n = addNode(String(a.label ?? ''), String(a.type ?? 'Service'), a.color ? String(a.color) : undefined, here)
    return { ok: true, id: n.id, label: n.label, placed: here ? 'at your hand' : 'next free slot', total_nodes: diagram.nodes.length }
  }
  t.connect_diagram_nodes = async (a) => {
    open()
    // "connect these two" = the two nodes the user touched last (pinch, peace sign or click)
    const [p, q] = focus.touched.slice(-2)
    const from = String(a.from ?? '') || p || ''
    const to = String(a.to ?? '') || q || ''
    if (!from || !to) return { ok: false, error: 'Point at or pinch two nodes first, or name them.' }
    return connect(from, to, a.label ? String(a.label) : undefined)
  }
  t.remove_diagram_node = async (a) => ({ ok: removeNode(String(a.node ?? '')) })
  t.clear_diagram = async () => {
    diagram = { nodes: [], edges: [] }
    changed()
    return { ok: true }
  }
  t.export_diagram = (a) => exportDiagram(String(a.format ?? 'json'), a.name ? String(a.name) : undefined)

  ipcMain.handle('studio:get', () => diagram)
  ipcMain.on('studio:move', (_e, id: string, x: number, y: number, z: number) => {
    const n = diagram.nodes.find((k) => k.id === id)
    if (!n || ![x, y, z].every(Number.isFinite)) return
    Object.assign(n, { x, y, z })
    try {
      fs.writeFileSync(file, JSON.stringify(diagram))
    } catch {
      // non-fatal
    }
  })
  ipcMain.on('studio:add', (_e, label: string, type: string) => addNode(String(label), String(type)))
  ipcMain.on('studio:connect', (_e, from: string, to: string) => connect(String(from), String(to)))
  ipcMain.on('studio:remove', (_e, id: string) => removeNode(String(id)))
  ipcMain.handle('studio:export', (_e, format: string) => exportDiagram(String(format)))
  ipcMain.handle('studio:hand-mode:get', () => handMode)
  ipcMain.handle('studio:hand-paused:get', () => handPaused)
  ipcMain.on('studio:hand-paused:set', (_e, p: boolean) => handMode !== 'off' && setHandPaused(!!p))
  ipcMain.on('studio:hand-command', (_e, c: HandCommand) => {
    if (['start', 'pause', 'resume', 'stop'].includes(c)) handCommand(c)
  })
  ipcMain.on('studio:focus', (_e, point: { x: number; y: number; z: number } | null, touched: string[]) => {
    const ok = point && [point.x, point.y, point.z].every(Number.isFinite)
    focus = { point: ok ? { x: point.x, y: point.y, z: point.z } : focus.point, touched: (Array.isArray(touched) ? touched : []).map(String).slice(-4), at: ok ? Date.now() : focus.at }
  })
  ipcMain.on('studio:hand-mode:set', (_e, m: HandMode) => {
    if (m === 'studio') open()
    setHandMode(['off', 'studio', 'pet'].includes(m) ? m : 'off')
  })
  ipcMain.on('studio:close', () => win?.close())

  deps.onKill(() => setHandMode('off'))
  return { handMode: () => handMode, setHandMode, handCommand }
}
