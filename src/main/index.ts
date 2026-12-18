import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  net,
  powerMonitor,
  protocol,
  screen,
  session,
  shell,
  Tray,
  type Rectangle
} from 'electron'
import { join } from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { pathToFileURL } from 'node:url'
import { settings } from './settings'
import { ToolHost } from './tools'
import { initStudio } from './studio'
import { initScreen } from './screen'
import { MemoryStore, today } from '../memory/store'
import { runHygiene } from '../memory/hygiene'
import type { ChatMessage as LlmMessage } from '../ai/routerClient'
import { brainChat, brainTest, type BrainConfig, type BrainOptions, type ChatFn } from '../ai/textBrain'
import { probeLive } from '../ai/liveProbe'
import { GEMINI_FALLBACK, PROVIDERS, liveModelChain } from '../shared/providers'
import { devEnv, loadDevEnv } from './devEnv'
import { detectLanguage, languageNote } from '../shared/language'
import { connectSpotify, SpotifyClient, type SpotifyTokens } from './spotify'
import { geminiChat } from '../ai/gemini'
import { parseSearchTag, tavilySearch, wikipediaSearch, type WebResult } from '../ai/webSearch'
import { initDocs } from './docs'
import { initGifs } from './gifs'
import { settingPatch } from '../shared/settingCommands'
import { GEMINI_TTS_MODELS, TtsError, azureTts, elevenTts, geminiTranscribe, geminiTts, groqTranscribe, groqTts, orpheusDirection } from '../ai/tts'
import { Cooldown } from '../shared/voiceQuota'
import { findVoice, pickNeuralVoice } from '../shared/voices'
import { extractToolCalls, toolConfirmation, type TextToolCall } from '../ai/toolCallText'
import { edgeProsody } from '../shared/voiceTone'
import { CHAT_MOODS, parseChatReply } from '../ai/chatReply'
import { personaPrompt } from '../ai/prompts'
import { TOOL_DECLARATIONS } from '../tools/definitions'
import { SECRET_NAMES, type WebSource, type ChatMessage, type LunaSettings, type SecretName, type SystemPulse, type VoiceState } from '../shared/types'

const DRAWER_W = 440
const DRAWER_H = 680
const VOSK_MODEL = 'vosk-model-small-en-us-0.15.tar.gz'
const VOSK_URL = `https://ccoreilly.github.io/vosk-browser/models/${VOSK_MODEL}`

protocol.registerSchemesAsPrivileged([
  { scheme: 'luna-model', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  { scheme: 'luna-media', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  { scheme: 'luna-gif', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
])

let pet: BrowserWindow | null = null
let drawer: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false
let memory: MemoryStore
// Spotify tokens live encrypted in the 'spotify' secret as JSON (anything else, like an old pasted token, is ignored)
const spotify = new SpotifyClient(() => settings.public().spotifyClientId.trim(), {
  get: () => {
    try {
      const t = JSON.parse(settings.getSecret('spotify') || 'null') as SpotifyTokens | null
      return t?.access && t.refresh ? t : null
    } catch {
      return null
    }
  },
  set: (t) => void settings.setSecret('spotify', t ? JSON.stringify(t) : '')
})
let tools: ToolHost
let voiceState: VoiceState = { status: 'off', bridge: false, interview: false, wake: 'off' }
const sessionId = `s${Date.now()}`

// ---------- shared helpers ----------

export const windows = (): BrowserWindow[] =>
  [pet, drawer, ...extraWindows].filter((w): w is BrowserWindow => !!w && !w.isDestroyed())
const extraWindows: (BrowserWindow | null)[] = []
const timers: NodeJS.Timeout[] = []

function send(channel: string, ...args: unknown[]): void {
  for (const w of windows()) w.webContents.send(channel, ...args)
}

function broadcastSettings(): void {
  if (!settings.data.muted) mutedNoticeShown = false
  send('settings', settings.public())
  buildTrayMenu()
}

function brainCfg(): BrainConfig {
  return {
    provider: settings.data.textProvider,
    baseUrl: settings.data.routerBaseUrl || devEnv('ROUTER_BASE_URL'),
    model: settings.data.routerModel,
    visionModel: settings.data.visionModel,
    key: (n) => settings.getSecret(n)
  }
}

/** Unified text brain with silent Gemini fallback; every text/vision feature goes through here. */
export const brain: ChatFn = async (messages: LlmMessage[], opts: BrainOptions = {}) => (await brainChat(brainCfg(), messages, opts)).text

/** Gemini Live quota cooldown (set by the voice engine): Gemini TTS / text are skipped meanwhile */
let liveQuotaUntil = 0
const quotaOut = (): boolean => Date.now() < liveQuotaUntil

/** The text brain for the quota fallback: a non-Google provider with a key, else the normal one. */
function fallbackBrainCfg(): BrainConfig {
  const c = brainCfg()
  if (c.provider !== 'google') return c
  const alt = (['groq', 'openrouter', 'freellmapi', 'openai'] as const).find((p) => settings.getSecret(p === 'freellmapi' ? 'router' : p))
  return alt ? { ...c, provider: alt, model: PROVIDERS[alt].model } : c
}

function brainReady(): boolean {
  const c = brainCfg()
  return !!settings.getSecret('gemini') || c.provider === 'custom' || !!settings.getSecret(c.provider === 'google' ? 'gemini' : c.provider === 'freellmapi' ? 'router' : c.provider)
}

function notifyVoice(text: string): void {
  if (voiceState.status === 'listening' || voiceState.status === 'speaking') pet?.webContents.send('voice:command', { type: 'text', text })
}

function chat(from: ChatMessage['from'], text: string, sources?: WebSource[]): void {
  drawer?.webContents.send('chat', { from, text, ts: Date.now(), ...(sources?.length ? { sources } : {}) } satisfies ChatMessage)
}

/** Web search for any provider: Gemini + Google Search grounding, else Tavily (optional key), else Wikipedia. */
async function searchWeb(query: string): Promise<{ ok: boolean; answer?: string; sources: WebSource[]; results?: string; engine: string; error?: string }> {
  const key = settings.getSecret('gemini')
  if (key) {
    for (const model of GEMINI_FALLBACK) {
      try {
        let sources: WebSource[] = []
        const answer = await geminiChat(
          key,
          model,
          [{ role: 'user', content: `Today is ${new Date().toDateString()}. Search Google and answer factually and concisely, with numbers, units and dates: ${query}` }],
          { search: true, temperature: 0.2, timeoutMs: 20_000, onSources: (s) => (sources = s) }
        )
        return { ok: true, answer, sources, engine: `google (${model})` }
      } catch (e) {
        console.warn('[search]', model, (e as Error).message)
      }
    }
  }
  const listed = (r: WebResult[]): string => r.map((x, i) => `${i + 1}. ${x.title} - ${x.snippet} (${x.uri})`).join('\n')
  const tk = settings.getSecret('tavily')
  if (tk) {
    try {
      const r = await tavilySearch(tk, query)
      return { ok: true, answer: r.answer || undefined, results: listed(r.results), sources: r.results.map(({ title, uri }) => ({ title, uri })), engine: 'tavily' }
    } catch (e) {
      console.warn('[search] tavily', (e as Error).message)
    }
  }
  try {
    const r = await wikipediaSearch(query)
    return {
      ok: r.length > 0,
      sources: r.map(({ title, uri }) => ({ title, uri })),
      results: `(Wikipedia only: may be out of date for prices or news)\n${listed(r)}`,
      engine: 'wikipedia',
      ...(r.length ? {} : { error: 'no results' })
    }
  } catch (e) {
    return { ok: false, sources: [], engine: 'none', error: (e as Error).message }
  }
}

function loadView(win: BrowserWindow, view: string): void {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged) {
    win.webContents.on('console-message', (e) => {
      if (e.level === 'warning' || e.level === 'error') console.log(`[${view}:${e.level}] ${e.message}`)
    })
    win.webContents.on('render-process-gone', (_e, d) => console.log(`[${view}] renderer gone: ${d.reason}`))
  }
  const page = view === 'pet' ? 'pet.html' : 'index.html'
  if (!app.isPackaged && devUrl) win.loadURL(`${devUrl}/${page}?view=${view}`)
  else win.loadFile(join(__dirname, `../renderer/${page}`), { query: { view } })
}

export const webPreferences = {
  preload: join(__dirname, '../preload/index.js'),
  sandbox: true,
  contextIsolation: true,
  backgroundThrottling: false
}

// ---------- geometry ----------

function workAreaFor(b: Rectangle): Rectangle {
  return screen.getDisplayMatching(b).workArea
}

function clampInside(b: Rectangle): Rectangle {
  const wa = workAreaFor(b)
  return {
    ...b,
    x: Math.round(Math.min(Math.max(b.x, wa.x), wa.x + wa.width - b.width)),
    y: Math.round(Math.min(Math.max(b.y, wa.y), wa.y + wa.height - b.height))
  }
}

function defaultPetBounds(size: number): Rectangle {
  const wa = screen.getPrimaryDisplay().workArea
  return { x: wa.x + wa.width - size - 40, y: wa.y + wa.height - size - 40, width: size, height: size }
}

function setPetBounds(b: Rectangle): void {
  const size = settings.data.size
  pet?.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: size, height: size })
  if (drawer?.isVisible()) positionDrawer()
}

function savePosition(): void {
  if (pet && !pet.isDestroyed()) {
    const b = pet.getBounds()
    settings.data.x = b.x
    settings.data.y = b.y
  }
  settings.save()
}

// ---------- windows ----------

function createPet(): void {
  const size = settings.data.size
  const { x, y } = settings.data
  let bounds: Rectangle = x !== undefined && y !== undefined ? { x, y, width: size, height: size } : defaultPetBounds(size)
  bounds = clampInside(bounds)

  pet = new BrowserWindow({
    ...bounds,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    show: false,
    title: 'Luna',
    webPreferences
  })
  pet.setAlwaysOnTop(true, 'floating')
  pet.once('ready-to-show', () => pet?.showInactive())
  pet.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      pet?.hide()
    }
  })
  attachKillSwitch(pet)
  loadView(pet, 'pet')
  pet.on('closed', () => (pet = null))
}

function createDrawer(): void {
  drawer = new BrowserWindow({
    width: DRAWER_W,
    height: DRAWER_H,
    minWidth: 360,
    minHeight: 440,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: true,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    alwaysOnTop: true,
    show: false,
    title: 'Luna Workspace',
    webPreferences
  })
  drawer.setAlwaysOnTop(true, 'floating')
  drawer.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      hideDrawer()
    }
  })
  attachKillSwitch(drawer)
  // never let the workspace hang off a smaller monitor (top bar and Save / Send stay reachable)
  drawer.on('moved', () => fitToDisplay(drawer))
  drawer.on('resized', () => fitToDisplay(drawer))
  loadView(drawer, 'drawer')
  drawer.on('closed', () => (drawer = null))
}

/** Shrinks and moves a window so all of it sits inside the work area of the monitor it is on. */
function fitToDisplay(win: BrowserWindow | null): void {
  if (!win || win.isDestroyed()) return
  const b = win.getBounds()
  const wa = workAreaFor(b)
  const [minW, minH] = win.getMinimumSize()
  if (minW > wa.width || minH > wa.height) win.setMinimumSize(Math.min(minW, wa.width), Math.min(minH, wa.height))
  const width = Math.min(b.width, wa.width)
  const height = Math.min(b.height, wa.height)
  const x = Math.round(Math.min(Math.max(b.x, wa.x), wa.x + wa.width - width))
  const y = Math.round(Math.min(Math.max(b.y, wa.y), wa.y + wa.height - height))
  if (x !== b.x || y !== b.y || width !== b.width || height !== b.height) win.setBounds({ x, y, width, height })
}

function positionDrawer(): void {
  if (!pet || !drawer) return
  const p = pet.getBounds()
  const d = drawer.getBounds()
  const wa = workAreaFor(p)
  const gap = 12
  const x = p.x - d.width - gap >= wa.x ? p.x - d.width - gap : p.x + p.width + gap
  const y = Math.min(Math.max(p.y + p.height / 2 - d.height / 2, wa.y), wa.y + wa.height - d.height)
  drawer.setBounds({ x: Math.round(x), y: Math.round(y), width: d.width, height: d.height })
  fitToDisplay(drawer)
}

export function showDrawer(focus = true): void {
  if (!drawer) return
  if (pet && !pet.isVisible()) pet.showInactive()
  positionDrawer()
  if (focus) {
    drawer.show()
    drawer.focus()
  } else drawer.showInactive()
  send('drawer-visible', true)
  send('focus-mode', true)
}

function hideDrawer(): void {
  if (!drawer?.isVisible()) return
  drawer.hide()
  send('drawer-visible', false)
  send('focus-mode', false)
}

function toggleDrawer(): void {
  if (drawer?.isVisible()) hideDrawer()
  else showDrawer()
}

// Alt+Space: talk. Opens the workspace and starts listening; again closes both.
function hotkeyTalk(): void {
  const live = voiceState.status === 'listening' || voiceState.status === 'speaking' || voiceState.status === 'connecting'
  if (live || drawer?.isVisible()) {
    pet?.webContents.send('voice:command', { type: 'stop' })
    hideDrawer()
  } else {
    showDrawer()
    if (!settings.data.muted) pet?.webContents.send('voice:command', { type: 'start' })
  }
}

// ---------- kill switch (Esc Esc) ----------

let lastEsc = 0
const killHandlers: (() => void)[] = []
export const onKill = (h: () => void): void => {
  killHandlers.push(h)
}

function escPressed(): void {
  const now = Date.now()
  if (now - lastEsc < 450) {
    lastEsc = 0
    tools?.clearPending()
    for (const h of killHandlers) h()
    send('kill')
  } else lastEsc = now
}

export function attachKillSwitch(win: BrowserWindow): void {
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape' && !input.isAutoRepeat) escPressed()
  })
}

// Esc is captured system-wide only while Luna is busy (speaking, agent, recording)
const busySources = new Set<string>()
let escGlobal = false
export function setBusy(source: string, busy: boolean): void {
  if (busy) busySources.add(source)
  else busySources.delete(source)
  const want = busySources.size > 0
  if (want && !escGlobal) escGlobal = globalShortcut.register('Escape', escPressed)
  else if (!want && escGlobal) {
    globalShortcut.unregister('Escape')
    escGlobal = false
  }
}

// ---------- drag / hop / resize ----------

let drag: { cx: number; cy: number; wx: number; wy: number } | null = null
let hopTimer: NodeJS.Timeout | null = null

function stopHop(): void {
  if (hopTimer) clearInterval(hopTimer)
  hopTimer = null
}

function hop(dx: number, dy: number, ms: number): void {
  if (!pet || drag) return
  stopHop()
  const from = pet.getBounds()
  const target = clampInside({ ...from, x: from.x + dx, y: from.y + dy })
  const arc = Math.min(40, 12 + Math.abs(target.x - from.x) * 0.25)
  const start = Date.now()
  hopTimer = setInterval(() => {
    const t = Math.min(1, (Date.now() - start) / ms)
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2
    const x = from.x + (target.x - from.x) * e
    const y = from.y + (target.y - from.y) * e - Math.sin(Math.PI * t) * arc
    setPetBounds({ ...from, x, y })
    if (t >= 1) {
      stopHop()
      savePosition()
    }
  }, 16)
}

function resizeTo(size: number): void {
  if (!pet) return
  const b = pet.getBounds()
  const s = Math.round(Math.min(520, Math.max(160, size)))
  const cx = b.x + b.width / 2
  const cy = b.y + b.height / 2
  settings.data.size = s
  setPetBounds(clampInside({ x: cx - s / 2, y: cy - s / 2, width: s, height: s }))
  savePosition()
}

function resetPosition(): void {
  stopHop()
  setPetBounds(defaultPetBounds(settings.data.size))
  pet?.showInactive()
  savePosition()
}

export function petWindow(): BrowserWindow | null {
  return pet
}

// ---------- cursor + system pulse ----------

let lastCursor = ''
const alive = (w: BrowserWindow | null): w is BrowserWindow => !!w && !w.isDestroyed()

function pollCursor(): void {
  // timers keep firing during shutdown after the windows are destroyed
  if (quitting || !alive(pet) || !pet.isVisible()) return
  const p = screen.getCursorScreenPoint()
  const b = pet.getBounds()
  const dx = Math.round(p.x - (b.x + b.width / 2))
  const dy = Math.round(p.y - (b.y + b.height / 2))
  const key = `${dx},${dy},${b.width}`
  if (key === lastCursor) return
  lastCursor = key
  pet.webContents.send('cursor', { dx, dy, size: b.width })
}

let prevCpu = os.cpus().map((c) => c.times)
function cpuLoad(): number {
  const now = os.cpus().map((c) => c.times)
  let idle = 0
  let total = 0
  now.forEach((t, i) => {
    const p = prevCpu[i] ?? t
    const d = (k: keyof typeof t): number => t[k] - p[k]
    idle += d('idle')
    total += d('user') + d('nice') + d('sys') + d('idle') + d('irq')
  })
  prevCpu = now
  return total > 0 ? Math.round((1 - idle / total) * 100) : 0
}

function pulse(): void {
  if (quitting || !alive(pet)) return
  const p: SystemPulse = { cpu: cpuLoad(), onBattery: powerMonitor.isOnBatteryPower() }
  pet.webContents.send('pulse', p)
}

// ---------- tray ----------

function trayIcon(): Electron.NativeImage {
  const n = 32
  const buf = Buffer.alloc(n * n * 4)
  const put = (x: number, y: number, r: number, g: number, b: number, a: number): void => {
    const i = (y * n + x) * 4
    buf[i] = b
    buf[i + 1] = g
    buf[i + 2] = r
    buf[i + 3] = a
  }
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const dx = x - 15.5
      const dy = y - 15.5
      const d = Math.hypot(dx, dy)
      if (d > 15.5) continue
      const eye = Math.abs(Math.abs(dx) - 6) < 2.6 && dy > -6 && dy < 4
      if (eye) put(x, y, 120, 240, 255, 255)
      else if (d > 13.5) put(x, y, 150, 110, 255, 255)
      else put(x, y, 14, 14, 22, 255)
    }
  }
  return nativeImage.createFromBitmap(buf, { width: n, height: n })
}

const trayExtras: Electron.MenuItemConstructorOptions[] = []
export function addTrayItems(items: Electron.MenuItemConstructorOptions[]): void {
  trayExtras.push(...items)
  buildTrayMenu()
}

function setMuted(m: boolean): void {
  settings.patch({ muted: m })
  broadcastSettings()
}

let ttsModel = ''

function applySettings(patch: Partial<LunaSettings>): void {
  const prevSize = settings.data.size
  settings.patch(patch)
  if (settings.data.size !== prevSize) resizeTo(settings.data.size)
  broadcastSettings()
}

function showPetMenu(): void {
  if (!pet) return
  const d = settings.data
  const patch = (p: Partial<LunaSettings>): void => {
    settings.patch(p)
    broadcastSettings()
  }
  const sizes: [string, number][] = [
    ['Small (180px)', 180],
    ['Medium (240px)', 240],
    ['Large (320px)', 320],
    ['Extra Large (400px)', 400]
  ]
  const modes: [string, LunaSettings['petVisual']][] = [
    ['Hybrid (EMO Eyes + GIFs)', 'hybrid'],
    ['EMO Eyes Only', 'eyes'],
    ['GIFs Only', 'gifs']
  ]
  Menu.buildFromTemplate([
    { label: 'Talk (Alt+Space)', click: hotkeyTalk },
    {
      label: 'Resize',
      submenu: [
        ...sizes.map(([label, s]) => ({
          label,
          type: 'radio' as const,
          checked: d.size === s,
          click: () => {
            resizeTo(s)
            broadcastSettings()
          }
        })),
        { type: 'separator' },
        { label: 'Drag-edge resize', type: 'checkbox', checked: d.edgeResize, click: (i) => patch({ edgeResize: i.checked }) }
      ]
    },
    { label: d.muted ? 'Unmute' : 'Mute', click: () => setMuted(!d.muted) },
    {
      label: 'Visual Mode',
      submenu: modes.map(([label, m]) => ({ label, type: 'radio' as const, checked: d.petVisual === m, click: () => patch({ petVisual: m }) }))
    },
    { label: 'Open Workspace', click: () => showDrawer() },
    { label: 'Reset Position', click: resetPosition },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        quitting = true
        app.quit()
      }
    }
  ]).popup({ window: pet })
}

function buildTrayMenu(): void {
  if (!tray) return
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: 'Wake Luna',
        click: () => {
          pet?.showInactive()
          setMuted(false)
          send('wake')
        }
      },
      { label: 'Talk (Alt+Space)', click: hotkeyTalk },
      { label: 'Mute / Sleep (Alt+Shift+M)', type: 'checkbox', checked: settings.data.muted, click: (i) => setMuted(i.checked) },
      { label: 'Open Workspace', click: () => showDrawer() },
      {
        label: 'Desktop Roaming',
        type: 'checkbox',
        checked: settings.data.roaming,
        click: (i) => {
          settings.patch({ roaming: i.checked })
          broadcastSettings()
        }
      },
      ...trayExtras,
      { label: 'Reset Position', click: resetPosition },
      { type: 'separator' },
      {
        label: 'Quit',
        click: () => {
          quitting = true
          app.quit()
        }
      }
    ])
  )
}

// ---------- memory hygiene ----------

let hygieneTimer: NodeJS.Timeout | null = null
let hygieneRunning = false

function scheduleHygiene(): void {
  if (hygieneTimer) clearTimeout(hygieneTimer)
  hygieneTimer = setTimeout(() => void hygiene(), 90_000)
}

async function hygiene(): Promise<{ ok: boolean; processed?: number; error?: string }> {
  if (hygieneRunning) return { ok: false, error: 'already running' }
  if (!brainReady()) return { ok: false, error: 'No text brain configured: add an API key in Settings > AI Brain' }
  hygieneRunning = true
  try {
    const n = await runHygiene(memory, brain, today())
    if (n) send('memories-changed')
    return { ok: true, processed: n }
  } catch (e) {
    console.log('[luna] memory hygiene failed:', (e as Error).message)
    return { ok: false, error: (e as Error).message }
  } finally {
    hygieneRunning = false
  }
}

// ---------- text chat via the unified brain ----------

let mutedNoticeShown = false

// ---------- speech to text: Whisper turbo -> Whisper v3 (separate Groq bucket) -> Gemini audio ----------

// a 429 parks that Whisper model (Retry-After, else 20 s doubling up to 5 min): never retried right away
const whisperCool: Record<string, Cooldown> = {
  'whisper-large-v3-turbo': new Cooldown(20_000, 300_000),
  'whisper-large-v3': new Cooldown(20_000, 300_000)
}
let sttNoticeAt = 0
const orpheusCool = new Cooldown(30_000, 600_000)

const neuralReady = (): boolean => !!settings.getSecret('azure') && !!settings.public().azureRegion

/** Edge Neural (Azure Speech): voice follows the picked one, else language + Luna's gender; prosody from pace, expressiveness, mood. */
async function neuralSpeak(text: string, mood?: string, extra = { rate: 1, pitch: 0 }): Promise<string> {
  const s = settings.data
  const voice = pickNeuralVoice(s.neuralVoice, detectLanguage(text), findVoice(s.voice)?.gender ?? 'female')
  const pros = edgeProsody(s.voicePace, s.voiceExpressiveness, mood)
  return azureTts(settings.getSecret('azure'), settings.public().azureRegion, text, voice, pros.rate * extra.rate, pros.pitchPct + extra.pitch)
}

async function geminiSpeak(text: string): Promise<string> {
  const models = ttsModel ? [ttsModel, ...GEMINI_TTS_MODELS.filter((m) => m !== ttsModel)] : GEMINI_TTS_MODELS
  const r = await geminiTts(settings.getSecret('gemini'), text, settings.data.voice, models)
  ttsModel = r.model
  return r.pcm
}
// minimum spacing between Whisper requests, so back-to-back clips never burst the per-minute limit
let whisperAt = 0

async function transcribeChain(buf: Buffer): Promise<{ ok: boolean; text?: string; engine?: string; error?: string; why?: string }> {
  const errors: string[] = []
  let limited = false
  const groq = settings.getSecret('groq')
  if (groq) {
    for (const [model, cd] of Object.entries(whisperCool)) {
      if (cd.active()) {
        limited = true
        continue
      }
      const wait = whisperAt + 1500 - Date.now()
      if (wait > 0) await new Promise((r) => setTimeout(r, wait))
      whisperAt = Date.now()
      try {
        const text = await groqTranscribe(groq, buf, fetch, model)
        cd.clear()
        return { ok: true, text, engine: `Groq ${model}` }
      } catch (e) {
        const err = e as TtsError
        errors.push(err.message)
        if (err.status === 429) {
          limited = true
          cd.hit()
          if (err.retryAfter) cd.until = Math.max(cd.until, Date.now() + err.retryAfter * 1000)
          continue
        }
        // a bad key or request fails the same way on the other model
        if (err.status && err.status < 500) break
      }
    }
  }
  const gem = settings.getSecret('gemini')
  if (gem && !quotaOut()) {
    try {
      return { ok: true, text: await geminiTranscribe(gem, GEMINI_FALLBACK[0], buf), engine: `Gemini ${GEMINI_FALLBACK[0]}` }
    } catch (e) {
      errors.push((e as Error).message)
    }
  }
  const why = limited
    ? gem
      ? 'Groq Whisper is rate-limited and Gemini did not answer'
      : 'Groq Whisper is rate-limited, add a Gemini key as backup'
    : errors.length
      ? errors[errors.length - 1].slice(0, 90)
      : 'no Groq or Gemini key for speech'
  return { ok: false, error: errors.join('; ') || why, why }
}
let lastMood: { mood?: string; at: number } = { at: 0 }

// tools a text reply may run (Live-only flows and confirm_action stay out: approvals are the user's click)
const TEXT_TOOL_SKIP = new Set(['confirm_action', 'start_mock_interview', 'end_mock_interview', 'start_alexa_bridge', 'end_alexa_bridge'])
const textToolDecls = (): typeof extraDeclarations => [...TOOL_DECLARATIONS, ...extraDeclarations].filter((d) => !TEXT_TOOL_SKIP.has(d.name))
const isTextTool = (name: string): boolean => textToolDecls().some((d) => d.name === name)

function textToolNote(): string {
  const list = textToolDecls()
    .filter((d) => d.name !== 'set_pet_mood')
    .map((d) => {
      const props = Object.keys((d.parameters as { properties?: Record<string, unknown> } | undefined)?.properties ?? {})
      return `- ${d.name}(${props.join(', ')}): ${d.description.split(/(?<=\.)\s/)[0].slice(0, 90)}`
    })
  return `\nTo use a tool, reply with ONLY one JSON object like {"tool": "update_app_setting", "parameters": {"setting": "mute", "value": "on"}} and nothing else; it runs and you get the result. Tools:\n${list.join('\n')}`
}

async function runTextTool(c: TextToolCall): Promise<{ ok: boolean; [k: string]: unknown }> {
  if (c.name === 'set_pet_mood') {
    pet?.webContents.send('trigger', `mood:${String(c.args.mood ?? 'happy')}`)
    return { ok: true }
  }
  return tools.run(c.name, c.args)
}

async function handleChat(text: string): Promise<void> {
  const live = voiceState.status === 'listening' || voiceState.status === 'speaking'
  if (live) {
    pet?.webContents.send('voice:command', { type: 'text', text })
    return
  }
  memory.addTurn(sessionId, 'user', text)
  scheduleHygiene()
  if (!brainReady()) {
    const msg = 'Add an API key in Settings > AI Brain & Voice and I can answer properly!'
    chat('luna', msg)
    if (!settings.data.muted) pet?.webContents.send('say', msg)
    return
  }
  pet?.webContents.send('trigger', 'gesture:think')
  const wasMuted = settings.data.muted
  try {
    const { reply, mood, doc, sources } = await composeReply(text, brainCfg(), false)
    lastMood = { mood, at: Date.now() }
    if (mood) pet?.webContents.send('trigger', `mood:${mood}`)
    if (doc) void tools.run('generate_document', { request: `${doc}. The user's request: ${text}`, filename: `${doc}.md` })
    memory.addTurn(sessionId, 'luna', reply)
    chat('luna', reply, sources)
    // muted: answer in text only, with one clear notice per muted stretch (never a voice error)
    if (wasMuted && settings.data.muted && !mutedNoticeShown) {
      mutedNoticeShown = true
      chat('system', "I'm currently muted - unmute me if you want me to speak, or I can keep replying in text.")
    }
    const spoken = reply.replace(/```[\s\S]*?```/g, ' (code in the chat) ').replace(/[#*_`>]/g, '')
    if (!settings.data.muted && spoken.length < 400) pet?.webContents.send('say', spoken)
  } catch (e) {
    chat('system', `Text brain error: ${(e as Error).message}`)
    pet?.webContents.send('trigger', 'mood:confused')
  }
}

/** One reply from the text brain (persona, memory, web search tag). voice=true keeps it short and spoken. */
async function composeReply(text: string, cfg: BrainConfig, voice: boolean): Promise<{ reply: string; mood?: string; doc?: string; sources: WebSource[] }> {
  {
    const history = memory.recentTurns(16).map((t) => ({
      role: t.role === 'user' ? ('user' as const) : ('assistant' as const),
      content: t.text.replace(/^\[quote\]([\s\S]*?)\[\/quote\]\n?/, (_m, q: string) => `(Replying to this quoted text: "${q.trim()}")\n`)
    }))
    const related = memory.recall(text, 6).map((m) => `- [${m.category}] ${m.content}`)
    const mode = voice
      ? 'You are talking out loud right now: every word is spoken by a voice engine. Sound like a warm friend talking, not a written answer: 1-3 short natural sentences, contractions, small reactions ("oh nice!", "hmm, okay"), commas and the odd "..." for natural pauses. Never use Markdown, asterisks, emoji, lists, headings, URLs or bracketed stage directions; write numbers and symbols the way you would say them.'
      : 'You are in text chat right now. Answer helpfully; Markdown is fine. Keep it short unless asked for detail.'
    const sys = `${personaPrompt(settings.public(), memory.memoryPrompt())}${related.length ? `\n\nMOST RELEVANT TO THIS MESSAGE\n${related.join('\n')}` : ''}\n\n${mode}\nStart every reply with one mood tag that fits how you feel answering, exactly like [mood:happy]. Allowed moods: ${CHAT_MOODS.join(', ')}.\nIf the user asks you to write, draft or create a document, reply with a short confirmation and then a line [doc:<short title>] on its own; the document is written for you.`
    const google = cfg.provider === 'google'
    let sources: WebSource[] = []
    const searchNote = google
      ? ''
      : `\nToday is ${new Date().toDateString()}. If answering needs current or exact facts from the web (prices, news, weather, scores, latest versions or docs), reply with ONLY [search: <short web query>] and nothing else; you will get the results.`
    const msgs: LlmMessage[] = [{ role: 'system', content: sys + searchNote + textToolNote() }, ...history]
    // while the Gemini quota cools down the voice fallback never calls Gemini behind the scenes
    const noFallback = voice && quotaOut()
    let raw = (await brainChat(cfg, msgs, { temperature: 0.7, timeoutMs: 25_000, search: !noFallback, noFallback, onSources: (s) => (sources = s) })).text
    const q = google ? null : parseSearchTag(raw)
    if (q) {
      chat('system', `Searching the web: ${q}`)
      const r = await searchWeb(q)
      sources = r.sources
      const found = r.ok ? (r.answer ? `Search answer (${r.engine}):\n${r.answer}` : `Search results:\n${r.results}`) : `Search failed: ${r.error}`
      if (!voice) chat('system', `Searching the web: ${q}`)
      raw = (
        await brainChat(cfg, [{ role: 'system', content: sys }, ...history, { role: 'system', content: `${found}\n\nAnswer the user's last message using these results. Do not ask to search again. ${languageNote(detectLanguage(text))}` }], {
          temperature: 0.5,
          timeoutMs: 25_000,
          noFallback
        })
      ).text
    }
    const parsed = parseChatReply(raw.replace(/^\s*(\[mood:[^\]]*\]\s*)?\[search:[^\]]*\]\s*/i, '$1'))
    const { mood, doc } = parsed
    let reply = parsed.text
    // raw tool-call JSON in the text: run it in the background, show only a human line
    const { text: clean, calls } = extractToolCalls(reply, isTextTool)
    if (calls.length) {
      const done: [TextToolCall, { ok: boolean; [k: string]: unknown }][] = []
      for (const c of calls.slice(0, 4)) done.push([c, await runTextTool(c)])
      const actions = done.filter(([c]) => c.name !== 'set_pet_mood')
      reply = clean
      if (!reply && actions.length) {
        const canned = actions.every(([c, r]) => c.name === 'update_app_setting' || !r.ok)
        if (canned) reply = actions.map(([c, r]) => toolConfirmation(c, r)).join(' ')
        else {
          const results = actions.map(([c, r]) => `${c.name}: ${JSON.stringify(r).slice(0, 1500)}`).join('\n')
          const again = await brainChat(cfg, [{ role: 'system', content: sys }, ...history, { role: 'system', content: `Tool results:\n${results}\n\nTell the user the outcome in 1-3 natural sentences. No JSON, no tool calls. ${languageNote(detectLanguage(text))}` }], { temperature: 0.5, timeoutMs: 25_000, noFallback }).catch(() => null)
          reply = again ? extractToolCalls(parseChatReply(again.text).text, isTextTool).text : ''
          if (!reply) reply = actions.map(([c, r]) => toolConfirmation(c, r)).join(' ')
        }
      }
      if (!reply) reply = parsed.text ? 'Done!' : 'Okay!'
    }
    return { reply, mood, doc, sources }
  }
}

// ---------- wake-word model ----------

const modelDir = (): string => join(app.getPath('userData'), 'models')

async function downloadWakeModel(): Promise<{ ok: boolean; error?: string }> {
  const dest = join(modelDir(), VOSK_MODEL)
  if (fs.existsSync(dest)) return { ok: true }
  fs.mkdirSync(modelDir(), { recursive: true })
  try {
    const res = await net.fetch(VOSK_URL)
    if (!res.ok || !res.body) return { ok: false, error: `download failed (${res.status})` }
    const total = Number(res.headers.get('content-length') ?? 0)
    const chunks: Buffer[] = []
    let received = 0
    let lastSent = 0
    const reader = res.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(Buffer.from(value))
      received += value.length
      if (Date.now() - lastSent > 200) {
        lastSent = Date.now()
        send('wake:progress', { received, total })
      }
    }
    send('wake:progress', { received, total: total || received })
    const buf = Buffer.concat(chunks)
    fs.writeFileSync(`${dest}.part`, buf)
    fs.renameSync(`${dest}.part`, dest)
    return { ok: true }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

// ---------- app ----------

let lastGreetingPending = false

function wireIpc(): void {
  ipcMain.handle('settings:get', () => settings.public())
  ipcMain.on('settings:set', (_e, patch: Partial<LunaSettings>) => applySettings(patch))
  // explicit Save: persist and tell every window (clears stale errors without a restart)
  ipcMain.handle('settings:save', () => {
    settings.save()
    broadcastSettings()
    send('settings:updated')
    return { ok: true }
  })
  ipcMain.handle('tts:speak', async (_e, text: string) => {
    const t = String(text ?? '').slice(0, 1200)
    const p = settings.data.ttsProvider
    try {
      // neural is the default, and the stand-in for Gemini TTS while the Gemini quota cools down
      // Luna's latest mood (from the reply being read) colours the delivery
      const mood = Date.now() - lastMood.at < 60_000 ? lastMood.mood : undefined
      if (p === 'groq') {
        // Orpheus busy (429), terms not accepted or down: Edge Neural, then Gemini TTS, so Luna still speaks
        if (!orpheusCool.active()) {
          try {
            const chunks = await groqTts(settings.getSecret('groq'), t, settings.data.groqVoice, orpheusDirection(mood, settings.data.voiceExpressiveness))
            orpheusCool.clear()
            return { ok: true, chunks }
          } catch (e) {
            const err = e as TtsError
            console.warn('[tts] Orpheus:', err.message)
            if (err.status === 429) {
              orpheusCool.hit()
              if (err.retryAfter) orpheusCool.until = Math.max(orpheusCool.until, Date.now() + err.retryAfter * 1000)
            }
          }
        }
        if (neuralReady()) return { ok: true, pcm: await neuralSpeak(t, mood) }
        if (settings.getSecret('gemini') && !quotaOut()) return { ok: true, pcm: await geminiSpeak(t) }
        return { ok: false, error: 'Groq Orpheus unavailable: using the Windows voice' }
      }
      if (p === 'neural' || (p === 'gemini' && quotaOut())) {
        if (!neuralReady()) return { ok: false, error: 'Edge Neural needs an Azure Speech key + region: using the Windows voice' }
        return { ok: true, pcm: await neuralSpeak(t, mood) }
      }
      if (settings.data.ttsProvider === 'elevenlabs') return { ok: true, pcm: await elevenTts(settings.getSecret('elevenlabs'), settings.data.elevenVoiceId, t) }
      if (settings.data.ttsProvider === 'gemini') return { ok: true, pcm: await geminiSpeak(t) }
      return { ok: false, error: 'system voice selected' }
    } catch (e) {
      console.warn('[tts]', (e as Error).message)
      return { ok: false, error: (e as Error).message }
    }
  })
  // thinking hum: a soft human "hmm... mm-hmm" in Luna's own voice, made once per voice and kept on disk
  const humMem = new Map<string, string>()
  ipcMain.handle('tts:hum', async () => {
    const s = settings.data
    const voiceOf: Record<string, string> = { groq: s.groqVoice, neural: s.neuralVoice || s.voice, gemini: s.voice, elevenlabs: s.elevenVoiceId }
    const key = `${s.ttsProvider}-${voiceOf[s.ttsProvider] ?? 'system'}`.replace(/[^\w.-]/g, '_')
    const file = join(app.getPath('userData'), 'hum', `${key}.b64`)
    if (humMem.has(key)) return { ok: true, pcm: humMem.get(key) }
    try {
      const pcm = fs.readFileSync(file, 'utf8')
      humMem.set(key, pcm)
      return { ok: true, pcm }
    } catch {
      // not made yet
    }
    const line = 'Hmmm... mm-hmm...'
    const tries: [string, () => Promise<string>][] = []
    if (settings.getSecret('groq') && !orpheusCool.active())
      tries.push(['groq', async () => (await groqTts(settings.getSecret('groq'), line, s.groqVoice, 'softly'))[0]])
    if (neuralReady()) tries.push(['neural', () => neuralSpeak(line, undefined, { rate: 0.82, pitch: -4 })])
    if (settings.getSecret('gemini') && !quotaOut()) tries.push(['gemini', () => geminiSpeak(`Hum softly and thoughtfully, very quietly, like someone pondering: ${line}`)])
    if (s.ttsProvider === 'elevenlabs' && settings.getSecret('elevenlabs')) tries.push(['elevenlabs', () => elevenTts(settings.getSecret('elevenlabs'), s.elevenVoiceId, line)])
    // the selected provider first, then whichever other voice is available
    tries.sort((a, b) => Number(b[0] === s.ttsProvider) - Number(a[0] === s.ttsProvider))
    for (const [engine, make] of tries) {
      try {
        const pcm = await make()
        if (!pcm) continue
        humMem.set(key, pcm)
        // only the selected voice's own hum is kept for good; a stand-in is re-made next launch
        if (engine === s.ttsProvider) {
          fs.mkdirSync(join(app.getPath('userData'), 'hum'), { recursive: true })
          fs.writeFileSync(file, pcm)
        }
        return { ok: true, pcm }
      } catch (e) {
        console.warn('[hum]', engine, (e as Error).message)
      }
    }
    return { ok: false }
  })
  // optional: newer API versions list prebuilt voices; the picker falls back to presets
  ipcMain.handle('voices:list', async () => {
    const key = settings.getSecret('gemini')
    if (!key) return []
    try {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/voices?type=prebuilt', {
        headers: { 'x-goog-api-key': key },
        signal: AbortSignal.timeout(5000)
      })
      if (!r.ok) return []
      const j = (await r.json()) as { voices?: { name?: string; voiceName?: string }[] }
      return (j.voices ?? []).map((v) => String(v.voiceName ?? v.name ?? '').split('/').pop()).filter(Boolean)
    } catch {
      return []
    }
  })
  ipcMain.handle('secrets:set', (_e, name: SecretName, value: string) => {
    if (!SECRET_NAMES.includes(name)) return false
    const ok = settings.setSecret(name, value)
    broadcastSettings()
    return ok
  })
  ipcMain.handle('router:test', () => brainTest(brainCfg()))
  ipcMain.handle('brain:models', async () => {
    const c = brainCfg()
    const preset = PROVIDERS[c.provider]
    const key = settings.getSecret(preset.secret)
    try {
      if (c.provider === 'google') {
        if (!key) return preset.models
        const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(6000) })
        const j = (await r.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] }
        const live = (j.models ?? []).filter((m) => m.supportedGenerationMethods?.includes('generateContent') && /gemini|gemma/.test(m.name) && !/tts|image|embedding|live|audio/.test(m.name)).map((m) => m.name.replace(/^models\//, ''))
        return [...new Set([...preset.models, ...live])]
      }
      const r = await fetch(`${(c.baseUrl || preset.baseUrl).replace(/\/+$/, '')}/models`, { headers: key ? { Authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(6000) })
      if (!r.ok) return preset.models
      const j = (await r.json()) as { data?: { id: string }[] }
      const live = (j.data ?? []).map((m) => m.id).filter((id) => !/whisper|orpheus|tts|guard|embed|moderation|playai|distil/i.test(id))
      return [...new Set([...preset.models, ...live])]
    } catch {
      return preset.models
    }
  })
  ipcMain.on('voice:quota', (_e, until: number) => {
    liveQuotaUntil = Number(until) || 0
  })
  ipcMain.handle('stt:transcribe', async (_e, pcm: string, quiet?: boolean) => {
    const r = await transcribeChain(Buffer.from(String(pcm), 'base64'))
    // one crisp line in Chat (at most every 30 s), then the mic simply listens again
    if (!r.ok && !quiet && Date.now() - sttNoticeAt > 30_000) {
      sttNoticeAt = Date.now()
      chat('system', `Voice: couldn't hear that (${r.why}). Still listening - try again.`)
    }
    return r
  })
  ipcMain.handle('stt:note', (_e, pcm: string) => transcribeChain(Buffer.from(String(pcm), 'base64')))
  ipcMain.handle('voice:fallbackTurn', async (_e, text: string) => {
    const t = String(text ?? '').slice(0, 2000)
    if (!t.trim()) return { ok: false, error: 'empty' }
    try {
      const cfg = settings.data.voiceEngine === 'groq' && !(brainCfg().provider === 'google' && quotaOut()) ? brainCfg() : fallbackBrainCfg()
      const r = await composeReply(t, cfg, true)
      lastMood = { mood: r.mood, at: Date.now() }
      return { ok: true, text: r.reply, mood: r.mood, sources: r.sources }
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  })
  ipcMain.handle('voice:test', async () => {
    const r = await probeLive(settings.getSecret('gemini'), settings.data.liveModel, {
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: settings.data.voice } } } },
      inputAudioTranscription: {},
      outputAudioTranscription: {}
    })
    if (r.ok && r.model !== settings.data.liveModel) console.log(`[luna] voice test: ${settings.data.liveModel} unavailable, ${r.model} works`)
    return r
  })
  ipcMain.handle('chat:history', () =>
    memory
      .recentTurns(60)
      // older replies may hold raw tool JSON: never show it
      .map((t) => ({ from: t.role, text: t.role === 'luna' ? extractToolCalls(parseChatReply(t.text).text, isTextTool).text : t.text, ts: t.ts }) satisfies ChatMessage)
      .filter((m) => m.text)
  )

  ipcMain.on('drawer:toggle', toggleDrawer)
  ipcMain.on('drawer:hide', hideDrawer)
  ipcMain.on('pet:drag-start', () => {
    if (!pet) return
    stopHop()
    const c = screen.getCursorScreenPoint()
    const b = pet.getBounds()
    drag = { cx: c.x, cy: c.y, wx: b.x, wy: b.y }
  })
  ipcMain.on('pet:drag-move', () => {
    if (!pet || !drag) return
    const c = screen.getCursorScreenPoint()
    const size = settings.data.size
    setPetBounds({ x: drag.wx + c.x - drag.cx, y: drag.wy + c.y - drag.cy, width: size, height: size })
    pet.webContents.send('drag-x', c.x)
  })
  ipcMain.on('pet:drag-end', () => {
    if (!pet || !drag) return
    drag = null
    setPetBounds(clampInside(pet.getBounds()))
    savePosition()
  })
  ipcMain.on('pet:hop', (_e, dx: number, dy: number, ms: number) => hop(dx, dy, ms))
  ipcMain.on('pet:resize-by', (_e, d: number) => {
    resizeTo(settings.data.size + d)
    broadcastSettings()
  })
  ipcMain.on('pet:resize-to', (_e, s: number) => {
    resizeTo(s)
    broadcastSettings()
  })
  ipcMain.on('pet:menu', showPetMenu)
  ipcMain.on('pet:trigger', (_e, action: string) => pet?.webContents.send('trigger', action))
  ipcMain.on('pet:say', (_e, text: string) => pet?.webContents.send('say', text))
  ipcMain.on('pet:busy', (_e, busy: boolean) => setBusy('pet', busy))
  ipcMain.on('pet:status', (_e, s: string) => drawer?.webContents.send('status', s))

  // voice
  ipcMain.handle('voice:config', (e) => {
    if (e.sender !== pet?.webContents) return { error: 'not allowed' }
    const apiKey = settings.getSecret('gemini')
    if (!apiKey) return { error: 'Add your Gemini API key in Settings to talk with me.' }
    const greetings = JSON.parse(memory.getMeta('greetings') ?? '[]') as string[]
    lastGreetingPending = true
    const decls = [...TOOL_DECLARATIONS, ...extraDeclarations]
    return {
      apiKey,
      model: settings.data.liveModel,
      models: liveModelChain(settings.data.liveModel),
      voice: settings.data.voice,
      systemInstruction: personaPrompt(settings.public(), memory.memoryPrompt(3000), greetings),
      // built-in Google Search grounding: Live searches by itself for anything current
      tools: [{ functionDeclarations: decls }, { googleSearch: {} }],
      alexaMaxTurns: settings.data.alexaMaxTurns,
      bridge: settings.data.alexaBridge
    }
  })
  ipcMain.handle('spotify:status', async () => {
    if (!spotify.connected) return { connected: false }
    try {
      return { connected: true, user: await spotify.me() }
    } catch (e) {
      return { connected: true, error: (e as Error).message }
    }
  })
  ipcMain.handle('spotify:connect', async () => {
    const id = settings.public().spotifyClientId.trim()
    if (!/^[0-9a-f]{32}$/i.test(id)) return { ok: false, error: 'Paste your Spotify app Client ID first (32 characters from developer.spotify.com).' }
    try {
      const t = await connectSpotify(id, (u) => void shell.openExternal(u))
      settings.setSecret('spotify', JSON.stringify(t))
      broadcastSettings()
      return { ok: true, user: await spotify.me().catch(() => '') }
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  })
  ipcMain.handle('spotify:disconnect', () => {
    settings.setSecret('spotify', '')
    broadcastSettings()
    return { ok: true }
  })
  ipcMain.on('chat:sources', (_e, sources: WebSource[], queries: string[]) => {
    const list = (Array.isArray(sources) ? sources : []).filter((s) => /^https?:\/\//.test(String(s?.uri))).slice(0, 6)
    const q = (Array.isArray(queries) ? queries : []).map(String).slice(0, 3)
    if (list.length || q.length) chat('system', `Searched Google${q.length ? `: ${q.join(' / ')}` : ''}`, list)
  })
  ipcMain.on('link:open', (_e, url: string) => {
    if (/^https:\/\//.test(String(url))) void shell.openExternal(String(url))
  })
  ipcMain.handle('tool:run', (_e, name: string, args: Record<string, unknown>) => tools.run(name, args ?? {}))
  ipcMain.on('conv:add', (_e, role: 'user' | 'luna', text: string) => {
    memory.addTurn(sessionId, role, text)
    if (role === 'luna' && lastGreetingPending) {
      lastGreetingPending = false
      const g = JSON.parse(memory.getMeta('greetings') ?? '[]') as string[]
      memory.setMeta('greetings', JSON.stringify([...g, text.slice(0, 120)].slice(-8)))
    }
    scheduleHygiene()
  })
  ipcMain.on('voice:idle', () => scheduleHygiene())
  ipcMain.on('voice:state', (_e, s: VoiceState) => {
    voiceState = s
    setBusy('voice', s.status === 'speaking' || s.bridge)
    drawer?.webContents.send('voice:state', s)
  })
  ipcMain.on('voice:command', (_e, cmd) => {
    if (cmd?.type === 'bridge') {
      settings.patch({ alexaBridge: !!cmd.on })
      broadcastSettings()
    }
    pet?.webContents.send('voice:command', cmd)
  })
  ipcMain.on('voice:transcript', (_e, t) => drawer?.webContents.send('voice:transcript', t))
  ipcMain.handle('wake:model-url', () =>
    fs.existsSync(join(modelDir(), VOSK_MODEL)) ? `luna-model://models/${VOSK_MODEL}` : null
  )
  ipcMain.handle('wake:download', () => downloadWakeModel())
  ipcMain.on('wake:focus', () => {
    if (pet && !pet.isVisible()) pet.showInactive()
    pet?.moveTop()
  })

  // chat + memory
  ipcMain.on('chat:send', (_e, text: string) => void handleChat(String(text).slice(0, 8000)))
  ipcMain.handle('memory:list', () => memory.listMemories())
  ipcMain.handle('memory:save', (_e, m: { id?: number; category: string; content: string }) => {
    if (m.id) memory.updateMemory(m.id, m.content, m.category)
    else memory.addMemory(m.category, m.content)
    send('memories-changed')
    return memory.listMemories()
  })
  ipcMain.handle('memory:delete', (_e, id: number) => {
    memory.deleteMemory(id)
    send('memories-changed')
    return memory.listMemories()
  })
  ipcMain.handle('memory:hygiene', () => hygiene())
  ipcMain.on('confirm:respond', (_e, id: string, approved: boolean) => void tools.resolve(id, approved, 'ui'))
}

// declarations added by later phases (vision, studio, screen, agent)
export const extraDeclarations: { name: string; description: string; parameters?: unknown }[] = []
export const ipcReady: ((deps: { tools: ToolHost; send: typeof send; chat: typeof chat }) => void)[] = []

function registerHotkeys(): void {
  if (!globalShortcut.register('Alt+Space', hotkeyTalk)) {
    if (!globalShortcut.register('Alt+Shift+Space', hotkeyTalk)) console.log('[luna] no talk hotkey could be registered')
    else console.log('[luna] Alt+Space unavailable, using Alt+Shift+Space')
  }
  globalShortcut.register('Alt+Shift+M', () => setMuted(!settings.data.muted))
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => showDrawer())

  app.whenReady().then(async () => {
    app.setAppUserModelId('com.indrajit.luna')
    loadDevEnv()
    settings.load()
    memory = new MemoryStore(join(app.getPath('userData'), 'luna-memory.db'))
    tools = new ToolHost({
      memory,
      chat: brain,
      homeCity: () => settings.data.city,
      spotify,
      showDoc: (d) => {
        drawer?.webContents.send('doc', d)
        showDrawer(false)
      },
      notifyChat: (t) => chat('system', t),
      notifyVoice,
      onConfirmations: (list) => {
        send('confirmations', list)
        if (list.length) showDrawer(false)
      }
    })
    tools.extra.update_app_setting = async (a) => {
      const r = settingPatch(String(a.setting ?? ''), a.value, settings.public())
      if ('error' in r) return { ok: false, error: r.error }
      applySettings(r.patch)
      send('settings:updated')
      return { ok: true, applied: r.patch }
    }
    tools.extra.search_web = async (a) => searchWeb(String(a.query ?? ''))
    tools.extra.recall_memory = async (a) => {
      const t = performance.now()
      const found = memory.recall(String(a.query ?? ''), 8)
      return { ok: true, ms: +(performance.now() - t).toFixed(2), memories: found.map((m) => `[${m.category}] ${m.content}`) }
    }

    // only mic/camera and screen capture (itself gated by the recorder) are granted
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
      cb(permission === 'media' || permission === 'display-capture' || permission === 'clipboard-sanitized-write')
    })
    protocol.handle('luna-model', (req) => {
      const name = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '')
      const file = join(modelDir(), name)
      if (!file.startsWith(modelDir()) || !fs.existsSync(file)) return new Response('not found', { status: 404 })
      return net.fetch(pathToFileURL(file).toString())
    })

    initGifs(() => settings.data.gifDir)
    wireIpc()
    initStudio({
      tools,
      send,
      loadView,
      webPreferences,
      attachKillSwitch,
      onKill,
      register: (w) => {
        extraWindows.push(w)
        w.on('closed', () => extraWindows.splice(extraWindows.indexOf(w), 1))
      }
    })
    initScreen({
      tools,
      pet: () => pet,
      drawer: () => drawer,
      send,
      chat,
      notifyVoice,
      loadView,
      webPreferences,
      onKill,
      setBusy,
      brain,
      register: (w) => {
        extraWindows.push(w)
        w.on('closed', () => extraWindows.splice(extraWindows.indexOf(w), 1))
      }
    })
    ipcMain.on('startup:set', (_e, on: boolean) => {
      if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!on, args: ['--hidden'] })
    })
    ipcMain.handle('startup:get', () => app.getLoginItemSettings().openAtLogin)
    for (const r of ipcReady) r({ tools, send, chat })
    initDocs(send)
    createPet()
    createDrawer()
    registerHotkeys()
    if (!settings.data.onboarded) drawer?.once('ready-to-show', () => showDrawer())

    tray = new Tray(trayIcon())
    tray.setToolTip('Luna')
    tray.on('click', () => toggleDrawer())
    buildTrayMenu()

    timers.push(setInterval(pollCursor, 50), setTimeout(pulse, 3000), setInterval(pulse, 15000))

    const refit = (): void => {
      if (pet) setPetBounds(clampInside(pet.getBounds()))
      fitToDisplay(drawer)
    }
    screen.on('display-removed', refit)
    screen.on('display-added', refit)
    screen.on('display-metrics-changed', refit)
  })

  app.on('before-quit', () => {
    quitting = true
    for (const t of timers) clearInterval(t)
    savePosition()
  })
  app.on('will-quit', () => {
    globalShortcut.unregisterAll()
    memory?.close()
  })
  app.on('window-all-closed', () => {
    // tray app: stay alive
  })
}
