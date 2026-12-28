import { Chain, Delay, type ChainSpec } from '@gfargo/tsoundkit/fx'
import type { AudioBlock } from '../link/protocol.js'
import { type BusName, type FxState, stripOf } from './state.js'

export const SAMPLE_RATE = 44_100
export const CHANNELS = 2

/**
How much audio each app's input holds, in frames: enough for any block to
land however far ahead it is sent.
*/
const RING_FRAMES = SAMPLE_RATE * 2

/**
How long tFx may hold an app's send back to line it up: past this, blocks
are too late to be worth hearing in time and are played as they come.
*/
export const MAX_DELAY_SECONDS = 0.25

/**
Blocks an app sends while its wait settles, before late ones are counted.
*/
const SETTLE_BLOCKS = 40

/**
Spare time kept in front of every block when the wait has to grow, so one
late block doesn't make the next late too.
*/
const PAD_SECONDS = 0.004

/**
How long the wait has to be longer than needed before it shrinks.
*/
const SHRINK_AFTER_SECONDS = 4

/**
Blocks more than this far from where they belong are dropped: an app whose
clock jumped, or one that was stopped with Ctrl+Z.
*/
const FAR_SECONDS = 1

const METER_FALL = 0.94

/**
One app's send, laid out on tFx's own timeline. Each block goes where the
app says it is heard, plus a small wait that grows when blocks come late
and shrinks again when they come early, so the effects follow the dry
sound as closely as the trip between the two processes allows.
*/
export class AppInput {
  readonly ring = new Float32Array(RING_FRAMES * CHANNELS)
  /**
  Frames tFx waits after the frame a block belongs to.
  */
  delayFrames = 0
  blocks = 0
  late = 0
  dropped = 0
  peak = 0
  /**
  The first frame no block has filled yet.
  */
  private coveredUntil = -1
  private headroomLow = Infinity
  private headroomSince = 0
  private readonly pad = Math.round(PAD_SECONDS * SAMPLE_RATE)
  private readonly maxDelay = Math.round(MAX_DELAY_SECONDS * SAMPLE_RATE)

  /**
  Seconds after the dry sound that this app's effects are heard.
  */
  get delaySeconds(): number {
    return this.delayFrames / SAMPLE_RATE
  }

  /**
  Put a block in place. `at` is the output frame its first frame belongs
  on, before the wait; `next` is the first frame tFx has not rendered.
  */
  place(audio: Float32Array, at: number, next: number): void {
    if (Math.abs(at - next) > FAR_SECONDS * SAMPLE_RATE) {
      this.dropped++
      return
    }

    const frames = audio.length / CHANNELS

    this.blocks++
    let start = at + this.delayFrames
    const headroom = start - next
    if (headroom < 0) {
      // The wait starts at nothing and grows to fit the first blocks, so
      // those don't count as late.
      if (this.blocks > SETTLE_BLOCKS) {
        this.late++
      }

      this.delayFrames = Math.min(
        this.maxDelay,
        this.delayFrames - headroom + this.pad
      )
      start = at + this.delayFrames
    }

    this.shrink(start - next, next)
    // Never write over the part that is being played.
    const from = Math.max(start, next)
    for (let frame = from; frame < start + frames; frame++) {
      const source = (frame - start) * CHANNELS
      const slot = (frame % RING_FRAMES) * CHANNELS
      this.ring[slot] = audio[source]!
      this.ring[slot + 1] = audio[source + 1]!
    }

    this.coveredUntil = Math.max(this.coveredUntil, start + frames)
  }

  /**
  Add `frames` frames from `from` on into `target`, times `gain`, and clear
  them, so a gap in the app's blocks plays as silence rather than old sound.
  */
  take(target: Float32Array, from: number, frames: number): void {
    let peak = this.peak * METER_FALL
    for (let index = 0; index < frames; index++) {
      const slot = ((from + index) % RING_FRAMES) * CHANNELS
      const left = this.ring[slot]!
      const right = this.ring[slot + 1]!
      this.ring[slot] = 0
      this.ring[slot + 1] = 0
      target[index * CHANNELS] = left
      target[index * CHANNELS + 1] = right
      peak = Math.max(peak, Math.abs(left), Math.abs(right))
    }

    this.peak = peak
  }

  /**
  Bring the wait down when every block for a while has come with time to
  spare.
  */
  private shrink(headroom: number, now: number): void {
    this.headroomLow = Math.min(this.headroomLow, headroom)
    if (now - this.headroomSince < SHRINK_AFTER_SECONDS * SAMPLE_RATE) {
      return
    }

    const spare = this.headroomLow - this.pad * 2
    if (spare > 0) {
      this.delayFrames = Math.max(0, this.delayFrames - Math.floor(spare / 2))
    }

    this.headroomLow = Infinity
    this.headroomSince = now
  }
}

type Bus = {
  chain: Chain
  /**
  The spec the chain was built from, to tell a new set of effects from new
  settings on the same ones.
  */
  kinds: string
  buffer: Float32Array
  peak: number
}

const kindsOf = (spec: ChainSpec): string =>
  spec.slots.map((slot) => slot.effect).join(',')

const SILENT_PEAK = 1e-4

/**
What tFx plays: every app's send, split to the Space and Echo buses by its
send knobs, the returns summed, and the master chain over them. In Sends
mode only the effects come out of tFx; the dry sound plays from each app.
The stream adds the limiter after the master chain.
*/
export class HubMixer {
  frame = 0
  readonly inputs = new Map<string, AppInput>()
  private state: FxState
  private readonly buses: Record<BusName, Bus>
  private send = new Float32Array(0)
  private output = new Float32Array(0)
  private beat = 0
  /**
  The sends and returns as the last block ended, to ease from.
  */
  private readonly levels = new Map<string, number>()

  constructor(state: FxState) {
    this.state = state
    const bus = (name: BusName): Bus => ({
      chain: new Chain(
        { sampleRate: SAMPLE_RATE, tempo: state.tempo },
        state[name]
      ),
      kinds: kindsOf(state[name]),
      buffer: new Float32Array(0),
      peak: 0,
    })
    this.buses = {
      space: bus('space'),
      echo: bus('echo'),
      master: bus('master'),
    }
  }

  /**
  Take on new settings. Effects that stay keep ringing; a bus whose set of
  effects changed is built again.
  */
  setState(state: FxState): void {
    for (const name of ['space', 'echo', 'master'] as const) {
      const spec = state[name]
      const bus = this.buses[name]
      const kinds = kindsOf(spec)
      if (kinds === bus.kinds) {
        for (const [index, slot] of spec.slots.entries()) {
          const target = bus.chain.slots[index]
          if (!target) {
            continue
          }

          target.bypass = slot.bypass ?? false
          for (const param of target.effect.params) {
            target.effect.set(
              param.key,
              slot.params?.[param.key] ?? param.default
            )
          }
        }
      } else {
        bus.chain = new Chain(
          { sampleRate: SAMPLE_RATE, tempo: state.tempo },
          spec
        )
        bus.kinds = kinds
      }
    }

    if (state.tempo !== this.state.tempo) {
      for (const bus of Object.values(this.buses)) {
        bus.chain.setTempo(state.tempo)
      }
    }

    this.state = state
  }

  /**
  The app's input, made on first use.
  */
  input(strip: string): AppInput {
    let input = this.inputs.get(strip)
    if (!input) {
      input = new AppInput()
      this.inputs.set(strip, input)
    }

    return input
  }

  remove(strip: string): void {
    this.inputs.delete(strip)
    this.levels.delete(`${strip} space`)
    this.levels.delete(`${strip} echo`)
  }

  /**
  Place one block. `frameAt` turns a time on the shared clock into the
  output frame heard then.
  */
  receive(
    strip: string,
    block: AudioBlock,
    frameAt: (time: number) => number
  ): void {
    this.input(strip).place(
      block.audio,
      Math.round(frameAt(block.time)),
      this.frame
    )
  }

  /**
  The longest wait any app's effects have now, in seconds: how late the
  echoes would land, so the Echo bus takes it off its time.
  */
  get delaySeconds(): number {
    let longest = 0
    for (const input of this.inputs.values()) {
      longest = Math.max(longest, input.delaySeconds)
    }

    return longest
  }

  /**
  Meter levels, 0 to about 1, falling slowly between peaks.
  */
  get meters(): Record<BusName, number> {
    return {
      space: this.buses.space.peak,
      echo: this.buses.echo.peak,
      master: this.buses.master.peak,
    }
  }

  setBeat(beat: number): void {
    this.beat = beat
  }

  render(frames: number): Float32Array {
    const length = frames * CHANNELS
    if (this.send.length < length) {
      this.send = new Float32Array(length)
      this.output = new Float32Array(length)
      for (const bus of Object.values(this.buses)) {
        bus.buffer = new Float32Array(length)
      }
    }

    const { space, echo, master } = this.buses
    space.buffer.fill(0, 0, length)
    echo.buffer.fill(0, 0, length)
    let anySound = false
    for (const [name, input] of this.inputs) {
      input.take(this.send, this.frame, frames)
      const strip = stripOf(this.state, name)
      if (strip.muted || input.peak < SILENT_PEAK) {
        this.levels.delete(`${name} space`)
        this.levels.delete(`${name} echo`)
        continue
      }

      anySound = true
      const toSpace = this.ease(`${name} space`, strip.sendA, frames)
      const toEcho = this.ease(`${name} echo`, strip.sendB, frames)
      for (let index = 0; index < length; index++) {
        const sample = this.send[index]!
        const frame = Math.floor(index / CHANNELS) + 1
        space.buffer[index]! += sample * (toSpace.from + toSpace.step * frame)
        echo.buffer[index]! += sample * (toEcho.from + toEcho.step * frame)
      }
    }

    const compensation = this.delaySeconds
    for (const slot of echo.chain.slots) {
      if (slot.effect instanceof Delay) {
        slot.effect.setCompensation(compensation)
      }
    }

    const { output } = this
    output.fill(0, 0, length)
    for (const name of ['space', 'echo'] as const) {
      const bus = this.buses[name]
      // A bus with nothing coming in and nothing left ringing can rest.
      if (this.state.bypass[name] || (!anySound && bus.chain.tail() === 0)) {
        bus.peak *= METER_FALL
        this.levels.delete(name)
        continue
      }

      bus.chain.setBeat(this.beat)
      bus.chain.process(bus.buffer, frames)
      const level = this.ease(name, this.state.returns[name], frames)
      let peak = bus.peak * METER_FALL
      for (let index = 0; index < length; index++) {
        const frame = Math.floor(index / CHANNELS) + 1
        const sample = bus.buffer[index]! * (level.from + level.step * frame)
        output[index]! += sample
        peak = Math.max(peak, Math.abs(sample))
      }

      bus.peak = peak
    }

    if (!this.state.bypass.master) {
      master.chain.process(output, frames)
    }

    let peak = master.peak * METER_FALL
    for (let index = 0; index < length; index++) {
      peak = Math.max(peak, Math.abs(output[index]!))
    }

    master.peak = peak
    this.frame += frames
    return output.subarray(0, length)
  }

  /**
  A send or return on its way to `target` over a block of `frames`, so one
  turned while sound plays doesn't click. One with nothing playing before
  it starts there.
  */
  private ease(
    key: string,
    target: number,
    frames: number
  ): { from: number; step: number } {
    const from = this.levels.get(key) ?? target
    this.levels.set(key, target)
    return { from, step: (target - from) / frames }
  }

  /**
  Silence every effect's tail, for the panic key.
  */
  reset(): void {
    for (const bus of Object.values(this.buses)) {
      bus.chain.reset()
      bus.peak = 0
    }
  }
}
