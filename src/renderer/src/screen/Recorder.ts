// MediaRecorder side of screen recording (VP9/WebM). Main picks the screen source and writes chunks.
export class ScreenRecorder {
  private rec: MediaRecorder | null = null
  private streams: MediaStream[] = []
  private ctx: AudioContext | null = null
  private queue: Promise<void> = Promise.resolve()

  get active(): boolean {
    return !!this.rec
  }

  async start(opts: { mic: boolean; systemAudio: boolean }): Promise<void> {
    if (this.rec) return
    const luna = window.luna.screen
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: opts.systemAudio })
      this.streams.push(display)
      const tracks: MediaStreamTrack[] = [...display.getVideoTracks()]
      const audioSources: MediaStream[] = []
      if (display.getAudioTracks().length) audioSources.push(new MediaStream(display.getAudioTracks()))
      if (opts.mic) {
        try {
          const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
          this.streams.push(mic)
          audioSources.push(mic)
        } catch {
          // recording continues without the mic
        }
      }
      if (audioSources.length === 1) tracks.push(...audioSources[0].getAudioTracks())
      else if (audioSources.length > 1) {
        this.ctx = new AudioContext()
        const dest = this.ctx.createMediaStreamDestination()
        for (const s of audioSources) this.ctx.createMediaStreamSource(s).connect(dest)
        tracks.push(...dest.stream.getAudioTracks())
      }
      const stream = new MediaStream(tracks)
      const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m))
      this.rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 })
      this.rec.ondataavailable = (e) => {
        if (!e.data.size) return
        this.queue = this.queue.then(async () => luna.recChunk(await e.data.arrayBuffer()))
      }
      this.rec.onstop = () => {
        void this.queue.then(() => luna.recDone())
      }
      // stopping the share from outside also ends the recording
      display.getVideoTracks()[0].onended = () => this.stop()
      this.rec.start(1000)
    } catch (e) {
      this.cleanup()
      luna.recError((e as Error).message)
    }
  }

  stop(): void {
    if (this.rec && this.rec.state !== 'inactive') this.rec.stop()
    this.cleanup()
  }

  private cleanup(): void {
    this.streams.forEach((s) => s.getTracks().forEach((t) => t.stop()))
    this.streams = []
    void this.ctx?.close()
    this.ctx = null
    this.rec = null
  }
}
