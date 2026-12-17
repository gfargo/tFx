import { joinSync, type SyncLink } from '@gfargo/tsoundkit/sync'
import { fxAddress, sharedClock } from '../link/protocol.js'
import {
  openOutput,
  type OpenOutputOptions,
  type StreamOutput,
} from '../output.js'
import { AlreadyRunningError, Hub, type Connection } from './hub.js'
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
  | { type: 'close' }

export type FromEngine =
  | {
      type: 'ready'
      output: string
      noPlayer: boolean
      problems: string[]
      address: string
    }
  | { type: 'failed'; reason: string }
  | { type: 'snapshot'; snapshot: Snapshot }
  | { type: 'join'; strip: string; app: string }
  | { type: 'leave'; strip: string }
  | { type: 'tempo'; tempo: number; app?: string }
  | { type: 'sync'; status: string }
  | { type: 'notice'; text: string }
  | { type: 'problem'; text: string }

export type EngineOptions = OpenOutputOptions & {
  state: FxState
  address?: string
  sync?: boolean
  /**
  Snapshots a second for the screen.
  */
  snapshotsPerSecond?: number
}

const SNAPSHOT_HZ = 20

export class FxEngine {
  readonly mixer: HubMixer
  private output: StreamOutput | undefined
  private hub: Hub | undefined
  private link: SyncLink | undefined
  private timer: NodeJS.Timeout | undefined
  private readonly connections = new Map<string, Connection>()
  private readonly sentDelay = new Map<string, number>()
  private state: FxState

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
        this.mixer.remove(connection.strip)
        this.post({ type: 'leave', strip: connection.strip })
      },
      onRefused: (reason) => {
        this.post({ type: 'problem', text: reason })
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
      this.post({ type: 'problem', text })
    }

    output.onNotice = (text) => {
      this.post({ type: 'notice', text })
    }

    this.output = output
    this.post({
      type: 'ready',
      output: output.name,
      noPlayer: output.noPlayer ?? false,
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

    this.post({
      type: 'snapshot',
      snapshot: { strips, meters: this.mixer.meters },
    })
  }

  private async joinLink(): Promise<void> {
    try {
      const link = await joinSync({ app: 'tfx', tempo: this.state.tempo })
      this.link = link
      this.post({ type: 'tempo', tempo: link.grid.tempo })
      this.post({ type: 'sync', status: this.syncStatus(link) })
      link.onChange((change) => {
        this.post({ type: 'tempo', tempo: change.grid.tempo, app: change.app })
        this.post({ type: 'sync', status: this.syncStatus(link) })
      })
    } catch (error) {
      this.post({
        type: 'problem',
        text: `Couldn't join the other apps: ${(error as Error).message ?? error}`,
      })
    }
  }

  private syncStatus(link: SyncLink): string {
    const others = link.apps.filter((app) => app !== 'tfx')
    if (link.role === 'leader') {
      return others.length === 0 ? 'leading' : `leading ${others.join(', ')}`
    }

    return `following ${others[0] ?? 'the link'}`
  }
}
