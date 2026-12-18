// Phase 4 glue: screen reading/watching, recording, recording analysis and the computer-use agent.
import { BrowserWindow, desktopCapturer, ipcMain, protocol, screen, session } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { CaptureService, frameDiff, type Snapshot } from '../screen/captureService'
import { winInput } from '../agent/winInput'
import { ComputerUseLoop, PLANNER_SYSTEM, parsePlan, plannerUserText, type OverlayState } from '../agent/computerUseLoop'
import { checkAgentAction } from '../tools/safetyGate'
import { geminiGenerate } from '../ai/gemini'
import { routerChat, type RouterConfig } from '../ai/routerClient'
import { settings } from './settings'
import { ensureWorkspace, type ToolHost } from './tools'
import type { ScreenState } from '../shared/types'

export interface ScreenDeps {
  tools: ToolHost
  pet: () => BrowserWindow | null
  drawer: () => BrowserWindow | null
  send: (channel: string, ...args: unknown[]) => void
  chat: (from: 'system' | 'luna', text: string) => void
  notifyVoice: (text: string) => void
  loadView: (win: BrowserWindow, view: string) => void
  webPreferences: Electron.WebPreferences
  onKill: (h: () => void) => void
  setBusy: (source: string, busy: boolean) => void
  routerCfg: () => RouterConfig
  register: (win: BrowserWindow) => void
}

/** Vision call: Gemini (agentModel) when configured, otherwise the router's vision model. */
export async function visionAsk(system: string, text: string, jpegs: string[], json: boolean, routerCfg: () => RouterConfig): Promise<string> {
  const geminiKey = settings.getSecret('gemini')
  const useGemini = settings.data.agentPlanner === 'gemini' ? !!geminiKey : !settings.getSecret('router') && !!geminiKey
  if (useGemini) {
    return geminiGenerate(geminiKey, settings.data.agentModel, { system, text, images: jpegs.map((data) => ({ mime: 'image/jpeg', data })), json })
  }
  const cfg = { ...routerCfg(), model: settings.data.visionModel }
  if (!cfg.apiKey) throw new Error('No vision model configured: add a Gemini key or a FreeLLMAPI key in Settings')
  return routerChat(
    cfg,
    [
      { role: 'system', content: system },
      { role: 'user', content: [{ type: 'text', text }, ...jpegs.map((d) => ({ type: 'image_url' as const, image_url: { url: `data:image/jpeg;base64,${d}` } }))] }
    ],
    { json, temperature: 0.2, timeoutMs: 120_000 }
  )
}

export function initScreen(deps: ScreenDeps): void {
  const recDir = (): string => ensureWorkspace('recordings')
  let overlay: BrowserWindow | null = null
  let agent: ComputerUseLoop | null = null
  let agentTask = ''
  let rec: { file: string; fd: number; label: string; start: number; done?: () => void } | null = null
  let allowDisplayMedia = false

  const state = (): ScreenState => ({
    watching: capture.watching,
    recording: !!rec,
    recordingStart: rec?.start ?? 0,
    agent: agent?.running ? (agent.paused ? 'paused' : 'running') : 'idle',
    agentTask
  })
  const pushState = (): void => {
    deps.send('screen:state', state())
    deps.setBusy('screen', !!rec || capture.watching || !!agent?.running)
  }

  const hideForCapture = (): BrowserWindow[] => [deps.pet(), overlay].filter((w): w is BrowserWindow => !!w && !w.isDestroyed())

  const capture = new CaptureService({
    hideWindows: hideForCapture,
    privacyKeywords: () => settings.data.privacyKeywords,
    onFrame: (s: Snapshot) => deps.pet()?.webContents.send('screen:frame', s.jpeg),
    onShield: (reason) => deps.notifyVoice(`[System] Screen watching paused: ${reason}. Do not comment on it.`),
    onState: pushState
  })

  // ---------- tools ----------
  const t = deps.tools.extra
  t.read_screen = async () => {
    const sh = await capture.shield()
    if (sh.blocked) return { ok: false, reason: sh.reason }
    const s = await capture.snapshot({ maxWidth: 1280 })
    deps.pet()?.webContents.send('screen:frame', s.jpeg)
    return { ok: true, note: 'The screenshot was just sent to you as an image. Describe or act on what you see.', width: s.width, height: s.height }
  }
  t.watch_screen = async (a) => {
    if (a.enabled === false) capture.stopWatching()
    else capture.startWatching()
    return { ok: true, watching: capture.watching, note: capture.watching ? 'You will receive at most one frame per second, only when the screen changes.' : 'Stopped watching.' }
  }
  t.start_screen_recording = async (a) => startRecording(String(a.label ?? ''))
  t.stop_screen_recording = async () => stopRecording()
  t.run_computer_task = async (a) => {
    const task = String(a.task ?? '').trim()
    if (!task) return { ok: false, error: 'no task' }
    if (agent?.running) return { ok: false, error: 'a computer task is already running' }
    void runAgent(task)
    return {
      ok: true,
      status: 'started',
      mode: settings.data.dryRun ? 'dry-run (no real clicks; reticle only)' : 'live drive',
      note: 'Runs in the background; you will be told the result. The user can press Esc twice to stop it.'
    }
  }
  t.stop_computer_task = async () => {
    agent?.abort()
    return { ok: true }
  }

  // ---------- recording ----------
  session.defaultSession.setDisplayMediaRequestHandler(
    (_req, cb) => {
      if (!allowDisplayMedia) {
        cb({})
        return
      }
      allowDisplayMedia = false
      const display = capture.displayForCursor()
      void desktopCapturer.getSources({ types: ['screen'] }).then((sources) => {
        const src = sources.find((s) => s.display_id === String(display.id)) ?? sources[0]
        cb(src ? { video: src, ...(settings.data.recordSystemAudio ? { audio: 'loopback' as const } : {}) } : {})
      })
    },
    { useSystemPicker: false }
  )

  function startRecording(label: string): Record<string, unknown> & { ok: boolean } {
    if (rec) return { ok: false, error: 'already recording' }
    const pet = deps.pet()
    if (!pet) return { ok: false, error: 'pet window missing' }
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
    const safe = label.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-|-$/g, '').slice(0, 40)
    const file = path.join(recDir(), `${stamp}${safe ? `-${safe}` : ''}.webm`)
    rec = { file, fd: fs.openSync(file, 'w'), label, start: Date.now() }
    allowDisplayMedia = true
    pet.webContents.send('rec:start', { mic: settings.data.recordMic, systemAudio: settings.data.recordSystemAudio })
    pushState()
    return { ok: true, file }
  }

  async function stopRecording(): Promise<Record<string, unknown> & { ok: boolean }> {
    const r = rec
    if (!r) return { ok: false, error: 'not recording' }
    await new Promise<void>((resolve) => {
      r.done = resolve
      deps.pet()?.webContents.send('rec:stop')
      setTimeout(resolve, 5000)
    })
    finalizeRecording()
    const seconds = Math.round((Date.now() - r.start) / 1000)
    deps.chat('system', `Recording saved: ${path.basename(r.file)} (${seconds}s)`)
    return { ok: true, file: r.file, seconds }
  }

  function finalizeRecording(): void {
    if (!rec) return
    try {
      fs.closeSync(rec.fd)
    } catch {
      // closed
    }
    rec = null
    allowDisplayMedia = false
    pushState()
  }

  ipcMain.on('rec:chunk', (_e, buf: ArrayBuffer) => {
    if (rec) fs.writeSync(rec.fd, Buffer.from(buf))
  })
  ipcMain.on('rec:done', () => rec?.done?.())
  ipcMain.on('rec:error', (_e, msg: string) => {
    const r = rec
    finalizeRecording()
    if (r && fs.existsSync(r.file) && fs.statSync(r.file).size === 0) fs.rmSync(r.file, { force: true })
    console.log('[luna] recording failed:', msg)
    deps.chat('system', `Recording failed: ${msg}`)
  })
  ipcMain.handle('rec:toggle', async () => (rec ? stopRecording() : startRecording('')))
  ipcMain.handle('rec:list', () => {
    const dir = recDir()
    let files: string[] = []
    try {
      files = fs.readdirSync(dir).filter((f) => f.endsWith('.webm'))
    } catch {
      files = []
    }
    return files
      .map((name) => {
        const st = fs.statSync(path.join(dir, name))
        return { name, size: st.size, mtime: st.mtimeMs, hasAnalysis: fs.existsSync(path.join(dir, name.replace(/\.webm$/, '.analysis.md'))) }
      })
      .sort((a, b) => b.mtime - a.mtime)
  })
  ipcMain.handle('rec:analyze', async (_e, name: string, mode: 'summary' | 'debug' | 'macro', frames: string[]) => {
    const file = path.join(recDir(), path.basename(name))
    const prompts = {
      summary: 'Summarize what happens in this screen recording step by step, then list key takeaways.',
      debug: 'This screen recording shows a problem. Identify errors, failed steps or suspicious behaviour visible on screen, explain the likely root cause and give concrete fixes.',
      macro:
        'Turn the workflow shown in this screen recording into a reusable macro: numbered steps a person or an automation agent could follow, noting the app, the UI element and the input for each step.'
    }
    try {
      const md = await visionAsk(
        'You analyze screen recordings from ordered keyframes. Answer in clean Markdown.',
        `${prompts[mode] ?? prompts.summary}\nThe ${frames.length} images are keyframes in chronological order from "${path.basename(name)}".`,
        frames.slice(0, 12),
        false,
        deps.routerCfg
      )
      const out = file.replace(/\.webm$/, '.analysis.md')
      const content = `# ${mode[0].toUpperCase()}${mode.slice(1)}: ${path.basename(name)}\n\n${md}`
      fs.writeFileSync(out, content)
      deps.drawer()?.webContents.send('doc', { path: out, content, kind: 'md' })
      return { ok: true, path: out }
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  })

  // serves recordings to the drawer player with HTTP range support
  protocol.handle('luna-media', async (req) => {
    const url = new URL(req.url)
    const name = path.basename(decodeURIComponent(url.pathname))
    const file = path.join(recDir(), name)
    if (!name.endsWith('.webm') || !fs.existsSync(file)) return new Response('not found', { status: 404 })
    const size = fs.statSync(file).size
    const headers: Record<string, string> = { 'Content-Type': 'video/webm', 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' }
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') ?? '')
    if (m) {
      const start = m[1] ? Number(m[1]) : 0
      const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
      const body = Readable.toWeb(fs.createReadStream(file, { start, end })) as unknown as ReadableStream
      return new Response(body, { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) } })
    }
    const body = Readable.toWeb(fs.createReadStream(file)) as unknown as ReadableStream
    return new Response(body, { status: 200, headers: { ...headers, 'Content-Length': String(size) } })
  })

  // ---------- computer-use agent ----------
  function showOverlay(display: Electron.Display): void {
    if (overlay && !overlay.isDestroyed()) return
    const b = display.bounds
    overlay = new BrowserWindow({
      ...b,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      show: false,
      webPreferences: deps.webPreferences
    })
    overlay.setAlwaysOnTop(true, 'screen-saver')
    overlay.setIgnoreMouseEvents(true)
    overlay.setBounds(b)
    deps.register(overlay)
    overlay.once('ready-to-show', () => overlay?.showInactive())
    overlay.on('closed', () => (overlay = null))
    deps.loadView(overlay, 'overlay')
  }

  const sendOverlay = (s: OverlayState): void => {
    if (!s.active) {
      overlay?.destroy()
      overlay = null
      return
    }
    overlay?.webContents.send('agent:overlay', s)
  }

  async function runAgent(task: string): Promise<void> {
    const display = capture.displayForCursor()
    const maxSteps = settings.data.agentMaxSteps
    const dryRun = settings.data.dryRun
    showOverlay(display)
    agentTask = task
    const toPhysical = (nx: number, ny: number): { x: number; y: number } => {
      const b = display.bounds
      const dip = { x: Math.round(b.x + (nx / 999) * b.width), y: Math.round(b.y + (ny / 999) * b.height) }
      return screen.dipToScreenPoint(dip)
    }
    let prevSmall: Buffer | null = null
    agent = new ComputerUseLoop({
      snapshot: () => capture.snapshot({ display, maxWidth: 1280, quality: 75 }),
      shield: () => capture.shield(),
      plan: async (tk, history, jpeg, step, max) => parsePlan(await visionAsk(PLANNER_SYSTEM, plannerUserText(tk, history, step, max), [jpeg], true, deps.routerCfg)),
      gate: (a, ctx) => checkAgentAction(a, ctx),
      confirm: (summary, reason) => deps.tools.requestConfirmation('run_computer_task', summary, reason),
      input: winInput,
      toPhysical,
      overlay: sendOverlay,
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      // wait 300-600 ms, longer while the screen is still changing
      settle: async () => {
        await new Promise((r) => setTimeout(r, 300))
        for (let i = 0; i < 3; i++) {
          const small = (await capture.grab(display)).resize({ width: 96, height: 54 }).toBitmap()
          const still = prevSmall && small.length === prevSmall.length && frameDiff(small, prevSmall) < 0.004
          prevSmall = small
          if (still) break
          await new Promise((r) => setTimeout(r, 100))
        }
      },
      dryRun,
      maxSteps,
      log: (s) => console.log('[agent]', s)
    })
    pushState()
    const timer = setInterval(pushState, 1000)
    const result = await agent.run(task)
    clearInterval(timer)
    agent = null
    agentTask = ''
    sendOverlay({ active: false })
    pushState()
    const msg = `Computer task ${result.status}${dryRun ? ' (dry run)' : ''}: ${result.summary}`
    deps.chat('system', msg)
    deps.notifyVoice(`[System] ${msg} Tell the user in one or two sentences.`)
  }

  ipcMain.handle('agent:run', (_e, task: string) => t.run_computer_task({ task }))
  ipcMain.on('agent:stop', () => agent?.abort())
  ipcMain.on('agent:resume', () => agent?.resume())
  ipcMain.handle('screen:state', () => state())
  ipcMain.handle('screen:watch', (_e, on: boolean) => t.watch_screen({ enabled: on }))

  // Esc Esc: stop the agent, recording and watching, and clear the overlay
  deps.onKill(() => {
    agent?.abort()
    capture.stopWatching()
    if (rec) void stopRecording()
    sendOverlay({ active: false })
  })

}
