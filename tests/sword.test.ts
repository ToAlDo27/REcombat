import { afterEach, describe, expect, it, vi } from "vitest"
import { SwordSound } from "../src/sword"

function audioMock(staysSuspended = false) {
  const param = () => ({
    value: 0,
    setValueAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
  })
  const node = () => ({
    connect: vi.fn(),
    disconnect: vi.fn(),
    gain: param(),
    frequency: param(),
    start: vi.fn(),
    stop: vi.fn(),
    type: "",
    onended: undefined,
  })
  const master = node()
  const context = {
    state: "suspended",
    currentTime: 1,
    sampleRate: 24000,
    destination: {},
    createGain: vi.fn().mockReturnValueOnce(master).mockImplementation(node),
    createBuffer: vi.fn((_channels: number, size: number) => ({
      getChannelData: () => new Float32Array(size),
    })),
    createBufferSource: vi.fn(node),
    createBiquadFilter: vi.fn(node),
    createOscillator: vi.fn(node),
    decodeAudioData: vi.fn(async () => ({ duration: 0.48 })),
    resume: vi.fn(async () => {
      if (!staysSuspended) context.state = "running"
    }),
    close: vi.fn(async () => {
      context.state = "closed"
    }),
  }
  vi.stubGlobal("window", { AudioContext: vi.fn(() => context) })
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })),
  )
  return { context, master }
}

describe("combat sound playback", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("requires activation, respects mute/volume, and closes its audio context", async () => {
    const { context, master } = audioMock()
    const sound = new SwordSound()
    sound.play()
    expect(context.createBufferSource).not.toHaveBeenCalled()
    await sound.enable()
    sound.setVolume(2)
    expect(master.gain.setValueAtTime).toHaveBeenLastCalledWith(1, 1)
    sound.play()
    expect(context.createBufferSource).toHaveBeenCalledTimes(1)
    expect(context.decodeAudioData).toHaveBeenCalledTimes(3)
    sound.mute(true)
    sound.play()
    expect(context.createBufferSource).toHaveBeenCalledTimes(1)
    expect(master.gain.setValueAtTime).toHaveBeenLastCalledWith(0, 1)
    sound.mute(false)
    sound.setVolume(-1)
    sound.play()
    expect(context.createBufferSource).toHaveBeenCalledTimes(1)
    await sound.destroy()
    expect(context.close).toHaveBeenCalledOnce()
    sound.play()
    expect(context.createBufferSource).toHaveBeenCalledTimes(1)
  })

  it("reports a sound file loading failure", async () => {
    audioMock()
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false })),
    )
    const sound = new SwordSound()
    await expect(sound.enable()).rejects.toThrow("Не удалось загрузить звуки")
    expect(sound.isRunning).toBe(false)
    await sound.destroy()
  })

  it("fades the previous cue before playing the next through the shared master", async () => {
    const { context, master } = audioMock()
    const sound = new SwordSound()
    await sound.enable()
    sound.setVolume(0.35)
    sound.play("start")
    sound.play("round")
    sound.play("turn")
    const previous = context.createBufferSource.mock.results[0].value
    expect(previous.stop).toHaveBeenCalledWith(1.055)
    expect(context.createBufferSource).toHaveBeenCalledTimes(3)
    expect(master.gain.setValueAtTime).toHaveBeenLastCalledWith(0.35, 1)
    for (const voice of context.createGain.mock.results.slice(1))
      expect(voice.value.connect).toHaveBeenCalledWith(master)
    await sound.destroy()
  })

  it("reports browser activation failures without playing a strike", async () => {
    const { context } = audioMock(true)
    const sound = new SwordSound()
    await expect(sound.enable()).rejects.toThrow("Нажмите кнопку звука")
    sound.play()
    expect(context.createBufferSource).not.toHaveBeenCalled()
    await sound.destroy()
  })
})
