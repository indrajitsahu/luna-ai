// Screen capture: DPI and multi-monitor aware snapshots, ~1 FPS watching with frame diffing,
// and a privacy shield that refuses capture while a sensitive app is in the foreground.
import { BrowserWindow, desktopCapturer, screen, type Display, type NativeImage } from 'electron'
import { winInput } from '../agent/winInput'

export interface Snapshot {
  jpeg: string // base64
  width: number
  height: number
  display: Display
}

export interface ShieldResult {
  blocked: boolean
  reason?: string
}

export function matchPrivacy(title: string, proc: string, keywords: string[]): string | null {
  const hay = `${title} ${proc}`.toLowerCase()
  const hit = keywords.map((k) => k.trim().toLowerCase()).find((k) => k && hay.includes(k))
  return hit ?? null
}

/** Mean absolute difference (0..1) between two equally sized BGRA bitmaps, sampled. */
export function frameDiff(a: Buffer, b: Buffer): number {
  if (a.length !== b.length || !a.length) return 1
  let sum = 0
  let n = 0
  for (let i = 0; i < a.length; i += 16) {
    sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])
    n += 3
  }
  return sum / (n * 255)
}

export class CaptureService {
  private watchTimer: NodeJS.Timeout | null = null
  private lastSmall: Buffer | null = null
  private shieldNotified = false
  watching = false

  constructor(
    private deps: {
      hideWindows: () => BrowserWindow[]
      privacyKeywords: () => string[]
      onFrame: (s: Snapshot) => void
      onShield: (reason: string) => void
      onState: () => void
    }
  ) {}

  displayForCursor(): Display {
    return screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  }

  async shield(): Promise<ShieldResult> {
    try {
      const fg = await winInput.foreground()
      const hit = matchPrivacy(fg.title, fg.process, this.deps.privacyKeywords())
      return hit ? { blocked: true, reason: `privacy shield: "${hit}" is in the foreground` } : { blocked: false }
    } catch {
      return { blocked: false }
    }
  }

  /** Raw full-resolution capture of one display (physical pixels). */
  async grab(display = this.displayForCursor()): Promise<NativeImage> {
    const w = Math.round(display.size.width * display.scaleFactor)
    const h = Math.round(display.size.height * display.scaleFactor)
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: w, height: h } })
    const src = sources.find((s) => s.display_id === String(display.id)) ?? sources[0]
    if (!src) throw new Error('no screen source available')
    return src.thumbnail
  }

  /** Snapshot with Luna's own windows hidden for a frame. maxWidth downscales for the model. */
  async snapshot(opts: { maxWidth?: number; quality?: number; display?: Display; hide?: boolean } = {}): Promise<Snapshot> {
    const display = opts.display ?? this.displayForCursor()
    const hidden: BrowserWindow[] = []
    if (opts.hide !== false) {
      for (const w of this.deps.hideWindows()) {
        if (w.isVisible() && w.getOpacity() > 0) {
          w.setOpacity(0)
          hidden.push(w)
        }
      }
      if (hidden.length) await new Promise((r) => setTimeout(r, 80))
    }
    let img: NativeImage
    try {
      img = await this.grab(display)
    } finally {
      for (const w of hidden) if (!w.isDestroyed()) w.setOpacity(1)
    }
    const maxW = opts.maxWidth ?? 1280
    const size = img.getSize()
    if (size.width > maxW) img = img.resize({ width: maxW, quality: 'good' })
    const out = img.getSize()
    return { jpeg: img.toJPEG(opts.quality ?? 70).toString('base64'), width: out.width, height: out.height, display }
  }

  startWatching(): void {
    if (this.watching) return
    this.watching = true
    this.lastSmall = null
    this.shieldNotified = false
    this.deps.onState()
    const tick = async (): Promise<void> => {
      if (!this.watching) return
      try {
        const sh = await this.shield()
        if (sh.blocked) {
          if (!this.shieldNotified) this.deps.onShield(sh.reason!)
          this.shieldNotified = true
          this.lastSmall = null
        } else {
          this.shieldNotified = false
          const display = this.displayForCursor()
          const raw = await this.grab(display)
          const small = raw.resize({ width: 96, height: 54 }).toBitmap()
          const changed = !this.lastSmall || frameDiff(small, this.lastSmall) > 0.012
          if (changed) {
            this.lastSmall = small
            let img = raw
            if (img.getSize().width > 1024) img = img.resize({ width: 1024, quality: 'good' })
            const s = img.getSize()
            this.deps.onFrame({ jpeg: img.toJPEG(55).toString('base64'), width: s.width, height: s.height, display })
          }
        }
      } catch (e) {
        console.log('[luna] watch frame failed:', (e as Error).message)
      }
      if (this.watching) this.watchTimer = setTimeout(() => void tick(), 1000)
    }
    void tick()
  }

  stopWatching(): void {
    if (!this.watching) return
    this.watching = false
    if (this.watchTimer) clearTimeout(this.watchTimer)
    this.watchTimer = null
    this.deps.onState()
  }
}
