export type TestAction = string

export type SpeechStyle = 'casual' | 'balanced' | 'formal' | 'hinglish'

export interface LunaSettings {
  muted: boolean
  roaming: boolean
  size: number
  userName: string
  city: string
  liveModel: string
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
  privacyKeywords: string[]
  // secret presence flags (values never leave main except the Live key for the pet window)
  hasGeminiKey: boolean
  hasRouterKey: boolean
  hasSpotifyToken: boolean
}

export type SecretName = 'gemini' | 'router' | 'spotify'

export interface SystemPulse {
  cpu: number
  onBattery: boolean
}

export interface CursorInfo {
  dx: number
  dy: number
  size: number
}

export interface ChatMessage {
  from: 'user' | 'luna' | 'system'
  text: string
  ts: number
}

export interface MemoryItem {
  id: number
  category: string
  content: string
  created: number
  updated: number
}

export type VoiceStatus = 'off' | 'connecting' | 'listening' | 'speaking' | 'error'

export interface VoiceState {
  status: VoiceStatus
  bridge: boolean
  interview: boolean
  wake: 'off' | 'loading' | 'ready' | 'missing-model' | 'error'
  detail?: string
}

export interface VoiceConfig {
  apiKey: string
  model: string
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

export interface LunaApi {
  view: string
  getSettings(): Promise<LunaSettings>
  setSettings(patch: Partial<LunaSettings>): void
  onSettings(cb: (s: LunaSettings) => void): () => void
  setSecret(name: SecretName, value: string): Promise<boolean>
  testRouter(): Promise<ToolResult>
  toggleDrawer(): void
  hideDrawer(): void
  dragStart(): void
  dragMove(): void
  dragEnd(): void
  onDragX(cb: (x: number) => void): () => void
  setBusy(busy: boolean): void
  hop(dx: number, dy: number, ms: number): void
  resizeBy(delta: number): void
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
  downloadWakeModel(): Promise<ToolResult>

  // chat + memory (drawer)
  sendChat(text: string): void
  onChat(cb: (m: ChatMessage) => void): () => void
  listMemories(): Promise<MemoryItem[]>
  saveMemory(m: { id?: number; category: string; content: string }): Promise<MemoryItem[]>
  deleteMemory(id: number): Promise<MemoryItem[]>
  runHygiene(): Promise<ToolResult>
  onConfirmations(cb: (list: PendingConfirmation[]) => void): () => void
  respondConfirmation(id: string, approved: boolean): void
  onDoc(cb: (d: DocPayload) => void): () => void
  onMemoriesChanged(cb: () => void): () => void

}
