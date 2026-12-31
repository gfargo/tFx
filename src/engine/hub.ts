import { Buffer } from 'node:buffer'
import fs from 'node:fs'
import net from 'node:net'
import process from 'node:process'
import {
  encodeMessage,
  FrameReader,
  parseHello,
  parseLevel,
  type AudioBlock,
  type Hello,
  type LevelMessage,
} from '../link/protocol.js'

/**
The socket apps send to. It lets each app in, names its strip, hands its
blocks on, and tells it when its strip changes.
*/

export type Connection = {
  /**
  The strip's name: the name the sender gave, else the app's own, with a
  number after it when that is taken.
  */
  readonly strip: string
  readonly hello: Hello
  send(state: { look: string; delay: number }): void
  /**
  Turn the app itself up or down, or mute it.
  */
  setLevel(level: Level): void
}

/**
How loud an app is: its own volume, 0 to 1, and whether tFx has it muted.
*/
export type Level = Omit<LevelMessage, 'type'>

export type HubEvents = {
  onJoin(connection: Connection): void
  onAudio(connection: Connection, block: AudioBlock): void
  onLeave(connection: Connection, reason?: string): void
  /**
  An app said how loud it is. One that never does can't be turned from here.
  */
  onLevel?(connection: Connection, level: Level): void
  /**
  An app that couldn't join, and why.
  */
  onRefused?(reason: string): void
}

export const MAX_APPS = 16

/**
The only sample rate tFx mixes at. An app at another rate would play at the
wrong pitch and speed, so the hub refuses it instead.
*/
export const HUB_SAMPLE_RATE = 44_100

/**
Why a hello is turned away for its sample rate, or undefined when it's fine.
*/
export const sampleRateProblem = (sampleRate: number): string | undefined =>
  sampleRate === HUB_SAMPLE_RATE
    ? undefined
    : `plays at ${sampleRate} Hz, and tFx mixes at ${HUB_SAMPLE_RATE} Hz only`

/**
A free name for a strip: the one asked for, or it with -2, -3 and so on.
*/
export const freeStripName = (
  wanted: string,
  taken: ReadonlySet<string>
): string => {
  if (!taken.has(wanted)) {
    return wanted
  }

  for (let number = 2; ; number++) {
    const name = `${wanted}-${number}`
    if (!taken.has(name)) {
      return name
    }
  }
}

/**
The longest path a local socket can have, in bytes: the kernel's limit
less the closing zero byte.
*/
export const maxSocketPath = (
  platform: NodeJS.Platform = process.platform
): number => (platform === 'linux' || platform === 'android' ? 107 : 103)

/**
Why tFx can't listen at `address` because the path is too long for a
socket, or undefined when it's fine. The path comes from `XDG_RUNTIME_DIR`
or the temporary folder, so the message says which to shorten.
*/
export const socketPathProblem = (
  address: string,
  platform: NodeJS.Platform = process.platform
): string | undefined => {
  if (platform === 'win32') {
    return undefined
  }

  const bytes = Buffer.byteLength(address)
  const most = maxSocketPath(platform)
  return bytes <= most
    ? undefined
    : `tFx can't open its socket at ${address}: the path is ${bytes} bytes long, and a socket's can be at most ${most}. Set XDG_RUNTIME_DIR (or TMPDIR) to a shorter folder and start tFx again`
}

/**
Whether another tFx is answering at the address. A socket left behind by
one that crashed doesn't answer.
*/
export const answers = async (address: string): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = net.createConnection(address)
    const done = (value: boolean) => {
      socket.destroy()
      resolve(value)
    }

    socket.once('connect', () => {
      done(true)
    })
    socket.once('error', () => {
      done(false)
    })
    setTimeout(() => {
      done(false)
    }, 500)
  })

export class AlreadyRunningError extends Error {
  constructor() {
    super('tFx is already running in another terminal')
  }
}

export class Hub {
  private server: net.Server | undefined
  private readonly connections = new Map<net.Socket, Connection>()

  constructor(
    readonly address: string,
    private readonly events: HubEvents
  ) {}

  get strips(): string[] {
    return Array.from(this.connections.values(), (each) => each.strip)
  }

  /**
  Start listening. Rejects with `AlreadyRunningError` when another tFx is
  there.
  */
  async listen(): Promise<void> {
    const tooLong = socketPathProblem(this.address)
    if (tooLong !== undefined) {
      throw new Error(tooLong)
    }

    if (process.platform !== 'win32' && fs.existsSync(this.address)) {
      const stats = fs.lstatSync(this.address)
      const uid = process.getuid?.()
      if (!stats.isSocket() || (uid !== undefined && stats.uid !== uid)) {
        throw new Error(
          `${this.address} is in the way and isn't tFx's: move it and start tFx again`
        )
      }

      if (await answers(this.address)) {
        throw new AlreadyRunningError()
      }

      fs.rmSync(this.address, { force: true })
    }

    const server = net.createServer((socket) => {
      this.accept(socket)
    })
    this.server = server
    await new Promise<void>((resolve, reject) => {
      server.once('error', (error: NodeJS.ErrnoException) => {
        reject(error.code === 'EADDRINUSE' ? new AlreadyRunningError() : error)
      })
      server.listen(this.address, () => {
        resolve()
      })
    })
    if (process.platform !== 'win32') {
      fs.chmodSync(this.address, 0o600)
    }
  }

  /**
  Tell every app where it stands.
  */
  broadcast(state: (strip: string) => { look: string; delay: number }): void {
    for (const connection of this.connections.values()) {
      connection.send(state(connection.strip))
    }
  }

  close(): void {
    for (const socket of this.connections.keys()) {
      socket.end(encodeMessage({ type: 'bye', reason: 'tFx quit' }))
      socket.destroy()
    }

    this.connections.clear()
    this.server?.close()
    if (process.platform !== 'win32') {
      fs.rmSync(this.address, { force: true })
    }
  }

  private accept(socket: net.Socket): void {
    socket.setNoDelay(true)
    let connection: Connection | undefined
    const refuse = (reason: string) => {
      this.events.onRefused?.(reason)
      socket.end(encodeMessage({ type: 'bye', reason }))
      socket.destroy()
    }

    const reader = new FrameReader({
      onMessage: (message) => {
        if (connection) {
          const level = parseLevel(message)
          if (level !== undefined) {
            this.events.onLevel?.(connection, level)
          }

          return
        }

        const hello = parseHello(message)
        if (typeof hello === 'string') {
          refuse(`An app ${hello}`)
          return
        }

        const rate = sampleRateProblem(hello.sampleRate)
        if (rate !== undefined) {
          refuse(`${hello.name ?? hello.app} ${rate}`)
          return
        }

        if (this.connections.size >= MAX_APPS) {
          refuse(`tFx takes ${MAX_APPS} apps at most`)
          return
        }

        const strip = freeStripName(
          hello.name ?? hello.app,
          new Set(this.strips)
        )
        const joined: Connection = {
          strip,
          hello,
          send({ look, delay }) {
            if (!socket.destroyed) {
              socket.write(encodeMessage({ type: 'state', strip, look, delay }))
            }
          },
          setLevel(level) {
            if (!socket.destroyed) {
              socket.write(encodeMessage({ type: 'level', ...level }))
            }
          },
        }
        connection = joined
        this.connections.set(socket, joined)
        this.events.onJoin(joined)
      },
      onAudio: (block) => {
        if (connection) {
          this.events.onAudio(connection, block)
        } else {
          refuse('An app sent sound before saying hello')
        }
      },
      onError(reason) {
        refuse(`${connection?.strip ?? 'An app'} ${reason}`)
      },
    })
    socket.on('data', (chunk: Uint8Array) => {
      reader.push(chunk)
    })
    socket.on('error', () => {
      // Closed below.
    })
    socket.on('close', () => {
      if (connection && this.connections.delete(socket)) {
        this.events.onLeave(connection)
      }
    })
  }
}
