// Local webcam hand tracking (MediaPipe HandLandmarker, WebGL). The camera is only opened by
// start() and fully released by stop(), so the webcam LED is off whenever tracking is off.
import type { HandLandmarker } from '@mediapipe/tasks-vision'
import { GestureEngine, type GestureEvent, type Pt } from '../../../vision/gestures'

export class HandTracker {
  onEvents: (ev: GestureEvent[], hands: Pt[][]) => void = () => {}
  readonly engine: GestureEngine
  private video: HTMLVideoElement | null = null
  private stream: MediaStream | null = null
  private landmarker: HandLandmarker | null = null
  private raf = 0
  private lastVideoTime = -1
  private lastRun = 0
  private stopped = true

  constructor(
    mode: 'studio' | 'pet',
    private fps = mode === 'pet' ? 12 : 30
  ) {
    this.engine = new GestureEngine(mode)
  }

  get running(): boolean {
    return !this.stopped
  }

  get videoElement(): HTMLVideoElement | null {
    return this.video
  }

  async start(): Promise<void> {
    if (!this.stopped) return
    this.stopped = false
    const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision')
    const base = new URL('./mediapipe/', location.href).toString()
    const fileset = await FilesetResolver.forVisionTasks(`${base}wasm`)
    const opts = (delegate: 'GPU' | 'CPU') => ({
      baseOptions: { modelAssetPath: `${base}hand_landmarker.task`, delegate },
      runningMode: 'VIDEO' as const,
      numHands: 2,
      minHandDetectionConfidence: 0.6,
      minTrackingConfidence: 0.5
    })
    try {
      this.landmarker = await HandLandmarker.createFromOptions(fileset, opts('GPU'))
    } catch {
      this.landmarker = await HandLandmarker.createFromOptions(fileset, opts('CPU'))
    }
    if (this.stopped) return this.stop()

    this.stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' }, audio: false })
    if (this.stopped) return this.stop()
    this.video = document.createElement('video')
    this.video.muted = true
    this.video.playsInline = true
    this.video.srcObject = this.stream
    await this.video.play()
    this.loop()
  }

  private loop = (): void => {
    if (this.stopped || !this.video || !this.landmarker) return
    this.raf = requestAnimationFrame(this.loop)
    const now = performance.now()
    if (now - this.lastRun < 1000 / this.fps) return
    if (this.video.currentTime === this.lastVideoTime || this.video.readyState < 2) return
    this.lastRun = now
    this.lastVideoTime = this.video.currentTime
    const res = this.landmarker.detectForVideo(this.video, now)
    const hands = (res.landmarks ?? []) as Pt[][]
    this.onEvents(this.engine.update(hands, now), hands)
  }

  /** Releases the camera (LED off) and the model. Safe to call repeatedly. */
  stop(): void {
    this.stopped = true
    cancelAnimationFrame(this.raf)
    this.stream?.getTracks().forEach((t) => t.stop())
    this.stream = null
    if (this.video) {
      this.video.pause()
      this.video.srcObject = null
      this.video = null
    }
    this.landmarker?.close()
    this.landmarker = null
  }
}
