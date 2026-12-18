import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { LunaApi } from '../shared/types'

function on<T>(channel: string, cb: (v: T) => void): () => void {
  const h = (_e: IpcRendererEvent, v: T): void => cb(v)
  ipcRenderer.on(channel, h)
  return () => ipcRenderer.removeListener(channel, h)
}

const view = new URLSearchParams(location.search).get('view') ?? 'pet'

const api: LunaApi = {
  view,
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.send('settings:set', patch),
  onSettings: (cb) => on('settings', cb),
  setSecret: (name, value) => ipcRenderer.invoke('secrets:set', name, value),
  testRouter: () => ipcRenderer.invoke('router:test'),
  testVoice: () => ipcRenderer.invoke('voice:test'),
  toggleDrawer: () => ipcRenderer.send('drawer:toggle'),
  hideDrawer: () => ipcRenderer.send('drawer:hide'),
  dragStart: () => ipcRenderer.send('pet:drag-start'),
  dragMove: () => ipcRenderer.send('pet:drag-move'),
  dragEnd: () => ipcRenderer.send('pet:drag-end'),
  onDragX: (cb) => on('drag-x', cb),
  setBusy: (b) => ipcRenderer.send('pet:busy', b),
  hop: (dx, dy, ms) => ipcRenderer.send('pet:hop', dx, dy, ms),
  resizeBy: (d) => ipcRenderer.send('pet:resize-by', d),
  resizeTo: (s) => ipcRenderer.send('pet:resize-to', s),
  petMenu: () => ipcRenderer.send('pet:menu'),
  listGifs: () => ipcRenderer.invoke('gifs:list'),
  saveSettings: () => ipcRenderer.invoke('settings:save'),
  onSettingsUpdated: (cb) => on('settings:updated', cb),
  tts: (text) => ipcRenderer.invoke('tts:speak', text),
  humClip: () => ipcRenderer.invoke('tts:hum'),
  transcribe: (pcm, quiet) => ipcRenderer.invoke('stt:transcribe', pcm, quiet),
  transcribeNote: (pcm) => ipcRenderer.invoke('stt:note', pcm),
  fallbackTurn: (text) => ipcRenderer.invoke('voice:fallbackTurn', text),
  voiceQuota: (until) => ipcRenderer.send('voice:quota', until),
  listVoices: () => ipcRenderer.invoke('voices:list'),
  listModels: () => ipcRenderer.invoke('brain:models'),
  openLink: (url) => ipcRenderer.send('link:open', url),
  spotifyStatus: () => ipcRenderer.invoke('spotify:status'),
  spotifyConnect: () => ipcRenderer.invoke('spotify:connect'),
  spotifyDisconnect: () => ipcRenderer.invoke('spotify:disconnect'),
  addSources: (s, q) => ipcRenderer.send('chat:sources', s, q),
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
  onStatus: (cb) => on('status', cb),

  getVoiceConfig: () => ipcRenderer.invoke('voice:config'),
  runTool: (name, args) => ipcRenderer.invoke('tool:run', name, args),
  addTurn: (role, text) => ipcRenderer.send('conv:add', role, text),
  voiceIdle: () => ipcRenderer.send('voice:idle'),
  setVoiceState: (s) => ipcRenderer.send('voice:state', s),
  onVoiceState: (cb) => on('voice:state', cb),
  onVoiceCommand: (cb) => on('voice:command', cb),
  voiceCommand: (cmd) => ipcRenderer.send('voice:command', cmd),
  transcript: (t) => ipcRenderer.send('voice:transcript', t),
  onTranscript: (cb) => on('voice:transcript', cb),
  wakeModelUrl: () => ipcRenderer.invoke('wake:model-url'),
  wakeFocus: () => ipcRenderer.send('wake:focus'),
  downloadWakeModel: () => ipcRenderer.invoke('wake:download'),
  onWakeProgress: (cb) => on('wake:progress', cb),

  sendChat: (text) => ipcRenderer.send('chat:send', text),
  chatHistory: () => ipcRenderer.invoke('chat:history'),
  docs: {
    list: () => ipcRenderer.invoke('docs:list'),
    read: (p) => ipcRenderer.invoke('docs:read', p),
    save: (p, c) => ipcRenderer.invoke('docs:save', p, c),
    create: (t) => ipcRenderer.invoke('docs:create', t),
    openFolder: () => ipcRenderer.send('docs:open-folder'),
    onChanged: (cb) => on('docs:changed', cb)
  },
  onChat: (cb) => on('chat', cb),
  listMemories: () => ipcRenderer.invoke('memory:list'),
  saveMemory: (m) => ipcRenderer.invoke('memory:save', m),
  deleteMemory: (id) => ipcRenderer.invoke('memory:delete', id),
  runHygiene: () => ipcRenderer.invoke('memory:hygiene'),
  onConfirmations: (cb) => on('confirmations', cb),
  respondConfirmation: (id, approved) => ipcRenderer.send('confirm:respond', id, approved),
  onDoc: (cb) => on('doc', cb),
  onMemoriesChanged: (cb) => on('memories-changed', cb),
  setLaunchAtStartup: (v) => ipcRenderer.send('startup:set', v),
  getLaunchAtStartup: () => ipcRenderer.invoke('startup:get'),
  studio: {
    getDiagram: () => ipcRenderer.invoke('studio:get'),
    onDiagram: (cb) => on('studio:diagram', cb),
    moveNode: (id, x, y, z) => ipcRenderer.send('studio:move', id, x, y, z),
    addNode: (label, type) => ipcRenderer.send('studio:add', label, type),
    connect: (from, to) => ipcRenderer.send('studio:connect', from, to),
    removeNode: (id) => ipcRenderer.send('studio:remove', id),
    exportDiagram: (format) => ipcRenderer.invoke('studio:export', format),
    onHandMode: (cb) => {
      void ipcRenderer.invoke('studio:hand-mode:get').then(cb)
      return on('studio:hand-mode', cb)
    },
    setHandMode: (m) => ipcRenderer.send('studio:hand-mode:set', m),
    onHandPaused: (cb) => {
      void ipcRenderer.invoke('studio:hand-paused:get').then(cb)
      return on('studio:hand-paused', cb)
    },
    setHandPaused: (p) => ipcRenderer.send('studio:hand-paused:set', p),
    handCommand: (c) => ipcRenderer.send('studio:hand-command', c),
    reportFocus: (p, t) => ipcRenderer.send('studio:focus', p, t),
    closeStudio: () => ipcRenderer.send('studio:close')
  },
  screen: {
    getState: () => ipcRenderer.invoke('screen:state'),
    onState: (cb) => on('screen:state', cb),
    watch: (v) => ipcRenderer.invoke('screen:watch', v),
    onFrame: (cb) => on('screen:frame', cb),
    toggleRecording: () => ipcRenderer.invoke('rec:toggle'),
    listRecordings: () => ipcRenderer.invoke('rec:list'),
    analyzeRecording: (name, mode, frames) => ipcRenderer.invoke('rec:analyze', name, mode, frames),
    onRecStart: (cb) => on('rec:start', cb),
    onRecStop: (cb) => on('rec:stop', cb),
    recChunk: (buf) => ipcRenderer.send('rec:chunk', buf),
    recDone: () => ipcRenderer.send('rec:done'),
    recError: (msg) => ipcRenderer.send('rec:error', msg),
    runAgent: (task) => ipcRenderer.invoke('agent:run', task),
    stopAgent: () => ipcRenderer.send('agent:stop'),
    resumeAgent: () => ipcRenderer.send('agent:resume'),
    onOverlay: (cb) => on('agent:overlay', cb)
  }
}

contextBridge.exposeInMainWorld('luna', api)
