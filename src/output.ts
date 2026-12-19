import process from 'node:process'
import {
  installHint,
  isOnPath,
  parseStreamPlayer,
  streamPlayers,
  unavailablePlayer,
} from '@gfargo/tsoundkit/players'
import {
  AudioStream,
  openStream,
  type AudioStreamOptions,
  type Renderer,
} from '@gfargo/tsoundkit/stream'
import { CHANNELS, SAMPLE_RATE } from './engine/mixer.js'

/**
Where the sound goes, as the rest of tFx sees it.
*/
export type AudioOutput = {
  readonly kind: 'stream' | 'silent'
  /**
  The player the sound goes to, or "off".
  */
  readonly name: string
  /**
  No player was found to play the sound, as opposed to `--output none`.
  */
  readonly noPlayer?: boolean
  /**
  Seconds between asking for a sound and hearing it.
  */
  readonly latency: number
  onProblem?: (message: string) => void
  onNotice?: (message: string) => void
  /**
  The mixer frame being heard now.
  */
  heardFrame(): number
  /**
  The mixer frame a note played on the keyboard now should start at.
  */
  playFrame(): number
  close(): void
}

/**
TFx's sound over tSoundKit's audio stream, which pulls from the mixer a
few milliseconds ahead of the player, limits it, and moves to another player
if one stops. With no player it still keeps time, so the line plays on the
screen.
*/
export class StreamOutput implements AudioOutput {
  onProblem?: (message: string) => void
  onNotice?: (message: string) => void
  private gaveUp = false

  constructor(
    readonly stream: AudioStream,
    readonly kind: AudioOutput['kind'] = 'stream',
    readonly noPlayer = false
  ) {}

  get name(): string {
    return this.gaveUp ? 'off' : this.stream.name
  }

  get latency(): number {
    return this.stream.latency
  }

  heardFrame(): number {
    return this.stream.heardFrame()
  }

  playFrame(): number {
    return this.stream.playFrame()
  }

  /**
  Sound moved to `name`, or stopped for good.
  */
  playerChanged(name: string | undefined, message: string): void {
    if (name === undefined) {
      this.gaveUp = true
      this.onProblem?.(message)
    } else {
      this.onNotice?.(message)
    }
  }

  /**
  The player gave up and nothing plays now.
  */
  get stopped(): boolean {
    return this.gaveUp
  }

  close(): void {
    this.stream.close()
  }
}

/**
No sound, but the mixer keeps running on the clock.
*/
export const silentOutput = (
  renderer: Renderer,
  options: Partial<Omit<AudioStreamOptions, 'renderer'>> = {},
  noPlayer = false
): StreamOutput =>
  new StreamOutput(
    new AudioStream({
      sampleRate: SAMPLE_RATE,
      channels: CHANNELS,
      sinkLatency: 0,
      ...options,
      name: 'off',
      renderer,
      sink: undefined,
    }),
    'silent',
    noPlayer
  )

export type OpenOutputOptions = {
  /**
  A player such as "pacat" or "sox", or "none".
  */
  prefer?: string
  /**
  A command that plays raw audio from its input.
  */
  streamCommand?: string
  /**
  Seconds to use as the output latency, in place of the player's own guess.
  */
  latency?: number
  /**
  The playerBuffer setting, 1 to 4: how many times its usual buffer each
  player keeps, passed to streamPlayers as bufferScale.
  */
  playerBuffer?: number
  platform?: NodeJS.Platform
  isInstalled?: (command: string) => boolean
  /**
  Seconds to keep rendered ahead of the clock.
  */
  lead?: number
}

/**
The names `--output` takes: each player tFx can stream to, and "none".
*/
export const outputNames = (
  platform: NodeJS.Platform = process.platform
): string[] => [
  ...streamPlayers(platform, 'tFx').map((player) => player.name),
  'none',
]

/**
Why an output name can't be used, worded to follow its name, or undefined.
*/
export const outputNameReason = (
  name: string | undefined,
  platform: NodeJS.Platform = process.platform
): string | undefined =>
  name === undefined || name === 'off' || outputNames(platform).includes(name)
    ? undefined
    : `must be one of: ${outputNames(platform).join(', ')}`

/**
Checks the `--output` flag, or undefined when it is fine or not set.
*/
export const outputNameProblem = (
  name: string | undefined,
  platform: NodeJS.Platform = process.platform
): string | undefined => {
  const reason = outputNameReason(name, platform)
  return reason === undefined ? undefined : `--output ${reason}`
}

/**
Start the first player that's installed and plays, or go silent and say
why.
*/
export const openOutput = async (
  renderer: Renderer,
  options: OpenOutputOptions = {}
): Promise<{ output: StreamOutput; problems: string[] }> => {
  const { prefer, platform } = options
  if (prefer === 'none' || prefer === 'off') {
    return {
      output: silentOutput(
        renderer,
        options.lead === undefined ? {} : { lead: options.lead }
      ),
      problems: [],
    }
  }

  const custom =
    options.streamCommand === undefined
      ? undefined
      : parseStreamPlayer(options.streamCommand)
  const known = streamPlayers(platform, 'tFx', {
    bufferScale: options.playerBuffer,
  })
  const players = custom
    ? [custom]
    : known.filter((player) => prefer === undefined || player.name === prefer)
  const isInstalled = options.isInstalled ?? isOnPath
  const available = (player: { command: string }) => isInstalled(player.command)
  let output: StreamOutput | undefined
  const opened = await openStream({
    appName: 'tFx',
    renderer,
    sampleRate: SAMPLE_RATE,
    channels: CHANNELS,
    players,
    available,
    playerLatency: options.latency,
    ...(options.lead !== undefined && { lead: options.lead }),
    onChange(name, message) {
      output?.playerChanged(name, message)
    },
  })
  if (opened.stream) {
    output = new StreamOutput(opened.stream)
    return { output, problems: opened.problems }
  }

  const problems = [...opened.problems]
  if (opened.failures.length === 0) {
    if (custom) {
      problems.push(`Couldn't find ${custom.command}`)
    } else if (prefer === undefined) {
      problems.push(installHint('tFx', platform))
    } else {
      problems.push(
        unavailablePlayer(prefer, {
          appName: 'tFx',
          players: known,
          available,
          platform,
        }) ?? installHint('tFx', platform)
      )
    }
  }

  return { output: silentOutput(renderer, {}, true), problems }
}
