import type { FaceEngine } from './FaceEngine'
import { MOODS, NEUTRAL, resolve, type Expr, type FaceParams } from './expressions'
import type { CursorInfo, SystemPulse } from '../shared/types'

type Step = Generator<number, void, unknown>
type GestureFn = (b: BehaviorEngine) => Step

export type PetState = 'idle' | 'focus' | 'sleep' | 'dizzy'

export interface BehaviorHost {
  hop(dx: number, dy: number, ms: number): void
  setBusy(busy: boolean): void
}

interface Running {
  name: string
  gen: Step
  wait: number
  priority: number
}

const rand = (a: number, b: number): number => a + Math.random() * (b - a)
const pick = <T>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)]
const sign = (): number => (Math.random() < 0.5 ? -1 : 1)
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))

// Priorities: idle 1, poke 2, test dock 3, dizzy 4, sleep/wake 5
const P_IDLE = 1
const P_POKE = 2
const P_TEST = 3
const P_DIZZY = 4
const P_SYSTEM = 5

export class BehaviorEngine {
  state: PetState = 'idle'
  gestureMood: string | null = null
  idleMood = 'calm'
  overlay: Partial<FaceParams> = {}
  anger = 0
  roaming = true
  muted = false
  drowsy = false
  speaking = false
  cpu = 0
  battery: number | null = null
  t = 0
  onStatus?: (s: string) => void

  private running: Running | null = null
  private nextIdle = 2.5
  private pokes: number[] = []
  private lastPoke = -10
  private wasAngry = false
  private cursorNear = false
  private cursorGaze = { x: 0, y: 0 }
  private wander = { x: 0, y: 0 }
  private nextWander = 1
  private rub = 0
  private amp = 0
  private bump = 0
  private extAmp = 0
  private extAt = -10
  private utter: SpeechSynthesisUtterance | null = null
  private speechDeadline = 0
  private nextZ = 0.5
  private nextFume = 0
  private focusUntil = 0
  private dragging = false
  private dragVel = 0
  private lastDrag: { x: number; t: number } | null = null
  private dragDir = 0
  private revX = 0
  private reversals: number[] = []
  private dizzyCooldown = 0
  private motionHits: number[] = []
  private lastStatus = ''

  constructor(
    readonly face: FaceEngine,
    readonly host: BehaviorHost
  ) {
    face.onTick = (dt) => this.update(dt)
  }

  // ---------- gesture plumbing ----------

  get petting(): boolean {
    return this.rub > 0.5
  }

  get gestureName(): string | null {
    return this.running?.name ?? null
  }

  play(name: string, priority = P_IDLE): boolean {
    const fn = GESTURES[name]
    if (!fn) return false
    if (this.running && this.running.priority > priority) return false
    this.endGesture()
    this.running = { name, gen: fn(this), wait: 0, priority }
    return true
  }

  private endGesture(): void {
    this.running = null
    this.overlay = {}
    this.gestureMood = null
  }

  ov(e: Expr): void {
    Object.assign(this.overlay, resolve(e))
  }

  clearOv(): void {
    this.overlay = {}
  }

  baseMood(): string {
    if (this.state === 'sleep') return 'asleep'
    if (this.state === 'dizzy') return 'dizzy'
    if (this.anger >= 0.75) return 'fuming'
    if (this.anger >= 0.5) return 'angry'
    if (this.anger >= 0.25) return 'annoyed'
    if (this.state === 'focus') return 'focus'
    if (this.dragging) return 'excited'
    if (this.rub > 0.5) return 'happy'
    if (this.drowsy) return 'drowsy'
    return this.idleMood
  }

  // ---------- main loop ----------

  update(dt: number): void {
    this.t += dt
    const r = this.running
    if (r) {
      r.wait -= dt * 1000
      while (this.running === r && r.wait <= 0) {
        const n = r.gen.next()
        if (n.done) {
          if (this.running === r) this.endGesture()
        } else r.wait += n.value
      }
    }

    // anger cools after 2s without pokes; petting cools much faster
    if (this.anger > 0 && this.t - this.lastPoke > 2) {
      this.anger = Math.max(0, this.anger - dt * (this.rub > 0.4 ? 0.45 : 0.09))
    }
    if (this.anger >= 0.5) this.wasAngry = true
    if (this.wasAngry && this.anger < 0.25 && !this.running && this.state !== 'sleep') {
      this.wasAngry = false
      this.play('sheepish', P_POKE)
    }
    if (this.anger >= 0.75) {
      this.nextFume -= dt
      if (this.nextFume <= 0) {
        this.face.emit(Math.random() < 0.5 ? 'puff' : 'vein', { count: Math.random() < 0.5 ? 2 : 1 })
        this.nextFume = rand(0.5, 1.1)
      }
    }
    this.rub = Math.max(0, this.rub - dt * 0.5)

    if (this.state === 'focus' && this.t > this.focusUntil) this.state = 'idle'

    if (this.state === 'idle' && !this.running && this.anger < 0.25 && !this.speaking && !this.dragging) {
      this.nextIdle -= dt
      if (this.nextIdle <= 0) {
        this.pickIdle()
        this.nextIdle = rand(2.5, 7)
      }
    }

    if (this.state === 'sleep') {
      this.nextZ -= dt
      if (this.nextZ <= 0) {
        this.face.emit('zzz')
        this.nextZ = rand(1.4, 2.1)
      }
    }

    this.nextWander -= dt
    if (this.nextWander <= 0) {
      this.wander =
        Math.random() < 0.35 ? { x: 0, y: 0 } : { x: rand(-0.55, 0.55), y: rand(-0.35, 0.3) }
      this.nextWander = rand(0.8, 3)
    }

    this.updateSpeech(dt)
    this.compose()
    this.status()
  }

  private compose(): void {
    const moodName = this.gestureMood ?? this.baseMood()
    const mood = resolve(MOODS[moodName] ?? {})
    const t: FaceParams = { ...NEUTRAL, ...mood, ...this.overlay }

    const fixedGaze = 'gazeX' in this.overlay || 'gazeX' in mood
    if (!fixedGaze && this.state !== 'sleep') {
      const g = this.cursorNear ? this.cursorGaze : this.wander
      t.gazeX = g.x
      t.gazeY = g.y
    }

    if (this.dragging && !('headX' in this.overlay)) {
      // head lags behind the motion like it has mass
      t.headX = clamp(-this.dragVel * 0.00003, -0.05, 0.05)
      t.headTilt = clamp(-this.dragVel * 0.00012, -0.25, 0.25)
    }

    if (this.rub > 0.4 && this.anger < 0.5 && this.state !== 'sleep') {
      t.arc = Math.max(t.arc, 1)
      t.blush = Math.max(t.blush, 0.5)
    }

    // speaking: equalizer on the visor + a gentle squash-and-stretch pulse in the eyes
    t.eq = this.amp > 0.03 ? 1 : 0
    t.mouthOpen = this.amp
    if (this.amp > 0.01) {
      t.eyeH *= 1 + this.amp * 0.07
      t.eyeW *= 1 - this.amp * 0.03
      t.headY -= this.amp * 0.006
    }
    if (this.battery !== null && this.battery < 0.12 && this.state === 'idle' && !this.gestureMood) {
      t.lidTop = Math.max(t.lidTop, 0.5)
      t.glow = Math.min(t.glow, 0.6)
    }

    this.face.autoBlink = this.state !== 'sleep'
    this.face.setTargets(t)
  }

  private status(): void {
    if (!this.onStatus) return
    const s = `${this.state} | ${this.gestureMood ?? this.baseMood()} | ${this.running?.name ?? '-'} | anger ${this.anger.toFixed(2)}${this.speaking ? ' | speaking' : ''}`
    if (s !== this.lastStatus) {
      this.lastStatus = s
      this.onStatus(s)
    }
  }

  private pickIdle(): void {
    const opts: [string, number][] = [
      ['glance', 4],
      ['lookAround', 3],
      ['doubleBlink', 1.5],
      ['smile', 2],
      ['curiousTilt', 2],
      ['firefly', 1.4],
      ['peekaboo', 1],
      ['daydream', 1],
      ['hum', 1.2],
      ['yawn', this.drowsy ? 3 : 0.5],
      ['stretch', 0.4],
      ['sigh', 0.4],
      ['sparkleEyes', 0.6],
      ['starEyes', 0.5],
      ['heartEyes', 0.35],
      ['sideEye', 0.9],
      ['explore', 1.6],
      ['vibe', 0.6],
      ['knockout', 0.12],
      ['hop', this.roaming ? 1.6 : 0]
    ]
    if (this.cursorNear && Math.random() < 0.5) return // just watch the cursor
    const total = opts.reduce((s, [, w]) => s + w, 0)
    let x = Math.random() * total
    for (const [name, w] of opts) {
      x -= w
      if (x <= 0) {
        this.play(name, P_IDLE)
        break
      }
    }
    if (Math.random() < 0.25) this.idleMood = pick(['calm', 'calm', 'neutral', 'happy'])
  }

  // ---------- speech ----------

  speak(text: string): void {
    if (this.muted) {
      this.play('mumble', P_POKE)
      return
    }
    this.stopSpeech()
    this.speaking = true
    this.host.setBusy(true)
    this.speechDeadline = this.t + 1 + text.length * 0.09
    const synth = window.speechSynthesis
    if (!synth) {
      this.speechDeadline = this.t + 0.8 + text.length * 0.06
      return
    }
    const u = new SpeechSynthesisUtterance(text)
    const voices = synth.getVoices()
    const voice =
      voices.find((v) => /aria|jenny|zira|female/i.test(v.name) && v.lang.startsWith('en')) ??
      voices.find((v) => v.lang.startsWith('en'))
    if (voice) u.voice = voice
    u.pitch = 1.35
    u.rate = 1.05
    u.onboundary = () => {
      this.bump = 1
    }
    u.onend = () => {
      if (this.utter === u) this.stopSpeech()
    }
    u.onerror = () => {
      // no audio voice available: keep the simulated lip-sync for a short while
      if (this.utter === u) this.speechDeadline = Math.min(this.speechDeadline, this.t + 0.8 + text.length * 0.05)
    }
    this.utter = u
    synth.speak(u)
  }

  /** feed real audio amplitude (0..1), e.g. from a TTS AnalyserNode */
  setAmplitude(a: number): void {
    this.extAmp = clamp(a, 0, 1)
    this.extAt = this.t
  }

  stopSpeech(): void {
    if (this.utter) {
      this.utter = null
      window.speechSynthesis?.cancel()
    }
    if (this.speaking) {
      this.speaking = false
      this.host.setBusy(false)
    }
  }

  private updateSpeech(dt: number): void {
    if (this.speaking && this.t > this.speechDeadline) this.stopSpeech()
    let target = 0
    if (this.t - this.extAt < 0.2) target = this.extAmp
    else if (this.speaking) {
      this.bump = Math.max(0, this.bump - dt * 5)
      const n = 0.16 + 0.55 * Math.abs(Math.sin(this.t * 11.3) * Math.sin(this.t * 4.1 + 0.7))
      target = Math.min(1, n + this.bump * 0.35)
    }
    this.amp += (target - this.amp) * Math.min(1, dt * 18)
  }

  // ---------- inputs ----------

  poke(): void {
    if (this.state === 'sleep') {
      this.play('peek', P_POKE)
      return
    }
    this.markInput()
    this.lastPoke = this.t
    this.pokes = this.pokes.filter((p) => this.t - p < 3)
    this.pokes.push(this.t)
    const n = this.pokes.length
    if (n >= 4) this.anger = Math.min(1, this.anger + 0.22 + (n - 4) * 0.05)
    else this.anger = Math.min(1, this.anger + 0.04)

    if (this.anger >= 0.75) this.play('fumingStomp', P_POKE)
    else if (this.anger >= 0.5) this.play('angryHuff', P_POKE)
    else if (this.anger >= 0.25) this.play('annoyedGrumble', P_POKE)
    else if (n >= 2) this.play(Math.random() < 0.5 ? 'flinch' : 'flustered', P_POKE)
    else this.play(Math.random() < 0.3 ? 'flinch' : 'giggle', P_POKE)
  }

  /** a hand stroking across the top of the camera frame pets her */
  petByHand(amount: number): void {
    if (this.state === 'sleep') return
    this.markInput()
    this.rub = Math.min(2, this.rub + amount)
  }

  /** pointer moving over the pet; rubbing the top of the head soothes her */
  hoverMove(nx: number, ny: number, dist: number): void {
    if (ny < 0.5 && nx > 0.15 && nx < 0.85) this.rub = Math.min(2, this.rub + dist * 1.6)
  }

  onCursor(c: CursorInfo): void {
    const d = Math.hypot(c.dx, c.dy)
    const near = d < c.size * 1.6
    this.cursorGaze = { x: clamp(c.dx / (c.size * 0.9), -1, 1), y: clamp(c.dy / (c.size * 0.9), -1, 1) }
    if (near && !this.cursorNear && this.state === 'idle' && !this.running && Math.random() < 0.3) {
      this.play('notice', P_IDLE)
    }
    this.cursorNear = near
  }

  dragStart(): void {
    this.dragging = true
    this.lastDrag = null
    this.reversals = []
    this.dragDir = 0
    if (this.state !== 'sleep') this.face.kick('squash', -4)
  }

  dragMove(screenX: number): void {
    const now = this.t
    if (!this.lastDrag) this.revX = screenX
    else {
      const dx = screenX - this.lastDrag.x
      const dtm = Math.max(0.001, now - this.lastDrag.t)
      const v = dx / dtm
      this.dragVel += (v - this.dragVel) * 0.35
      if (Math.abs(dx) > 1) {
        const dir = Math.sign(dx)
        if (dir !== this.dragDir && Math.abs(v) > 350) {
          if (this.dragDir !== 0 && Math.abs(screenX - this.revX) > 25) this.reversals.push(now)
          this.revX = screenX
          this.dragDir = dir
        }
      }
    }
    this.lastDrag = { x: screenX, t: now }
    this.reversals = this.reversals.filter((r) => now - r < 1.5)
    if (this.reversals.length >= 4) this.triggerDizzy()
  }

  dragEnd(): void {
    this.dragging = false
    this.dragVel = 0
    this.lastDrag = null
    this.face.kick('squash', 5)
    this.face.emit('dust', { count: 4 })
  }

  private triggerDizzy(): void {
    if (this.t < this.dizzyCooldown || this.state === 'sleep') return
    this.reversals = []
    this.dizzyCooldown = this.t + 4
    this.play('dizzySpin', P_DIZZY)
  }

  attachDeviceMotion(): () => void {
    const h = (e: DeviceMotionEvent): void => {
      const a = e.acceleration
      if (!a || a.x === null || a.y === null || a.z === null) return
      if (Math.hypot(a.x, a.y, a.z) > 15) {
        this.motionHits = this.motionHits.filter((t) => this.t - t < 1)
        this.motionHits.push(this.t)
        if (this.motionHits.length >= 3) this.triggerDizzy()
      }
    }
    window.addEventListener('devicemotion', h)
    return () => window.removeEventListener('devicemotion', h)
  }

  onPulse(p: SystemPulse, battery: { level: number; charging: boolean } | null): void {
    this.cpu = p.cpu
    this.battery = battery ? battery.level : null
    this.drowsy = !!battery && battery.level < 0.2 && !battery.charging
    if (this.state === 'sleep') return
    if (p.cpu > 85) this.play('sweat', P_IDLE)
    else if (this.drowsy && this.state === 'idle' && Math.random() < 0.6) this.play('yawn', P_IDLE)
  }

  setMuted(m: boolean): void {
    if (m === this.muted) return
    this.muted = m
    if (m) {
      this.stopSpeech()
      this.state = 'sleep'
      this.anger = 0
      this.wasAngry = false
      this.play('fallAsleep', P_SYSTEM)
    } else if (this.state === 'sleep') {
      this.state = 'idle'
      this.play('wake', P_SYSTEM)
    }
  }

  wake(): void {
    if (this.state === 'sleep') this.setMuted(false)
    else this.play('notice', P_TEST)
  }

  markInput(): void {
    if (this.state === 'focus') this.focusUntil = this.t + 30
  }

  setFocus(on: boolean): void {
    if (this.state === 'sleep') {
      if (on) this.play('peek', P_POKE)
      return
    }
    if (on) {
      this.state = 'focus'
      this.focusUntil = this.t + 30
      this.play('focusSnap', P_TEST)
    } else if (this.state === 'focus') {
      this.state = 'idle'
      this.play('relax', P_IDLE)
    }
  }

  setRoaming(r: boolean): void {
    this.roaming = r
  }

  /** Esc Esc: stop everything and settle into calm idle */
  kill(): void {
    this.stopSpeech()
    this.endGesture()
    this.anger = 0
    this.wasAngry = false
    this.pokes = []
    this.rub = 0
    this.reversals = []
    this.face.particles.clear()
    this.face.firefly.a = 0
    this.state = this.muted ? 'sleep' : 'idle'
    this.idleMood = 'calm'
    this.nextIdle = 6
    if (!this.muted) this.play('relax', P_SYSTEM)
  }

  /** test dock + debug entry point */
  trigger(action: string): void {
    this.markInput()
    if (action.startsWith('mood:')) {
      this.previewMood(action.slice(5))
      return
    }
    if (action.startsWith('gesture:')) {
      this.play(action.slice(8), P_TEST)
      return
    }
    switch (action) {
      case 'curious':
        this.play('curiousTilt', P_TEST)
        break
      case 'play':
        this.play(pick(['firefly', 'peekaboo']), P_TEST)
        break
      case 'fight':
        this.play('fight', P_TEST)
        break
      case 'angry':
        this.anger = 0.95
        this.lastPoke = this.t
        this.play('fumingStomp', P_TEST)
        break
      case 'dizzy':
        this.dizzyCooldown = 0
        this.triggerDizzy()
        break
      case 'focus':
        this.setFocus(true)
        break
      case 'kill':
        this.kill()
        break
      case 'happy':
        this.play('happyBounce', P_TEST)
        break
      case 'speak':
        this.speak("Hi, I'm Luna! Your tiny desktop companion. Poke me, but not too much.")
        break
    }
  }

  previewMood(name: string): void {
    if (!MOODS[name]) return
    this.endGesture()
    this.running = { name: `mood:${name}`, gen: holdMood(this, name, 2600), wait: 0, priority: P_TEST }
  }

  /** Emotional tone from the voice brain (set_pet_mood). */
  setEmotion(mood: string, intensity: number): void {
    if (!MOODS[mood] || this.state === 'sleep' || this.state === 'dizzy') return
    const k = clamp(intensity, 0, 1)
    this.endGesture()
    this.running = { name: `emotion:${mood}`, gen: holdMood(this, mood, 1800 + k * 3200), wait: 0, priority: P_POKE }
    if (k < 0.55) return
    const fx: Record<string, Parameters<FaceEngine['emit']>[0]> = {
      happy: 'sparkle',
      joy: 'sparkle',
      excited: 'sparkle',
      proud: 'sparkle',
      love: 'heart',
      shy: 'heart',
      curious: 'question',
      confused: 'question',
      surprised: 'exclaim',
      shocked: 'exclaim',
      angry: 'vein',
      fuming: 'puff',
      annoyed: 'vein',
      worried: 'sweat',
      scared: 'sweat',
      sheepish: 'sweat',
      hum: 'note',
      drowsy: 'zzz'
    }
    const kind = fx[mood]
    if (kind) this.face.emit(kind, { count: kind === 'sparkle' ? 3 : 1 })
    this.face.kick('squash', mood === 'excited' || mood === 'joy' ? -6 : 3)
  }

  /** Voice session open: hold focus (forward gaze, raised brows) until it ends. */
  setListening(on: boolean): void {
    if (this.state === 'sleep') return
    if (on) {
      // talking to her interrupts any play, even dizzy or system gestures
      if (this.state !== 'focus') {
        this.endGesture()
        if (this.state === 'dizzy') this.state = 'idle'
        this.anger = 0
        this.play('focusSnap', P_SYSTEM)
      }
      this.state = 'focus'
      this.focusUntil = Number.POSITIVE_INFINITY
    } else if (this.state === 'focus') {
      this.focusUntil = this.t + 8
    }
  }
}

function* holdMood(b: BehaviorEngine, name: string, ms: number): Step {
  b.gestureMood = name
  yield ms
}

// ---------- gestures ----------
// Each gesture is a generator: set overlay / mood / particles, then yield ms to wait.

export const GESTURES: Record<string, GestureFn> = {
  *blink(b) {
    b.face.blink()
    yield 220
  },

  *doubleBlink(b) {
    b.face.blink(0.15)
    yield 230
    b.face.blink(0.15)
    yield 300
  },

  *glance(b) {
    const x = rand(0.6, 1) * sign()
    b.ov({ gazeX: x, gazeY: rand(-0.4, 0.3), headTilt: x * 0.04 })
    yield rand(400, 800)
    if (Math.random() < 0.4) b.face.blink(0.14)
    b.ov({ gazeX: 0, gazeY: 0, headTilt: 0 })
    yield 250
  },

  *lookAround(b) {
    const n = Math.random() < 0.5 ? 2 : 3
    let dir = sign()
    for (let i = 0; i < n; i++) {
      b.ov({ gazeX: dir * rand(0.7, 1), gazeY: rand(-0.35, 0.2), headTilt: dir * 0.07, headX: dir * 0.012 })
      yield rand(550, 900)
      if (Math.random() < 0.5) b.face.blink(0.15)
      dir = -dir
    }
    b.clearOv()
    b.ov({ gazeX: 0, gazeY: 0 })
    yield 300
  },

  *notice(b) {
    b.gestureMood = 'surprised'
    b.face.kick('squash', -5)
    b.face.emit('exclaim')
    yield 650
    b.gestureMood = 'curious'
    yield 500
  },

  *smile(b) {
    b.gestureMood = 'happy'
    b.face.kick('squash', 2)
    yield rand(1200, 2000)
  },

  *curiousTilt(b) {
    b.gestureMood = 'curious'
    const s = sign()
    b.ov({ headTilt: s * 0.16, gazeX: s * 0.25, gazeY: -0.15 })
    b.face.kick('squash', -3)
    if (Math.random() < 0.7) b.face.emit('question')
    yield 900
    b.ov({ headTilt: -s * 0.08, gazeX: -s * 0.1 })
    yield 700
    b.face.blink()
    yield 400
  },

  *think(b) {
    b.gestureMood = 'curious'
    b.ov({ gazeX: 0.5, gazeY: -0.6, mouthX: 0.3, mouthWave: 0.3 })
    b.face.emit('question')
    yield 1500
  },

  *sparkleEyes(b) {
    b.gestureMood = 'excited'
    b.face.kick('eyeH', 4)
    b.face.emit('sparkle', { count: 5 })
    yield 1100
  },

  *starEyes(b) {
    b.gestureMood = 'starstruck'
    b.face.kick('squash', -5)
    b.face.emit('sparkle', { count: 6 })
    yield 1500
  },

  *heartEyes(b) {
    b.gestureMood = 'love'
    b.face.kick('squash', -4)
    b.face.emit('heart', { count: 2 })
    yield 1400
  },

  *knockout(b) {
    b.gestureMood = 'knockedOut'
    b.face.kick('squash', 6)
    b.face.emit('star', { count: 3 })
    yield 1300
    b.gestureMood = 'squint'
    b.face.blink()
    yield 260
    b.face.blink(0.14)
    yield 300
  },

  *flinch(b) {
    b.gestureMood = 'flinch'
    b.face.kick('squash', 7)
    yield 520
    b.gestureMood = 'sheepish'
    yield 600
  },

  *sideEye(b) {
    const dir = Math.random() < 0.5 ? -1 : 1
    b.gestureMood = 'suspicious'
    b.ov({ gazeX: dir * 0.75, gazeY: 0.05 })
    yield 900
    b.ov({ gazeX: -dir * 0.75, gazeY: 0.05 })
    yield 800
    b.ov({ gazeX: dir * 0.2 })
    yield 300
  },

  *explore(b) {
    // scan the desktop left and right like EMO looking around its table
    b.gestureMood = 'curious'
    const seq: [number, number, number][] = [
      [-0.8, 0.1, 650],
      [-0.8, -0.3, 420],
      [0.85, 0.05, 750],
      [0.85, 0.35, 450],
      [0, -0.1, 400]
    ]
    for (const [x, y, ms] of seq) {
      b.ov({ gazeX: x, gazeY: y, headX: x * 0.01, headTilt: x * 0.05 })
      yield ms
    }
    b.face.blink()
    yield 200
  },

  *vibe(b) {
    // bob to an imaginary beat with happy crescent eyes
    b.gestureMood = 'hum'
    for (let i = 0; i < 8; i++) {
      const s = i % 2 ? 1 : -1
      b.ov({ headTilt: s * 0.08, headY: -0.012 })
      b.face.kick('squash', 3.5)
      if (i % 3 === 0) b.face.emit('note')
      yield 230
      b.ov({ headTilt: s * 0.08, headY: 0 })
      yield 120
    }
  },

  *hum(b) {
    b.gestureMood = 'hum'
    for (let i = 0; i < 8; i++) {
      const s = i % 2 ? 1 : -1
      b.ov({ headTilt: s * 0.07, headX: s * 0.008, mouthOpen: i % 2 ? 0.1 : 0.24 })
      if (i % 2 === 0) b.face.emit('note')
      yield 360
    }
  },

  *yawn(b) {
    b.ov({ mouthOpen: 0.2, lidTop: 0.3 })
    yield 300
    b.clearOv()
    b.gestureMood = 'yawn'
    b.face.kick('squash', -4)
    yield 1300
    b.gestureMood = 'relieved'
    b.face.blink()
    yield 800
  },

  *stretch(b) {
    b.ov({ squash: -0.3, lidBot: 0.7, headY: -0.03, mouthCurve: 0.6, mouthOpen: 0.15 })
    yield 900
    b.ov({ squash: 0.15, headY: 0 })
    yield 250
    b.clearOv()
    b.gestureMood = 'happy'
    yield 500
  },

  *sigh(b) {
    b.ov({ lidTop: 0.45, mouthOpen: 0.15, mouthW: 0.5, headY: 0.02, browTilt: -0.3 })
    yield 900
    b.clearOv()
    b.gestureMood = 'relieved'
    yield 500
  },

  *daydream(b) {
    b.gestureMood = 'dreamy'
    for (let i = 0; i < 4; i++) {
      b.face.emit(Math.random() < 0.25 ? 'heart' : 'sparkle', { count: 1 })
      b.ov({ headTilt: Math.sin(i) * 0.06 })
      yield 700
    }
    b.face.blink()
    b.ov({ headX: 0.01 })
    yield 150
    b.ov({ headX: -0.01 })
    yield 150
    b.clearOv()
    yield 200
  },

  *peekaboo(b) {
    b.gestureMood = 'happy'
    b.ov({ lidTop: 1.05, lidBot: 0, browY: -0.1, squash: 0.12, mouthCurve: 0.4 })
    yield 900
    b.ov({ lidTop: 0.62 })
    yield 300
    b.ov({ lidTop: 1.05 })
    yield 600
    b.clearOv()
    b.gestureMood = 'excited'
    b.face.kick('squash', -7)
    b.face.kick('eyeH', 5)
    b.face.emit('sparkle', { count: 6 })
    yield 900
    b.gestureMood = 'giggle'
    yield 700
  },

  *firefly(b) {
    const f = b.face.firefly
    const p1 = rand(0, 6)
    const p2 = rand(0, 6)
    const start = b.t
    const dur = rand(4, 5.5)
    b.gestureMood = 'curious'
    while (b.t - start < dur) {
      const k = b.t - start
      f.x = 0.5 + 0.34 * Math.sin(k * 1.3 + p1) + 0.05 * Math.sin(k * 4.3)
      f.y = 0.42 + 0.24 * Math.sin(k * 1.9 + p2) + 0.04 * Math.cos(k * 5.1)
      f.a = Math.min(1, k * 2)
      if (k > 1.2) b.gestureMood = 'excited'
      b.ov({
        gazeX: clamp((f.x - 0.5) / 0.3, -1, 1),
        gazeY: clamp((f.y - 0.48) / 0.24, -1, 1),
        headX: (f.x - 0.5) * 0.05,
        headTilt: (f.x - 0.5) * 0.2
      })
      yield 16
    }
    // catch it
    const sx = f.x
    const sy = f.y
    const c0 = b.t
    while (b.t - c0 < 0.35) {
      const k = (b.t - c0) / 0.35
      f.x = sx + (0.5 - sx) * k
      f.y = sy + (0.47 - sy) * k
      b.ov({ gazeX: 0, gazeY: 0, eyeGap: 1 - 0.15 * k, headX: 0, headTilt: 0 })
      yield 16
    }
    f.a = 0
    b.clearOv()
    b.face.kick('squash', 7)
    b.face.emit('sparkle', { count: 8 })
    b.gestureMood = 'joy'
    yield 1100
  },

  *hop(b) {
    if (!b.roaming) {
      b.face.kick('squash', -6)
      yield 400
      return
    }
    const dx = sign() * rand(60, 150)
    const dy = rand(-30, 30)
    b.ov({ squash: 0.25, lidBot: 0.3 })
    yield 180
    b.host.hop(dx, dy, 520)
    b.ov({ squash: -0.25, lidBot: 0, mouthOpen: 0.2, gazeX: Math.sign(dx) * 0.6 })
    yield 500
    b.ov({ squash: 0.3, mouthOpen: 0 })
    b.face.kick('squash', 5)
    b.face.emit('dust', { count: 4 })
    yield 150
    b.clearOv()
    b.gestureMood = 'happy'
    yield 500
  },

  *happyBounce(b) {
    b.gestureMood = 'joy'
    for (let i = 0; i < 3; i++) {
      b.face.kick('squash', -7)
      b.face.emit('sparkle', { count: 2 })
      yield 240
    }
    b.face.emit('heart', { count: 2 })
    yield 800
  },

  *waveBack(b) {
    b.gestureMood = 'joy'
    b.face.emit('sparkle', { count: 3 })
    for (let i = 0; i < 8; i++) {
      const sd = i % 2 ? 1 : -1
      b.ov({ headX: sd * 0.03, headTilt: sd * 0.14 })
      yield 140
    }
    b.clearOv()
    b.face.emit('heart')
    yield 500
  },

  *love(b) {
    b.gestureMood = 'love'
    for (let i = 0; i < 4; i++) {
      b.face.emit('heart')
      yield 400
    }
  },

  *giggle(b) {
    b.gestureMood = 'giggle'
    b.face.kick('squash', 6)
    for (let i = 0; i < 6; i++) {
      const s = i % 2 ? 1 : -1
      b.ov({ headX: s * 0.012, headTilt: s * 0.05 })
      yield 85
    }
    b.clearOv()
    if (Math.random() < 0.6) b.face.emit('heart')
    yield 600
  },

  *flustered(b) {
    b.gestureMood = 'shy'
    b.face.kick('squash', 5)
    b.face.emit('sweat')
    yield 900
  },

  *annoyedGrumble(b) {
    b.face.kick('squash', 4)
    for (let i = 0; i < 4; i++) {
      b.ov({ headX: (i % 2 ? 1 : -1) * 0.018 })
      yield 70
    }
    b.clearOv()
    b.ov({ mouthWave: 0.5 })
    yield 700
  },

  *angryHuff(b) {
    b.gestureMood = 'angry'
    b.face.emit('vein')
    b.face.emit('puff', { count: 2 })
    b.face.kick('squash', 6)
    yield 300
    b.ov({ mouthOpen: 0.25, mouthW: 0.6, squash: 0.08 })
    b.face.emit('puff', { count: 2 })
    yield 350
    b.clearOv()
    yield 600
  },

  *fumingStomp(b) {
    b.gestureMood = 'fuming'
    b.face.emit('vein')
    for (let i = 0; i < 6; i++) {
      b.ov({ headY: 0.025, squash: 0.2 })
      yield 90
      b.ov({ headY: -0.012, squash: -0.06 })
      b.face.emit('dust', { count: 2 })
      if (i % 2 === 0) b.face.emit('puff', { count: 2 })
      yield 90
    }
    b.clearOv()
    b.ov({ mouthOpen: 0.35, mouthW: 0.7 })
    b.face.emit('puff', { count: 3 })
    yield 400
    b.clearOv()
    yield 600
  },

  *sheepish(b) {
    b.gestureMood = 'sheepish'
    b.face.emit('sweat')
    yield 1600
    b.gestureMood = 'happy'
    yield 500
  },

  *dizzySpin(b) {
    const prev = b.state === 'dizzy' ? 'idle' : b.state
    b.state = 'dizzy'
    b.stopSpeech()
    b.gestureMood = 'dizzy'
    b.face.emit('star', { count: 3 })
    const start = b.t
    while (b.t - start < 2.7) {
      const k = b.t - start
      b.ov({
        headX: Math.sin(k * 7) * 0.035,
        headY: Math.cos(k * 7) * 0.015,
        headTilt: Math.sin(k * 5) * 0.28
      })
      yield 16
    }
    // shake it off
    b.gestureMood = 'squint'
    for (let i = 0; i < 6; i++) {
      const s = i % 2 ? 1 : -1
      b.ov({ headX: s * 0.04, headTilt: s * 0.1 })
      yield 75
    }
    b.clearOv()
    b.face.blink()
    yield 230
    b.face.blink(0.14)
    b.state = prev
    b.gestureMood = 'sheepish'
    yield 1000
  },

  *fight(b) {
    b.gestureMood = 'determined'
    b.face.emit('puff', { count: 2 })
    yield 350
    for (let i = 0; i < 6; i++) {
      const dir = i % 2 ? 1 : -1
      b.ov({ headX: dir * 0.05, squash: -0.12, headTilt: dir * 0.08, mouthOpen: 0.15 })
      b.face.kick('squash', -4)
      const h = b.face.head()
      b.face.emit('sparkle', { x: h.x + dir * 0.4, y: h.y + rand(-0.1, 0.1), count: 2 })
      yield 140
      b.ov({ headX: 0, squash: 0.1, headTilt: 0, mouthOpen: 0 })
      yield 150
    }
    b.clearOv()
    b.gestureMood = 'proud'
    b.face.emit('sparkle', { count: 3 })
    yield 1000
  },

  *sweat(b) {
    b.gestureMood = 'worried'
    b.face.emit('sweat')
    yield 1400
  },

  *sneeze(b) {
    b.ov({ lidTop: 0.5, mouthOpen: 0.2, headY: -0.02, squash: -0.1 })
    yield 500
    b.ov({ lidTop: 0.8, mouthOpen: 0.3, headY: -0.03, squash: -0.15 })
    yield 300
    b.ov({ lidTop: 1.05, mouthOpen: 0.6, headY: 0.03, squash: 0.3 })
    b.face.kick('squash', 8)
    b.face.emit('puff', { count: 3 })
    yield 250
    b.clearOv()
    b.gestureMood = 'sheepish'
    yield 700
  },

  *shiver(b) {
    b.gestureMood = 'scared'
    b.face.emit('sweat')
    yield 1100
  },

  *startle(b) {
    b.gestureMood = 'shocked'
    b.face.emit('exclaim')
    b.face.kick('squash', -9)
    yield 700
  },

  *focusSnap(b) {
    b.ov({ gazeX: 0, gazeY: 0 })
    b.face.kick('squash', -5)
    b.face.kick('eyeH', 5)
    b.face.blink(0.12)
    yield 400
  },

  *relax(b) {
    b.gestureMood = 'calm'
    yield 600
  },

  *fallAsleep(b) {
    b.gestureMood = 'drowsy'
    yield 600
    b.ov({ mouthOpen: 0.8, mouthW: 0.7, lidTop: 0.7 })
    b.face.kick('squash', -3)
    yield 1100
    b.clearOv()
    b.ov({ lidTop: 0.75, headY: 0.015 })
    yield 900
    b.ov({ lidTop: 0.5 })
    yield 350
    b.ov({ lidTop: 0.92, headY: 0.025, headTilt: 0.06 })
    yield 900
  },

  *wake(b) {
    b.gestureMood = 'surprised'
    b.face.emit('exclaim')
    b.face.kick('squash', -10)
    b.face.kick('eyeH', 6)
    yield 500
    b.ov({ squash: -0.3, lidBot: 0.6, mouthOpen: 0.5, mouthW: 0.6 })
    yield 900
    b.ov({ squash: 0.15, mouthOpen: 0 })
    yield 200
    b.clearOv()
    b.face.blink()
    yield 220
    b.face.blink()
    b.gestureMood = 'happy'
    b.face.emit('sparkle', { count: 4 })
    yield 900
  },

  *peek(b) {
    b.ov({ lidTop: 0.62, lidSag: 0.2, browY: 0.1, gazeX: 0.2 })
    yield 900
    b.clearOv()
    b.face.emit('zzz')
    yield 300
  },

  *mumble(b) {
    b.face.emit('zzz')
    b.ov({ mouthWave: 0.6, mouthOpen: 0.06, headTilt: 0.05 })
    yield 800
  }
}

export const GESTURE_NAMES = Object.keys(GESTURES)
export const MOOD_NAMES = Object.keys(MOODS)
