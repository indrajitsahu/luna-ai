import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  powerMonitor,
  screen,
  Tray,
  type Rectangle
} from 'electron'
import { join } from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import type { LunaSettings, SystemPulse } from '../shared/types'

const DRAWER_W = 420
const DRAWER_H = 640
const MIN_SIZE = 160
const MAX_SIZE = 520

interface Stored extends LunaSettings {
  x?: number
  y?: number
}

const storePath = (): string => join(app.getPath('userData'), 'luna-settings.json')

function loadStore(): Stored {
  const def: Stored = { muted: false, roaming: true, size: 280 }
  try {
    return { ...def, ...JSON.parse(fs.readFileSync(storePath(), 'utf8')) }
  } catch {
    return def
  }
}

let store: Stored
let pet: BrowserWindow | null = null
let drawer: BrowserWindow | null = null
let tray: Tray | null = null
let quitting = false

function saveStore(): void {
  if (pet && !pet.isDestroyed()) {
    const b = pet.getBounds()
    store.x = b.x
    store.y = b.y
  }
  try {
    fs.writeFileSync(storePath(), JSON.stringify(store))
  } catch {
    // non-fatal
  }
}

function settings(): LunaSettings {
  return { muted: store.muted, roaming: store.roaming, size: store.size }
}

function send(channel: string, ...args: unknown[]): void {
  for (const w of [pet, drawer]) if (w && !w.isDestroyed()) w.webContents.send(channel, ...args)
}

function broadcastSettings(): void {
  send('settings', settings())
  buildTrayMenu()
}

function loadView(win: BrowserWindow, view: 'pet' | 'drawer'): void {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged) {
    win.webContents.on('console-message', (e) => {
      if (e.level === 'warning' || e.level === 'error') console.log(`[${view}:${e.level}] ${e.message}`)
    })
    win.webContents.on('render-process-gone', (_e, d) => console.log(`[${view}] renderer gone: ${d.reason}`))
  }
  if (!app.isPackaged && devUrl) win.loadURL(`${devUrl}?view=${view}`)
  else win.loadFile(join(__dirname, '../renderer/index.html'), { query: { view } })
}

const webPreferences = {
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
  // setBounds with explicit size avoids DPI drift that setPosition can cause on Windows
  pet?.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: store.size, height: store.size })
  if (drawer?.isVisible()) positionDrawer()
}

// ---------- windows ----------

function createPet(): void {
  const size = store.size
  let bounds: Rectangle =
    store.x !== undefined && store.y !== undefined
      ? { x: store.x, y: store.y, width: size, height: size }
      : defaultPetBounds(size)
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
}

function createDrawer(): void {
  drawer = new BrowserWindow({
    width: DRAWER_W,
    height: DRAWER_H,
    minWidth: 340,
    minHeight: 420,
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
  loadView(drawer, 'drawer')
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
}

function showDrawer(): void {
  if (!drawer) return
  if (pet && !pet.isVisible()) pet.showInactive()
  positionDrawer()
  drawer.show()
  drawer.focus()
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

// ---------- kill switch (Esc Esc) ----------

let lastEsc = 0

function escPressed(): void {
  const now = Date.now()
  if (now - lastEsc < 450) {
    lastEsc = 0
    send('kill')
  } else lastEsc = now
}

function attachKillSwitch(win: BrowserWindow): void {
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape' && !input.isAutoRepeat) escPressed()
  })
}

// While Luna is busy (speaking / running something) Esc is captured system-wide so
// Esc Esc works from any app; otherwise it is released so normal Esc is untouched.
let escGlobal = false
function setBusy(busy: boolean): void {
  if (busy && !escGlobal) escGlobal = globalShortcut.register('Escape', escPressed)
  else if (!busy && escGlobal) {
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
      saveStore()
    }
  }, 16)
}

function resizeBy(delta: number): void {
  if (!pet) return
  const b = pet.getBounds()
  const size = Math.round(Math.min(MAX_SIZE, Math.max(MIN_SIZE, store.size + delta)))
  if (size === store.size) return
  const cx = b.x + b.width / 2
  const cy = b.y + b.height / 2
  store.size = size
  setPetBounds(clampInside({ x: cx - size / 2, y: cy - size / 2, width: size, height: size }))
  saveStore()
  broadcastSettings()
}

function resetPosition(): void {
  stopHop()
  setPetBounds(defaultPetBounds(store.size))
  pet?.showInactive()
  saveStore()
}

// ---------- cursor + system pulse ----------

let lastCursor = ''
function pollCursor(): void {
  if (!pet || !pet.isVisible()) return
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
  const p: SystemPulse = { cpu: cpuLoad(), onBattery: powerMonitor.isOnBatteryPower() }
  pet?.webContents.send('pulse', p)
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

function buildTrayMenu(): void {
  if (!tray) return
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: 'Wake Luna',
        click: () => {
          pet?.showInactive()
          store.muted = false
          saveStore()
          broadcastSettings()
          send('wake')
        }
      },
      {
        label: 'Mute / Sleep',
        type: 'checkbox',
        checked: store.muted,
        click: (item) => {
          store.muted = item.checked
          saveStore()
          broadcastSettings()
        }
      },
      { label: 'Open Workspace', accelerator: hotkey ?? undefined, click: showDrawer },
      {
        label: 'Desktop Roaming',
        type: 'checkbox',
        checked: store.roaming,
        click: (item) => {
          store.roaming = item.checked
          saveStore()
          broadcastSettings()
        }
      },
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

// ---------- app ----------

let hotkey: string | null = null

function registerHotkey(): void {
  for (const key of ['Alt+Space', 'Alt+Shift+Space']) {
    if (globalShortcut.register(key, toggleDrawer)) {
      hotkey = key
      if (key !== 'Alt+Space') console.log(`[luna] Alt+Space unavailable, using ${key}`)
      return
    }
  }
  console.log('[luna] no global hotkey could be registered')
}

function wireIpc(): void {
  ipcMain.handle('settings:get', () => settings())
  ipcMain.on('settings:set', (_e, patch: Partial<LunaSettings>) => {
    if (typeof patch.muted === 'boolean') store.muted = patch.muted
    if (typeof patch.roaming === 'boolean') store.roaming = patch.roaming
    if (typeof patch.size === 'number') resizeBy(patch.size - store.size)
    saveStore()
    broadcastSettings()
  })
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
    setPetBounds({ x: drag.wx + c.x - drag.cx, y: drag.wy + c.y - drag.cy, width: store.size, height: store.size })
    pet.webContents.send('drag-x', c.x)
  })
  ipcMain.on('pet:drag-end', () => {
    if (!pet || !drag) return
    drag = null
    setPetBounds(clampInside(pet.getBounds()))
    saveStore()
  })
  ipcMain.on('pet:hop', (_e, dx: number, dy: number, ms: number) => hop(dx, dy, ms))
  ipcMain.on('pet:resize-by', (_e, d: number) => resizeBy(d))
  ipcMain.on('pet:trigger', (_e, action: string) => pet?.webContents.send('trigger', action))
  ipcMain.on('pet:say', (_e, text: string) => pet?.webContents.send('say', text))
  ipcMain.on('pet:busy', (_e, busy: boolean) => setBusy(busy))
  ipcMain.on('pet:status', (_e, s: string) => drawer?.webContents.send('status', s))
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', showDrawer)

  app.whenReady().then(() => {
    app.setAppUserModelId('com.indrajit.luna')
    store = loadStore()
    wireIpc()
    createPet()
    createDrawer()
    registerHotkey()

    tray = new Tray(trayIcon())
    tray.setToolTip('Luna')
    tray.on('click', toggleDrawer)
    buildTrayMenu()

    setInterval(pollCursor, 50)
    setTimeout(pulse, 3000)
    setInterval(pulse, 15000)

    screen.on('display-removed', () => pet && setPetBounds(clampInside(pet.getBounds())))
  })

  app.on('before-quit', () => {
    quitting = true
    saveStore()
  })
  app.on('will-quit', () => globalShortcut.unregisterAll())
  app.on('window-all-closed', () => {
    // tray app: stay alive
  })
}
