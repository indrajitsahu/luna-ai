export type TestAction = string

export type SpeechStyle = 'casual' | 'balanced' | 'formal' | 'hinglish'

export interface LunaSettings {
  muted: boolean
  roaming: boolean
  size: number
  petVisual: import('./gifs').PetVisual
  gifDir: string
  edgeResize: boolean
  thinkingHum: boolean
  ttsProvider: 'neural' | 'groq' | 'gemini' | 'elevenlabs' | 'system'
  /** Edge Neural voice name ('' = follow language and Luna's gender) */
  neuralVoice: string
  /** Groq Orpheus voice */
  groqVoice: string
  /** Windows voice for the system read-aloud ('' = best match for the language) */
  systemVoice: string
  /** voice conversation engine: Gemini Live native audio, or Groq Whisper + text brain + read-aloud voice */
  voiceEngine: 'live' | 'groq'
  /** Azure Speech region for the neural voices, e.g. centralindia */
  azureRegion: string
  elevenVoiceId: string
  /** Spotify app Client ID (public in PKCE, not a secret) */
  spotifyClientId: string
  /** voice tone sliders, 0..100 with 50 neutral */
  voiceSoftness: number
  voiceTreble: number
  voicePace: number
  voiceExpressiveness: number
  userName: string
  city: string
  liveModel: string
  textProvider: import('./providers').ProviderId
  voice: string
  routerBaseUrl: string
  routerModel: string
  visionModel: string
  humor: number
  playfulness: number
  nudge: number
  speechStyle: SpeechStyle
  wakeWord: boolean
  alexaBridge: boolean
  alexaMaxTurns: number
  onboarded: boolean
  // Phase 4
  dryRun: boolean
  agentMaxSteps: number
  agentPlanner: 'gemini' | 'router'
  agentModel: string
  recordMic: boolean
  recordSystemAudio: boolean
  privacyKeywords: string[]
  // secret presence flags (values never leave main except the Live key for the pet window)
  hasGeminiKey: boolean
  hasRouterKey: boolean
  hasSpotifyToken: boolean
  secretsSet: SecretName[]
}

export type SecretName = 'gemini' | 'router' | 'spotify' | 'groq' | 'openrouter' | 'openai' | 'custom' | 'elevenlabs' | 'tavily' | 'azure'
export const SECRET_NAMES: SecretName[] = ['gemini', 'router', 'spotify', 'groq', 'openrouter', 'openai', 'custom', 'elevenlabs', 'tavily', 'azure']

export interface SystemPulse {
  cpu: number
  onBattery: boolean
}

export interface CursorInfo {
  dx: number
  dy: number
  size: number
}

export interface WebSource {
  title: string
  uri: string
}

export interface ChatMessage {
  from: 'user' | 'luna' | 'system'
  text: string
  ts: number
  sources?: WebSource[]
  /** quoted message or highlighted excerpt this message replies to */
  quote?: string
}

export interface MemoryItem {
  id: number
  category: string
  content: string
  created: number
  updated: number
}

export type VoiceStatus = 'off' | 'connecting' | 'listening' | 'speaking' | 'error'

export type WakeState = 'off' | 'downloading' | 'loading' | 'listening' | 'error'

export interface VoiceState {
  status: VoiceStatus
  bridge: boolean
  interview: boolean
  wake: WakeState
  wakeDetail?: string
  model?: string
  detail?: string
}

export interface VoiceConfig {
  apiKey: string
  model: string
  models: string[]
  voice: string
  systemInstruction: string
  tools: unknown[]
  alexaMaxTurns: number
  bridge: boolean
}

export interface ToolResult {
  ok: boolean
  [k: string]: unknown
}

export interface PendingConfirmation {
  id: string
  tool: string
  summary: string
  reason: string
  created: number
}

export interface DocPayload {
  path: string
  content: string
  kind: 'md' | 'txt' | 'html'
}

export interface DocFile {
  name: string
  path: string
  size: number
  mtime: number
}

export interface DocsApi {
  list(): Promise<{ dir: string; files: DocFile[] }>
  read(path: string): Promise<ToolResult>
  save(path: string, content: string): Promise<ToolResult>
  create(title: string): Promise<ToolResult>
  openFolder(): void
  onChanged(cb: () => void): () => void
}

export interface LunaApi {
  view: string
  getSettings(): Promise<LunaSettings>
  setSettings(patch: Partial<LunaSettings>): void
  onSettings(cb: (s: LunaSettings) => void): () => void
  setSecret(name: SecretName, value: string): Promise<boolean>
  testRouter(): Promise<ToolResult>
  testVoice(): Promise<ToolResult>
  toggleDrawer(): void
  hideDrawer(): void
  dragStart(): void
  dragMove(): void
  dragEnd(): void
  onDragX(cb: (x: number) => void): () => void
  setBusy(busy: boolean): void
  hop(dx: number, dy: number, ms: number): void
  resizeBy(delta: number): void
  resizeTo(size: number): void
  petMenu(): void
  listGifs(): Promise<import('./gifs').GifInfo[]>
  saveSettings(): Promise<{ ok: boolean }>
  onSettingsUpdated(cb: () => void): () => void
  /** read-aloud audio: one 24 kHz PCM16 clip, or several chunks (Groq) to crossfade */
  tts(text: string): Promise<{ ok: boolean; pcm?: string; chunks?: string[]; error?: string }>
  /** a short soft "hmm... mm-hmm" in Luna's current voice (24 kHz PCM16 base64), cached per voice */
  humClip(): Promise<{ ok: boolean; pcm?: string }>
  /** fallback voice: 16 kHz PCM16 (base64) to text via Groq Whisper; ok:false when no Groq key */
  transcribe(pcm: string, quiet?: boolean): Promise<{ ok: boolean; text?: string; engine?: string; error?: string }>
  /** chat voice note (16 kHz PCM16 base64): Groq Whisper, else Gemini */
  transcribeNote(pcm: string): Promise<{ ok: boolean; text?: string; engine?: string; error?: string }>
  /** fallback voice: one spoken turn through the text brain (never Gemini when quota is out) */
  fallbackTurn(text: string): Promise<{ ok: boolean; text?: string; mood?: string; sources?: WebSource[]; error?: string }>
  /** Gemini Live quota cooldown end (ms epoch), so speech skips Gemini TTS meanwhile */
  voiceQuota(until: number): void
  listVoices(): Promise<string[]>
  /** model ids the current provider offers (live list when reachable, else presets) */
  listModels(): Promise<string[]>
  openLink(url: string): void
  spotifyStatus(): Promise<{ connected: boolean; user?: string; error?: string }>
  spotifyConnect(): Promise<{ ok: boolean; user?: string; error?: string }>
  spotifyDisconnect(): Promise<{ ok: boolean }>
  addSources(sources: WebSource[], queries: string[]): void
  onCursor(cb: (c: CursorInfo) => void): () => void
  onPulse(cb: (p: SystemPulse) => void): () => void
  onKill(cb: () => void): () => void
  onFocusMode(cb: (on: boolean) => void): () => void
  onWake(cb: () => void): () => void
  trigger(action: TestAction): void
  onTrigger(cb: (action: TestAction) => void): () => void
  say(text: string): void
  onSay(cb: (text: string) => void): () => void
  onDrawerVisible(cb: (visible: boolean) => void): () => void
  sendStatus(s: string): void
  onStatus(cb: (s: string) => void): () => void

  // voice (pet window)
  getVoiceConfig(): Promise<VoiceConfig | { error: string }>
  runTool(name: string, args: Record<string, unknown>): Promise<ToolResult>
  addTurn(role: 'user' | 'luna', text: string): void
  voiceIdle(): void
  setVoiceState(s: VoiceState): void
  onVoiceState(cb: (s: VoiceState) => void): () => void
  onVoiceCommand(cb: (cmd: { type: 'start' | 'stop' | 'text' | 'bridge'; text?: string; on?: boolean }) => void): () => void
  voiceCommand(cmd: { type: 'start' | 'stop' | 'text' | 'bridge'; text?: string; on?: boolean }): void
  transcript(t: { from: 'user' | 'luna'; text: string; final: boolean }): void
  onTranscript(cb: (t: { from: 'user' | 'luna'; text: string; final: boolean }) => void): () => void
  wakeModelUrl(): Promise<string | null>
  wakeFocus(): void
  downloadWakeModel(): Promise<ToolResult>
  onWakeProgress(cb: (p: { received: number; total: number }) => void): () => void

  // chat + memory (drawer)
  sendChat(text: string): void
  chatHistory(): Promise<ChatMessage[]>
  docs: DocsApi
  onChat(cb: (m: ChatMessage) => void): () => void
  listMemories(): Promise<MemoryItem[]>
  saveMemory(m: { id?: number; category: string; content: string }): Promise<MemoryItem[]>
  deleteMemory(id: number): Promise<MemoryItem[]>
  runHygiene(): Promise<ToolResult>
  onConfirmations(cb: (list: PendingConfirmation[]) => void): () => void
  respondConfirmation(id: string, approved: boolean): void
  onDoc(cb: (d: DocPayload) => void): () => void
  onMemoriesChanged(cb: () => void): () => void
  studio: StudioApi
  screen: ScreenApi
  setLaunchAtStartup(on: boolean): void
  getLaunchAtStartup(): Promise<boolean>

}

// ---------- Phase 3: 3D Studio ----------

export type NodeType = 'Service' | 'Database' | 'Cache' | 'Queue' | 'Client' | 'AI Agent'

export interface DiagramNode {
  id: string
  label: string
  type: NodeType
  color: string
  x: number
  y: number
  z: number
}

export interface DiagramEdge {
  id: string
  from: string
  to: string
  label?: string
}

export interface Diagram {
  nodes: DiagramNode[]
  edges: DiagramEdge[]
}

export interface StudioApi {
  getDiagram(): Promise<Diagram>
  onDiagram(cb: (d: Diagram) => void): () => void
  moveNode(id: string, x: number, y: number, z: number): void
  addNode(label: string, type: NodeType): void
  connect(from: string, to: string): void
  removeNode(id: string): void
  exportDiagram(format: 'png' | 'json' | 'mermaid'): Promise<ToolResult>
  onHandMode(cb: (mode: 'studio' | 'pet' | 'off') => void): () => void
  setHandMode(mode: 'studio' | 'pet' | 'off'): void
  onHandPaused(cb: (paused: boolean) => void): () => void
  setHandPaused(paused: boolean): void
  handCommand(cmd: import('./handCommands').HandCommand): void
  /** hand cursor position on the diagram plane and the nodes touched last, for "add a node here" / "connect these two" */
  reportFocus(point: { x: number; y: number; z: number } | null, touched: string[]): void
  closeStudio(): void
}

// ---------- Phase 4: screen + agent ----------

export interface ScreenState {
  watching: boolean
  recording: boolean
  recordingStart: number
  agent: 'idle' | 'running' | 'paused'
  agentTask: string
}

export interface RecordingInfo {
  name: string
  size: number
  mtime: number
  hasAnalysis: boolean
}

export interface AgentOverlayState {
  active: boolean
  step?: number
  maxSteps?: number
  label?: string
  reticle?: { nx: number; ny: number } | null
  mode?: 'dry' | 'live'
  paused?: boolean
}

export interface ScreenApi {
  getState(): Promise<ScreenState>
  onState(cb: (s: ScreenState) => void): () => void
  watch(on: boolean): Promise<ToolResult>
  onFrame(cb: (jpeg: string) => void): () => void
  toggleRecording(): Promise<ToolResult>
  listRecordings(): Promise<RecordingInfo[]>
  analyzeRecording(name: string, mode: 'summary' | 'debug' | 'macro', frames: string[]): Promise<ToolResult>
  onRecStart(cb: (o: { mic: boolean; systemAudio: boolean }) => void): () => void
  onRecStop(cb: () => void): () => void
  recChunk(buf: ArrayBuffer): void
  recDone(): void
  recError(msg: string): void
  runAgent(task: string): Promise<ToolResult>
  stopAgent(): void
  resumeAgent(): void
  onOverlay(cb: (s: AgentOverlayState) => void): () => void
}
