/** Original combat cues synthesized locally without audio downloads. */
export type CombatSound = "start" | "turn"

export class SwordSound {
  private context?: AudioContext
  private master?: GainNode
  private volume = 0.45
  private muted = false
  private enabled = false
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
    const now = context.currentTime
    const opening = cue === "start"
    const duration = opening ? 0.85 : 0.46
    const buffer = context.createBuffer(
      1,
      Math.ceil(context.sampleRate * duration),
      context.sampleRate,
    )
    const samples = buffer.getChannelData(0)
    for (let index = 0; index < samples.length; index++) {
      const time = index / context.sampleRate
      // The opening cue has two closely spaced impacts; turns use a single tap.
      const envelope =
        Math.exp(-time * 32) +
        (opening && time >= 0.19 ? 0.8 * Math.exp(-(time - 0.19) * 25) : 0)
      samples[index] = (Math.random() * 2 - 1) * envelope
    }
    const noise = context.createBufferSource()
    noise.buffer = buffer
    const filter = context.createBiquadFilter()
    filter.type = "highpass"
    filter.frequency.value = opening ? 1400 : 2100
    const impact = context.createGain()
    impact.gain.setValueAtTime(0.42, now)
    impact.gain.exponentialRampToValueAtTime(0.001, now + 0.15)
    if (opening) {
      impact.gain.setValueAtTime(0.3, now + 0.19)
      impact.gain.exponentialRampToValueAtTime(0.001, now + 0.4)
    }
    noise.connect(filter)
    filter.connect(impact)
    impact.connect(master)
    noise.onended = () => {
      noise.disconnect()
      filter.disconnect()
      impact.disconnect()
    }
    noise.start(now)
    noise.stop(now + duration)

    const partials = opening
      ? [
          [520, 0.17, 0.55],
          [783, 0.11, 0.46],
          [1267, 0.08, 0.39],
          [2063, 0.045, 0.29],
        ]
      : [
          [970, 0.21, 0.36],
          [1603, 0.13, 0.29],
          [2471, 0.08, 0.23],
          [3833, 0.045, 0.17],
        ]
    for (const [frequency, strength, decay] of partials) {
      const tone = context.createOscillator()
      const envelope = context.createGain()
      tone.type = "sine"
      tone.frequency.setValueAtTime(frequency * 1.03, now)
      tone.frequency.exponentialRampToValueAtTime(frequency, now + 0.035)
      envelope.gain.setValueAtTime(0.0001, now)
      envelope.gain.exponentialRampToValueAtTime(strength, now + 0.003)
      if (opening) {
        // A second metal ring gives the opening cue a distinct rhythm.
        envelope.gain.exponentialRampToValueAtTime(0.0001, now + 0.18)
        envelope.gain.setValueAtTime(0.0001, now + 0.19)
        envelope.gain.exponentialRampToValueAtTime(strength * 0.8, now + 0.193)
        envelope.gain.exponentialRampToValueAtTime(0.0001, now + 0.19 + decay)
      } else envelope.gain.exponentialRampToValueAtTime(0.0001, now + decay)
      tone.connect(envelope)
      envelope.connect(master)
      tone.onended = () => {
        tone.disconnect()
        envelope.disconnect()
      }
      tone.start(now)
      tone.stop(now + duration)
    }
  }

  async destroy(): Promise<void> {
    this.enabled = false
    const context = this.context
    this.context = undefined
    this.master = undefined
    if (context && context.state !== "closed") await context.close()
  }
}
