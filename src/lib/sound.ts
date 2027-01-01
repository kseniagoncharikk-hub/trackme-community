import completeUrl from '@/assets/sounds/complete.wav'

const SOURCES = {
  complete: completeUrl,
} as const

/** Signals of the focus timer: soft bell notes, made in code, no files to load. */
const CHIMES = {
  focusEnd: [784, 1047, 1319],
  breakEnd: [1047, 784],
} as const

export type SoundName = keyof typeof SOURCES | keyof typeof CHIMES | 'notify'

/**
 * Web Audio player with decoded buffers kept in memory, so playback starts
 * on the same frame as the click. One instance for the whole app.
 */
class SoundPlayer {
  private ctx: AudioContext | null = null
  private gain: GainNode | null = null
  private readonly buffers = new Map<SoundName, AudioBuffer>()
  private preloading: Promise<void> | null = null
  private enabled = true
  private volume = 0.7

  configure({ enabled, volume }: { enabled: boolean; volume: number }) {
    this.enabled = enabled
    this.volume = Math.min(1, Math.max(0, volume))
    if (this.gain) this.gain.gain.value = this.volume
  }

  /** Decodes all sounds up front; safe to call more than once. */
  preload(): Promise<void> {
    this.preloading ??= this.load().catch((error: unknown) => {
      console.error('Sound preload failed', error)
    })
    return this.preloading
  }

  play(name: SoundName) {
    if (!this.enabled || this.volume === 0 || !this.ctx || !this.gain) return
    const buffer = this.buffers.get(name)
    if (!buffer) return
    // Browsers keep the context suspended until a user gesture; play() is called from one.
    if (this.ctx.state === 'suspended') void this.ctx.resume()
    const source = this.ctx.createBufferSource()
    source.buffer = buffer
    source.connect(this.gain)
    source.start()
  }

  private async load() {
    this.ctx = new AudioContext()
    this.gain = this.ctx.createGain()
    this.gain.gain.value = this.volume
    this.gain.connect(this.ctx.destination)
    this.unlockOnFirstGesture()

    await Promise.all(
      (Object.keys(SOURCES) as (keyof typeof SOURCES)[]).map(async (name) => {
        const response = await fetch(SOURCES[name])
        const ctx = this.ctx
        if (!ctx) return
        this.buffers.set(name, await ctx.decodeAudioData(await response.arrayBuffer()))
      }),
    )
    for (const name of Object.keys(CHIMES) as (keyof typeof CHIMES)[]) {
      this.buffers.set(name, chime(this.ctx, CHIMES[name]))
    }
    this.buffers.set('notify', notify(this.ctx))
  }

  /** Resume early so the first real sound doesn't pay for waking the context. */
  private unlockOnFirstGesture() {
    const unlock = () => {
      void this.ctx?.resume()
      window.removeEventListener('pointerdown', unlock, true)
      window.removeEventListener('keydown', unlock, true)
    }
    window.addEventListener('pointerdown', unlock, true)
    window.addEventListener('keydown', unlock, true)
  }
}

/** Notes one after another, each a sine with a fast attack and a long fade, like a small bell. */
function chime(ctx: AudioContext, notes: readonly number[]): AudioBuffer {
  const step = 0.18
  const ring = 1.2
  const rate = ctx.sampleRate
  const buffer = ctx.createBuffer(1, Math.ceil((step * (notes.length - 1) + ring) * rate), rate)
  const data = buffer.getChannelData(0)
  notes.forEach((freq, i) => {
    const offset = Math.round(i * step * rate)
    for (let n = 0; n < ring * rate && offset + n < data.length; n++) {
      const t = n / rate
      const envelope = Math.min(1, t / 0.005) * Math.exp(-t * 4)
      data[offset + n] = (data[offset + n] ?? 0) + 0.3 * envelope * Math.sin(2 * Math.PI * freq * t)
    }
  })
  return buffer
}

/**
 * The bell: two wooden notes a fifth apart, like a marimba. Each note is a sine with an
 * overtone two octaves up that dies fast, which gives the knock.
 */
function notify(ctx: AudioContext): AudioBuffer {
  const rate = ctx.sampleRate
  const buffer = ctx.createBuffer(1, Math.ceil(0.8 * rate), rate)
  const data = buffer.getChannelData(0)
  const partials = [
    [1, 1, 9],
    [4, 0.35, 27],
    [10, 0.08, 54],
  ] as const
  ;[1047, 1568].forEach((freq, i) => {
    const offset = Math.round(i * 0.1 * rate)
    for (let n = 0; offset + n < data.length; n++) {
      const t = n / rate
      const attack = Math.min(1, t / 0.003)
      let v = 0
      for (const [mult, amp, decay] of partials) v += amp * Math.exp(-t * decay) * Math.sin(2 * Math.PI * freq * mult * t)
      data[offset + n] = (data[offset + n] ?? 0) + 0.22 * attack * v
    }
  })
  return buffer
}

export const sound = new SoundPlayer()
