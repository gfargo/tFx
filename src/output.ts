import {
  openOutput as openAppOutput,
  type AppOutput,
  type OpenOutputOptions as AppOutputOptions,
} from '@gfargo/tsoundkit/output'
import type { Renderer } from '@gfargo/tsoundkit/stream'
import { CHANNELS, SAMPLE_RATE } from './engine/mixer.js'

export {
  outputNameProblem,
  outputNameReason,
  outputNames,
} from '@gfargo/tsoundkit/output'

/**
TFx's sound: the mixer over tSoundKit's audio stream. tFx is the hub the
apps send to, so it never sends to tFx itself.
*/
export type StreamOutput = AppOutput

export type OpenOutputOptions = Pick<
  AppOutputOptions,
  | 'prefer'
  | 'stream'
  | 'latency'
  | 'playerBuffer'
  | 'platform'
  | 'isInstalled'
  | 'lead'
>

/**
Start the first player that's installed and plays, or go silent and say
why.
*/
export const openOutput = async (
  renderer: Renderer,
  options: OpenOutputOptions = {}
) =>
  openAppOutput(renderer, {
    // Only these: the engine and the demo pass their own options along too.
    prefer: options.prefer,
    stream: options.stream,
    latency: options.latency,
    playerBuffer: options.playerBuffer,
    platform: options.platform,
    isInstalled: options.isInstalled,
    lead: options.lead,
    appName: 'tFx',
    sampleRate: SAMPLE_RATE,
    channels: CHANNELS,
  })
