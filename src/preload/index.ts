import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { LunaApi } from '../shared/types'

function on<T>(channel: string, cb: (v: T) => void): () => void {
  const h = (_e: IpcRendererEvent, v: T): void => cb(v)
  ipcRenderer.on(channel, h)
  return () => ipcRenderer.removeListener(channel, h)
}

const view = new URLSearchParams(location.search).get('view') === 'drawer' ? 'drawer' : 'pet'

const api: LunaApi = {
  view,
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.send('settings:set', patch),
  onSettings: (cb) => on('settings', cb),
  toggleDrawer: () => ipcRenderer.send('drawer:toggle'),
  hideDrawer: () => ipcRenderer.send('drawer:hide'),
  dragStart: () => ipcRenderer.send('pet:drag-start'),
  dragMove: () => ipcRenderer.send('pet:drag-move'),
  setBusy: (b) => ipcRenderer.send('pet:busy', b),
  dragEnd: () => ipcRenderer.send('pet:drag-end'),
  onDragX: (cb) => on('drag-x', cb),
  hop: (dx, dy, ms) => ipcRenderer.send('pet:hop', dx, dy, ms),
  resizeBy: (d) => ipcRenderer.send('pet:resize-by', d),
  onCursor: (cb) => on('cursor', cb),
  onPulse: (cb) => on('pulse', cb),
  onKill: (cb) => on('kill', cb),
  onFocusMode: (cb) => on('focus-mode', cb),
  onWake: (cb) => on('wake', cb),
  trigger: (a) => ipcRenderer.send('pet:trigger', a),
  onTrigger: (cb) => on('trigger', cb),
  say: (t) => ipcRenderer.send('pet:say', t),
  onSay: (cb) => on('say', cb),
  onDrawerVisible: (cb) => on('drawer-visible', cb),
  sendStatus: (s) => ipcRenderer.send('pet:status', s),
  onStatus: (cb) => on('status', cb)
}

contextBridge.exposeInMainWorld('luna', api)
