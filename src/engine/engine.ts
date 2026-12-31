import type { SoundState } from '@gfargo/tsoundkit/header'
import { joinSync, syncMessages, type SyncLink } from '@gfargo/tsoundkit/sync'
import { fxAddress, sharedClock } from '../link/protocol.js'
import {
  openOutput,
  type OpenOutputOptions,
  type StreamOutput,
} from '../output.js'
import { AlreadyRunningError, Hub, type Connection, type Level } from './hub.js'
import { HubMixer, SAMPLE_RATE } from './mixer.js'
import type { FxState } from './state.js'

/**
The sound side of tFx: the socket apps send to, the mixer and the player.
It runs on a worker thread, so a slow redraw of the screen never holds up
the sound (the phase 0 test showed that costs up to 65 ms). The screen
talks to it with the messages below.
*/

export type StripSnapshot = {
  name: string
  app: string
  peak: number
  /**
  Milliseconds after the dry sound that its effects are heard.
  */
  delayMs: number
  late: number
  blocks: number
}

export type Snapshot = {
  strips: StripSnapshot[]
  meters: { space: number; echo: number; master: number }
}

export type ToEngine =
  | { type: 'state'; state: FxState }
  | { type: 'tempo'; tempo: number }
  | { type: 'panic' }
  /**
  The player turned an app up or down here, or muted it.
  */
  | { type: 'level'; strip: string; level: Level }
  | { type: 'close' }

export type FromEngine =
  | {
      type: 'ready'
      output: string
      /**
      How the sound stands, for the header's sound part.
      */
      sound: SoundState
      problems: string[]
      address: string
    }
  | { type: 'failed'; reason: string }
  | { type: 'snapshot'; snapshot: Snapshot }
  | { type: 'join'; strip: string; app: string }
  | { type: 'leave'; strip: string }
  /**
  An app said how loud it is.
  */
  | { type: 'level'; strip: string; level: Level }
  | { type: 'player'; output: string; sound: SoundState }
  | { type: 'tempo'; tempo: number; app?: string }
  /**
  How the shared beat stands: who leads and who's on it, or `off` when
  tFx couldn't join it.
  */
  | { type: 'sync'; link: SyncState | 'off' }
  | { type: 'notice'; text: string }
  /**
  Something wrong. `id` names what it is about, so a later message can
  replace it.
  */
  | { type: 'problem'; text: string; id?: string; short?: string }

export type SyncState = Pick<SyncLink, 'role' | 'apps'>

export type EngineOptions = OpenOutputOptions & {
  state: FxState
  address?: string
  sync?: boolean
  /**
  Where the shared beat is, for tests. The shared place by default.
  */
  syncAddress?: string
  /**
  Snapshots a second for the screen.
  */
  snapshotsPerSecond?: number
}

const SNAPSHOT_HZ = 20

/**
A level as the screen can tell it apart: to a thousandth, so a meter that
has fallen silent stops changing.
*/
const shown = (level: number): number => Math.round(level * 1000)

/**
Whether two snapshots would draw the same, so the screen isn't redrawn 20
times a second while nothing moves.
*/
export const sameSnapshot = (a: Snapshot | undefined, b: Snapshot): boolean =>
  a?.strips.length === b.strips.length &&
  a.strips.every((strip, index) => {
    const other = b.strips[index]!
    return (
      strip.name === other.name &&
      strip.app === other.app &&
      shown(strip.peak) === shown(other.peak) &&
      Math.round(strip.delayMs) === Math.round(other.delayMs) &&
      strip.late === other.late
    )
  }) &&
  shown(a.meters.space) === shown(b.meters.space) &&
  shown(a.meters.echo) === shown(b.meters.echo) &&
  shown(a.meters.master) === shown(b.meters.master) &&
  a.meters.master >= 1 === b.meters.master >= 1

export class FxEngine {
  readonly mixer: HubMixer
  private output: StreamOutput | undefined
  private hub: Hub | undefined
  private link: SyncLink | undefined
  private timer: NodeJS.Timeout | undefined
  private readonly connections = new Map<string, Connection>()
  private readonly sentDelay = new Map<string, number>()
  /**
  What the apps said of their levels since the last tick: a fader says so
  a hundred times a second.
  */
  private readonly levels = new Map<string, Level>()
  private state: FxState
  private lastSnapshot: Snapshot | undefined

  constructor(
    private readonly options: EngineOptions,
    private readonly post: (message: FromEngine) => void
  ) {
    this.state = options.state
    this.mixer = new HubMixer(options.state)
  }

  async start(): Promise<void> {
    const address = this.options.address ?? fxAddress()
    const hub = new Hub(address, {
      onJoin: (connection) => {
        this.connections.set(connection.strip, connection)
        this.mixer.input(connection.strip)
        this.post({
          type: 'join',
          strip: connection.strip,
          app: connection.hello.app,
        })
        this.tell(connection)
      },
      onAudio: (connection, block) => {
        this.mixer.receive(connection.strip, block, this.frameAt)
      },
      onLeave: (connection) => {
        this.connections.delete(connection.strip)
        this.sentDelay.delete(connection.strip)
        this.levels.delete(connection.strip)
        this.mixer.remove(connection.strip)
        this.post({ type: 'leave', strip: connection.strip })
      },
      onLevel: (connection, level) => {
        this.levels.set(connection.strip, {
          ...this.levels.get(connection.strip),
          ...level,
        })
      },
      onRefused: (reason) => {
        this.post({ type: 'problem', text: reason, id: `refused:${reason}` })
      },
    })
    try {
      await hub.listen()
    } catch (error) {
      this.post({
        type: 'failed',
        reason:
          error instanceof AlreadyRunningError
            ? `${error.message}. Quit that one first, or use it.`
            : ((error as Error).message ?? error),
      })
      return
    }

    this.hub = hub
    const { output, problems } = await openOutput(this.mixer, {
      ...this.options,
      lead: this.options.lead ?? 0.03,
    })
    output.onProblem = (text) => {
      this.post({ type: 'problem', text, id: 'player' })
      this.post({ type: 'player', output: output.name, sound: output.sound })
    }

    output.onNotice = (text) => {
      this.post({ type: 'notice', text })
      this.post({ type: 'player', output: output.name, sound: output.sound })
    }

    this.output = output
    this.post({
      type: 'ready',
      output: output.name,
      sound: output.sound,
      problems,
      address,
    })
    if (this.options.sync) {
      await this.joinLink()
    }

    this.timer = setInterval(
      () => {
        this.tick()
      },
      1000 / (this.options.snapshotsPerSecond ?? SNAPSHOT_HZ)
    )
  }

  receive(message: ToEngine): void {
    switch (message.type) {
      case 'state': {
        const lookChanged = message.state.look !== this.state.look
        this.state = message.state
        this.mixer.setState(message.state)
        if (lookChanged) {
          for (const connection of this.connections.values()) {
            this.tell(connection)
          }
        }

        break
      }

      case 'tempo': {
        this.link?.setTempo(message.tempo)
        break
      }

      case 'level': {
        // Newer than what the app said of the same before it.
        const waiting = this.levels.get(message.strip)
        if (waiting !== undefined) {
          const { volume, muted } = message.level
          this.levels.set(message.strip, {
            ...waiting,
            ...(volume !== undefined && { volume }),
            ...(muted !== undefined && { muted }),
          })
        }

        this.connections.get(message.strip)?.setLevel(message.level)
        break
      }

      case 'panic': {
        this.mixer.reset()
        break
      }

      case 'close': {
        this.close()
        break
      }
    }
  }

  close(): void {
    clearInterval(this.timer)
    this.hub?.close()
    this.link?.close()
    this.output?.close()
  }

  /**
  The output frame heard at a time on the shared clock.
  */
  private readonly frameAt = (time: number): number => {
    const { output } = this
    return output
      ? output.heardFrame() + (time - sharedClock()) * SAMPLE_RATE
      : this.mixer.frame
  }

  private tell(connection: Connection): void {
    const delay = this.mixer.inputs.get(connection.strip)?.delaySeconds ?? 0
    this.sentDelay.set(connection.strip, delay)
    connection.send({ look: this.state.look, delay })
  }

  private tick(): void {
    for (const [strip, level] of this.levels) {
      this.post({ type: 'level', strip, level })
    }

    this.levels.clear()
    const strips: StripSnapshot[] = []
    for (const [name, connection] of this.connections) {
      const input = this.mixer.inputs.get(name)
      if (!input) {
        continue
      }

      strips.push({
        name,
        app: connection.hello.app,
        peak: input.peak,
        delayMs: input.delaySeconds * 1000,
        late: input.late,
        blocks: input.blocks,
      })
      // Tell an app when its effects move by more than a couple of ms.
      if (
        Math.abs((this.sentDelay.get(name) ?? 0) - input.delaySeconds) > 0.002
      ) {
        this.tell(connection)
      }
    }

    const snapshot = { strips, meters: this.mixer.meters }
    if (sameSnapshot(this.lastSnapshot, snapshot)) {
      return
    }

    this.lastSnapshot = snapshot
    this.post({ type: 'snapshot', snapshot })
  }

  private async joinLink(): Promise<void> {
    try {
      const link = await joinSync({
        app: 'tfx',
        tempo: this.state.tempo,
        ...(this.options.syncAddress !== undefined && {
          address: this.options.syncAddress,
        }),
      })
      this.link = link
      this.post({ type: 'tempo', tempo: link.grid.tempo })
      this.post({ type: 'sync', link: syncState(link) })
      link.onChange((change) => {
        this.post({ type: 'tempo', tempo: change.grid.tempo, app: change.app })
        this.post({ type: 'sync', link: syncState(link) })
      })
    } catch (error) {
      this.post({ type: 'sync', link: 'off' })
      this.post({
        type: 'problem',
        id: 'sync',
        // The shared wording first, then why.
        text: `${syncMessages.unreachable('tFx')} (${(error as Error).message ?? error})`,
        short: syncMessages.unreachable('tFx'),
      })
    }
  }
}

/**
What the screen needs to word the link's status, as plain data it can be
posted.
*/
const syncState = (link: SyncLink): SyncState => ({
  role: link.role,
  apps: [...link.apps],
})
