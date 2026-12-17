import { Chain, Delay } from '@gfargo/tsoundkit/fx'
import { Limiter } from '@gfargo/tsoundkit/dsp'
import { decodeWav, encodeWav, resample } from '@gfargo/tsoundkit/wav'
import { CHANNELS, SAMPLE_RATE } from './engine/mixer.js'
import type { FxState } from './engine/state.js'

/**
`tfx render`: put a WAV file through a look the way tFx would play it
live, for a bounce that sounds like the jam. The file is one app sending
to both buses; unlike in Sends mode, the master chain runs over the dry
sound too, since everything comes out of one place.
*/

export type RenderOptions = {
  state: FxState
  /**
  Sends for the file, 0 to 1. Default: the look's.
  */
  sendA: number
  sendB: number
  /**
  Seconds to let the effects ring on after the file ends, at most.
  */
  maxTail?: number
}

const BLOCK = 512
const TAIL_SECONDS = 8

/**
The file through the effects, as interleaved stereo at 44.1 kHz.
*/
export const renderThrough = (
  input: Float32Array,
  inputRate: number,
  { state, sendA, sendB, maxTail = TAIL_SECONDS }: RenderOptions
): Float32Array => {
  const mono =
    inputRate === SAMPLE_RATE ? input : resample(input, inputRate, SAMPLE_RATE)
  const context = { sampleRate: SAMPLE_RATE, tempo: state.tempo }
  const space = new Chain(context, state.space)
  const echo = new Chain(context, state.echo)
  const master = new Chain(context, state.master)
  for (const slot of echo.slots) {
    if (slot.effect instanceof Delay) {
      slot.effect.setCompensation(0)
    }
  }

  const limiter = new Limiter({ sampleRate: SAMPLE_RATE, channels: CHANNELS })
  const tailFrames = Math.round(maxTail * SAMPLE_RATE)
  const total = mono.length + tailFrames + limiter.latency
  const output = new Float32Array(total * CHANNELS)
  const dry = new Float32Array(BLOCK * CHANNELS)
  const toSpace = new Float32Array(BLOCK * CHANNELS)
  const toEcho = new Float32Array(BLOCK * CHANNELS)
  let end = total
  for (let start = 0; start < total; start += BLOCK) {
    const frames = Math.min(BLOCK, total - start)
    for (let index = 0; index < frames; index++) {
      const sample = mono[start + index] ?? 0
      for (let channel = 0; channel < CHANNELS; channel++) {
        dry[index * CHANNELS + channel] = sample
        toSpace[index * CHANNELS + channel] = state.bypass.space
          ? 0
          : sample * sendA
        toEcho[index * CHANNELS + channel] = state.bypass.echo
          ? 0
          : sample * sendB
      }
    }

    space.process(toSpace, frames)
    echo.process(toEcho, frames)
    for (let index = 0; index < frames * CHANNELS; index++) {
      dry[index] =
        dry[index]! +
        toSpace[index]! * state.returns.space +
        toEcho[index]! * state.returns.echo
    }

    if (!state.bypass.master) {
      master.process(dry, frames)
    }

    output.set(dry.subarray(0, frames * CHANNELS), start * CHANNELS)
    // Stop once the file is over and the effects have died away.
    if (
      start > mono.length + limiter.latency &&
      space.tail() === 0 &&
      echo.tail() === 0 &&
      master.tail() === 0
    ) {
      end = start + frames
      break
    }
  }

  const limited = limiter.process(output.subarray(0, end * CHANNELS))
  return limited.slice(limiter.latency * CHANNELS)
}

/**
Read a WAV file, render it and encode the result as a 16-bit stereo WAV.
*/
export const renderFile = (
  bytes: Uint8Array,
  options: RenderOptions
): Uint8Array => {
  const decoded = decodeWav(bytes)
  return encodeWav(
    renderThrough(decoded.data, decoded.sampleRate, options),
    SAMPLE_RATE,
    CHANNELS
  )
}
