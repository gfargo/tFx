import { LevelFilter, OutputLevel } from '@gfargo/tsoundkit/output-level'
import { DEFAULT_PATCH, type Patch } from '@gfargo/tsoundkit/patches'
import type { Renderer } from '@gfargo/tsoundkit/stream'
import { joinSync, syncMessages, type SyncLink } from '@gfargo/tsoundkit/sync'
import { PolySynth } from '@gfargo/tsoundkit/synth'
import { CHANNELS, SAMPLE_RATE } from './engine/mixer.js'
import { sharedClock } from './link/protocol.js'
import { FxSink } from './link/sink.js'
import {
  openOutput,
  type OpenOutputOptions,
  type StreamOutput,
} from './output.js'

/**
A small band to hear tFx with before your apps can send to it: drums, bass
and keys playing four bars round and round. It plays its own dry sound,
as an app in Sends mode does, and sends each part to tFx as if it were a
separate app.
*/

export const DEMO_PARTS = ['drums', 'bass', 'keys'] as const
export type DemoPart = (typeof DEMO_PARTS)[number]

const STEPS = 64
// A minor, F, C, G: one chord a bar.
const ROOTS = [45, 41, 48, 43]
const CHORDS = [
  [57, 60, 64],
  [57, 60, 65],
  [55, 60, 64],
  [55, 59, 62],
]
const BASS_STEPS = new Map([
  [0, 0],
  [3, 12],
  [6, 0],
  [10, 7],
  [14, 0],
])
const STAB_STEPS = new Set([2, 6, 11])

/**
Frames in one sixteenth-note step at a tempo.
*/
export const stepLength = (tempo: number): number =>
  Math.max(1, Math.round((SAMPLE_RATE * 60) / tempo / 4))

const patch = (overrides: Partial<Patch>): Patch => ({
  ...DEFAULT_PATCH,
  ...overrides,
})

const BASS = patch({
  name: 'Demo bass',
  wave1: 'square',
  wave2: 'saw',
  octave2: -1,
  cutoff: 0.38,
  resonance: 0.3,
  envAmount: 0.45,
  filterDecay: 0.3,
  decay: 0.4,
  sustain: 0.6,
  release: 0.15,
  voiceMode: 'mono',
  spread: 0,
  volume: 0.7,
})

const KEYS = patch({
  name: 'Demo keys',
  wave1: 'triangle',
  wave2: 'saw',
  detune: 0.25,
  mix: 0.35,
  cutoff: 0.55,
  envAmount: 0.35,
  filterDecay: 0.35,
  decay: 0.38,
  sustain: 0.15,
  release: 0.3,
  spread: 0.6,
  volume: 0.55,
})

/**
A few-line drum machine: a kick that falls in pitch, a snare of noise and
a tone, and a ticking hat.
*/
class Drums {
  private kick = 0
  private kickPhase = 0
  private snare = 0
  private hat = 0
  private hatOpen = false
  private seed = 1
  private hatLow = 0

  hit(step: number): void {
    const inBar = step % 16
    const bar = Math.floor(step / 16)
    if (inBar === 0 || inBar === 8 || (bar === 3 && inBar === 10)) {
      this.kick = 1
      this.kickPhase = 0
    }

    if (inBar === 4 || inBar === 12) {
      this.snare = 1
    }

    if (!(inBar % 2 === 0 || (bar === 3 && inBar > 11))) {
      return
    }

    this.hat = inBar % 4 === 2 ? 0.7 : 0.45
    this.hatOpen = inBar === 14
  }

  render(target: Float32Array, offset: number, frames: number): void {
    for (let index = offset; index < offset + frames; index++) {
      this.seed = (this.seed * 1_103_515_245 + 12_345) % 2_147_483_648
      const noise = this.seed / 1_073_741_824 - 1
      let sample = 0
      if (this.kick > 1e-4) {
        const pitch = 45 + 110 * this.kick ** 6
        this.kickPhase += pitch / SAMPLE_RATE
        sample += Math.sin(2 * Math.PI * this.kickPhase) * this.kick * 0.9
        this.kick *= 0.9997
      }

      if (this.snare > 1e-4) {
        sample +=
          (noise * 0.5 + Math.sin(index * 0.042) * 0.3) * this.snare * 0.5
        this.snare *= 0.9993
      }

      if (this.hat > 1e-4) {
        // High-pass the noise so the hat ticks rather than hisses.
        this.hatLow += (noise - this.hatLow) * 0.4
        sample += (noise - this.hatLow) * this.hat * 0.25
        this.hat *= this.hatOpen ? 0.99985 : 0.9985
      }

      target[index * CHANNELS] = sample
      target[index * CHANNELS + 1] = sample
    }
  }
}

/**
Renders the band and sends each part to tFx, stamped with when it is heard.
*/
export class DemoBand implements Renderer {
  frame = 0
  /**
  When an output frame is heard, on the shared clock. Set once the band
  has an output.
  */
  heardAt: ((frame: number) => number) | undefined
  readonly sinks: Map<DemoPart, FxSink> | undefined
  /**
  Each part's volume, which tFx can turn, as with an app.
  */
  readonly levels = {
    drums: new OutputLevel(),
    bass: new OutputLevel(),
    keys: new OutputLevel(),
  } satisfies Record<DemoPart, OutputLevel>

  private readonly filters = {
    drums: new LevelFilter(this.levels.drums, SAMPLE_RATE, CHANNELS),
    bass: new LevelFilter(this.levels.bass, SAMPLE_RATE, CHANNELS),
    keys: new LevelFilter(this.levels.keys, SAMPLE_RATE, CHANNELS),
  }

  private readonly drums = new Drums()
  private readonly bass = new PolySynth(SAMPLE_RATE, BASS, { voices: 1 })
  private readonly keys = new PolySynth(SAMPLE_RATE, KEYS, { voices: 6 })
  private stepFrames = 0
  private currentTempo = 120
  private step = -1
  private untilStep = 0
  private held: number[] = []
  private bassNote: number | undefined
  private buffers = {
    drums: new Float32Array(0),
    bass: new Float32Array(0),
    keys: new Float32Array(0),
    left: new Float32Array(0),
    right: new Float32Array(0),
    mix: new Float32Array(0),
  }

  constructor({
    tempo = 120,
    sinks = true,
    address,
  }: { tempo?: number; sinks?: boolean; address?: string } = {}) {
    this.tempo = tempo
    this.sinks = sinks
      ? new Map(
          DEMO_PARTS.map((name) => [
            name,
            new FxSink({
              app: 'demo',
              name,
              level: this.levels[name],
              sampleRate: SAMPLE_RATE,
              ...(address !== undefined && { address }),
            }),
          ])
        )
      : undefined
  }

  /**
  Beats a minute. The band can follow a tempo that changes: the step in
  progress finishes at the old length, and the next ones take the new.
  */
  get tempo(): number {
    return this.currentTempo
  }

  set tempo(tempo: number) {
    if (!Number.isFinite(tempo) || tempo <= 0) {
      return
    }

    this.currentTempo = tempo
    this.stepFrames = stepLength(tempo)
  }

  /**
  Frames in one sixteenth-note step.
  */
  get stepLength(): number {
    return this.stepFrames
  }

  render(frames: number): Float32Array {
    const length = frames * CHANNELS
    if (this.buffers.mix.length < length) {
      this.buffers = {
        drums: new Float32Array(length),
        bass: new Float32Array(length),
        keys: new Float32Array(length),
        left: new Float32Array(frames),
        right: new Float32Array(frames),
        mix: new Float32Array(length),
      }
    }

    const { drums, bass, keys, mix } = this.buffers
    bass.fill(0, 0, length)
    keys.fill(0, 0, length)
    let done = 0
    while (done < frames) {
      if (this.untilStep === 0) {
        this.nextStep()
        this.untilStep = this.stepFrames
      }

      const count = Math.min(frames - done, this.untilStep)
      this.drums.render(drums, done, count)
      this.renderSynth(this.bass, bass, done, count)
      this.renderSynth(this.keys, keys, done, count)
      done += count
      this.untilStep -= count
    }

    const time = this.heardAt?.(this.frame)
    for (const [name, part] of [
      ['drums', drums],
      ['bass', bass],
      ['keys', keys],
    ] as const) {
      this.filters[name].process(part.subarray(0, length))
      if (time !== undefined) {
        this.sinks?.get(name)?.send(time, part.slice(0, length))
      }
    }

    for (let index = 0; index < length; index++) {
      mix[index] = (drums[index]! + bass[index]! + keys[index]!) * 0.8
    }

    this.frame += frames
    return mix.subarray(0, length)
  }

  close(): void {
    for (const sink of this.sinks?.values() ?? []) {
      sink.close()
    }
  }

  private renderSynth(
    synth: PolySynth,
    target: Float32Array,
    offset: number,
    frames: number
  ): void {
    const { left, right } = this.buffers
    left.fill(0, 0, frames)
    right.fill(0, 0, frames)
    synth.render(left, right, 0, frames)
    for (let index = 0; index < frames; index++) {
      target[(offset + index) * CHANNELS] = left[index]!
      target[(offset + index) * CHANNELS + 1] = right[index]!
    }
  }

  private nextStep(): void {
    this.step = (this.step + 1) % STEPS
    const bar = Math.floor(this.step / 16)
    const inBar = this.step % 16
    this.drums.hit(this.step)
    const bassOffset = BASS_STEPS.get(inBar)
    if (this.bassNote !== undefined) {
      this.bass.noteOff(this.bassNote)
      this.bassNote = undefined
    }

    if (bassOffset !== undefined) {
      this.bassNote = ROOTS[bar]! + bassOffset - 12
      this.bass.noteOn(this.bassNote, inBar === 0 ? 0.95 : 0.7)
    }

    for (const note of this.held) {
      this.keys.noteOff(note)
    }

    this.held = []
    if (!STAB_STEPS.has(inBar)) {
      return
    }

    this.held = CHORDS[bar]!
    for (const note of this.held) {
      this.keys.noteOn(note, inBar === 2 ? 0.8 : 0.6)
    }
  }
}

/**
Play the band until `close`. With no player it still keeps time and
sends, so tFx has something to show. With `sync` it joins the shared beat
like any app and follows the tempo as it changes; if it can't join, it keeps
its own tempo and says why in `syncProblem`.
*/
export const runDemo = async (
  options: OpenOutputOptions & {
    tempo?: number
    address?: string
    sync?: boolean
    syncAddress?: string
  } = {}
): Promise<{
  output: StreamOutput
  problems: string[]
  syncProblem: string | undefined
  close(): void
}> => {
  const band = new DemoBand({
    ...(options.tempo !== undefined && { tempo: options.tempo }),
    ...(options.address !== undefined && { address: options.address }),
  })
  let link: SyncLink | undefined
  let stopListening: (() => void) | undefined
  let syncProblem: string | undefined
  if (options.sync) {
    try {
      link = await joinSync({
        app: 'demo',
        tempo: band.tempo,
        ...(options.syncAddress !== undefined && {
          address: options.syncAddress,
        }),
      })
      band.tempo = link.grid.tempo
      stopListening = link.onChange(({ grid }) => {
        band.tempo = grid.tempo
      })
    } catch {
      syncProblem = syncMessages.unreachable({ subject: 'the demo band' })
    }
  }

  const { output, problems } = await openOutput(band, options)
  band.heardAt = (frame) =>
    sharedClock() + (frame - output.heardFrame()) / SAMPLE_RATE
  return {
    output,
    problems,
    syncProblem,
    close() {
      stopListening?.()
      link?.close()
      band.close()
      output.close()
    },
  }
}
