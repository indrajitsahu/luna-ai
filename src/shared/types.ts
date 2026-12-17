export type TestAction =
  | 'curious'
  | 'play'
  | 'fight'
  | 'angry'
  | 'dizzy'
  | 'sleep'
  | 'focus'
  | 'happy'
  | 'speak'
  | string

export interface LunaSettings {
  muted: boolean
  roaming: boolean
  size: number
}

export interface SystemPulse {
  cpu: number
  onBattery: boolean
}

export interface CursorInfo {
  // cursor position relative to pet window center, in px
  dx: number
  dy: number
  // pet window size
  size: number
}

export interface ChatMessage {
  from: 'user' | 'luna'
  text: string
  ts: number
}

export interface LunaApi {
  view: 'pet' | 'drawer'
  getSettings(): Promise<LunaSettings>
  setSettings(patch: Partial<LunaSettings>): void
  onSettings(cb: (s: LunaSettings) => void): () => void
  toggleDrawer(): void
  dragStart(): void
  dragMove(): void
  setBusy(busy: boolean): void
  dragEnd(): void
  onDragX(cb: (x: number) => void): () => void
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
  hideDrawer(): void
  sendStatus(s: string): void
  onStatus(cb: (s: string) => void): () => void
}
