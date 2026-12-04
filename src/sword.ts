/** Local, pre-produced combat cues; the audio iframe owns playback. */
export type CombatSound = "start" | "turn" | "round"
const soundUrls: Record<CombatSound, URL> = {
  start: new URL("./assets/combat-start.mp3", import.meta.url),
  turn: new URL("./assets/turn-sword.mp3", import.meta.url),
  round: new URL("./assets/round-horn.mp3", import.meta.url),
}

export class SwordSound {
  private context?: AudioContext
  private master?: GainNode
  private volume = 0.45
  private muted = false
  private enabled = false
  private buffers?: Record<CombatSound, AudioBuffer>
  private active?: { source: AudioBufferSourceNode; gain: GainNode }
  onStateChange?: () => void

  get isRunning(): boolean {
    return this.enabled && this.context?.state === "running"
  }

  async enable(): Promise<void> {
    const Audio =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext
    if (!Audio) throw new Error("Браузер не поддерживает звук Web Audio")
    if (!this.context || this.context.state === "closed") {
      this.context = new Audio()
      this.context.onstatechange = () => this.onStateChange?.()
      this.master = this.context.createGain()
      this.master.connect(this.context.destination)
      this.applyVolume()
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        this.context.resume(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new Error(
                  "Нажмите кнопку звука ещё раз, чтобы разрешить воспроизведение",
                ),
              ),
            4000,
          )
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
    if (this.context.state !== "running")
      throw new Error("Нажмите кнопку звука ещё раз, чтобы разрешить воспроизведение")
    if (!this.buffers) {
      try {
        const context = this.context
        const load = async (cue: CombatSound) => {
          const response = await fetch(soundUrls[cue])
          if (!response.ok) throw new Error("Sound file unavailable")
          return context.decodeAudioData(await response.arrayBuffer())
        }
        const [start, turn, round] = await Promise.all([
          load("start"),
          load("turn"),
          load("round"),
        ])
        this.buffers = { start, turn, round }
      } catch {
        throw new Error(
          "Не удалось загрузить звуки. Проверьте соединение и попробуйте снова.",
        )
      }
    }
    this.enabled = true
  }

  setVolume(value: number) {
    this.volume = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0
    this.applyVolume()
  }
  mute(value: boolean) {
    this.muted = value
    this.applyVolume()
  }
  private applyVolume() {
    if (this.master && this.context)
      this.master.gain.setValueAtTime(
        this.muted ? 0 : this.volume,
        this.context.currentTime,
      )
  }

  play(cue: CombatSound = "turn"): void {
    const context = this.context
    const master = this.master
    if (
      !this.enabled ||
      !context ||
      !master ||
      context.state !== "running" ||
      this.muted ||
      this.volume === 0
    )
      return
    const buffer = this.buffers?.[cue]
    if (!buffer) return
    if (this.active) {
      const { source: previous, gain } = this.active
      try {
        gain.gain.cancelScheduledValues(context.currentTime)
        gain.gain.setValueAtTime(gain.gain.value, context.currentTime)
        gain.gain.linearRampToValueAtTime(0, context.currentTime + 0.05)
        previous.stop(context.currentTime + 0.055)
      } catch {
        // A source may have ended just as the next cue arrived.
      }
    }
    const source = context.createBufferSource()
    const gain = context.createGain()
    source.buffer = buffer
    gain.gain.setValueAtTime(1, context.currentTime)
    source.connect(gain)
    gain.connect(master)
    this.active = { source, gain }
    source.onended = () => {
      source.disconnect()
      gain.disconnect()
      if (this.active?.source === source) this.active = undefined
    }
    source.start()
  }

  async destroy(): Promise<void> {
    this.enabled = false
    const context = this.context
    this.context = undefined
    this.master = undefined
    this.active = undefined
    if (context && context.state !== "closed") await context.close()
  }
}
