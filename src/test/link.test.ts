import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'ava'
import {
  AlreadyRunningError,
  type Connection,
  freeStripName,
  Hub,
  HUB_SAMPLE_RATE,
  sampleRateProblem,
  socketPathProblem,
} from '../engine/hub.js'
import type { AudioBlock } from '../link/protocol.js'
import { FxSink } from '../link/sink.js'

const folders: string[] = []
test.after.always(() => {
  for (const folder of folders) {
    fs.rmSync(folder, { recursive: true, force: true })
  }
})

const address = () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tfx-link-'))
  folders.push(folder)
  return path.join(folder, 'tfx.sock')
}

const ignore = () => undefined
const quiet = { onJoin: ignore, onAudio: ignore, onLeave: ignore }

const until = async (check: () => boolean, ms = 3000) => {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > ms) {
      throw new Error('timed out')
    }

    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => {
      setTimeout(resolve, 10)
    })
  }
}

test('a free strip name gets a number when the name is taken', (t) => {
  t.is(freeStripName('drums', new Set()), 'drums')
  t.is(freeStripName('drums', new Set(['drums', 'drums-2'])), 'drums-3')
})

test('an app joins, sends audio, hears the look and leaves', async (t) => {
  const socket = address()
  const joined: Connection[] = []
  const blocks: AudioBlock[] = []
  const left: string[] = []
  const hub = new Hub(socket, {
    onJoin(connection) {
      joined.push(connection)
      connection.send({ look: 'Dub', delay: 0.012 })
    },
    onAudio(_connection, block) {
      blocks.push(block)
    },
    onLeave(connection) {
      left.push(connection.strip)
    },
  })
  await hub.listen()
  const states: string[] = []
  const sink = new FxSink({
    app: 'tbass',
    sampleRate: 44_100,
    address: socket,
    onState(state) {
      if (state) {
        states.push(state.look)
      }
    },
  })
  await until(() => sink.linked && joined.length === 1)
  t.is(joined[0]!.strip, 'tbass')
  sink.send(1.5, new Float32Array([0.1, 0.2]))
  await until(() => blocks.length === 1 && states.length === 1)
  t.is(blocks[0]!.time, 1.5)
  t.deepEqual(states, ['Dub'])
  sink.close()
  await until(() => left.length === 1)
  hub.close()
  t.false(fs.existsSync(socket))
})

test('two apps with one name get their own strips', async (t) => {
  const socket = address()
  const joined: string[] = []
  const hub = new Hub(socket, {
    onJoin(connection) {
      joined.push(connection.strip)
    },
    onAudio: ignore,
    onLeave: ignore,
  })
  await hub.listen()
  const sinks = [1, 2].map(
    () => new FxSink({ app: 'tpiano', sampleRate: 44_100, address: socket })
  )
  await until(() => joined.length === 2)
  t.deepEqual(joined.toSorted(), ['tpiano', 'tpiano-2'])
  for (const sink of sinks) {
    sink.close()
  }

  hub.close()
})

test('a second hub at the same address is refused', async (t) => {
  const socket = address()
  const events = quiet
  const first = new Hub(socket, events)
  await first.listen()
  await t.throwsAsync(new Hub(socket, events).listen(), {
    instanceOf: AlreadyRunningError,
  })
  first.close()
})

test('a socket left by a crashed hub is cleared', async (t) => {
  const socket = address()
  // A process that listens and is killed at once leaves its socket behind.
  const crashed = spawn(process.execPath, [
    '-e',
    `require('node:net').createServer().listen(${JSON.stringify(socket)}, () => process.kill(process.pid, 'SIGKILL'))`,
  ])
  await new Promise((resolve) => {
    crashed.once('exit', resolve)
  })
  t.true(fs.existsSync(socket))
  const hub = new Hub(socket, quiet)
  await t.notThrowsAsync(hub.listen())
  hub.close()
})

test('a file in the way that isn’t a socket is left alone', async (t) => {
  const socket = address()
  fs.writeFileSync(socket, 'keep me')
  const hub = new Hub(socket, quiet)
  await t.throwsAsync(hub.listen(), { message: /in the way/v })
  t.is(fs.readFileSync(socket, 'utf8'), 'keep me')
})

test('a sink with no hub drops blocks instead of queueing them', (t) => {
  const sink = new FxSink({
    app: 'tdrums',
    sampleRate: 44_100,
    address: address(),
  })
  t.false(sink.send(0, new Float32Array(2)))
  t.is(sink.dropped, 1)
  sink.close()
})

test('only 44.1 kHz is accepted', (t) => {
  t.is(HUB_SAMPLE_RATE, 44_100)
  t.is(sampleRateProblem(44_100), undefined)
  t.regex(sampleRateProblem(48_000)!, /48000 Hz.*44100 Hz/v)
})

test('an app at another sample rate is refused with a message', async (t) => {
  const socket = address()
  const joined: string[] = []
  const refused: string[] = []
  const hub = new Hub(socket, {
    onJoin(connection) {
      joined.push(connection.strip)
    },
    onAudio: ignore,
    onLeave: ignore,
    onRefused(reason) {
      refused.push(reason)
    },
  })
  await hub.listen()
  const odd = new FxSink({ app: 'tbass', sampleRate: 48_000, address: socket })
  await until(() => refused.length > 0)
  t.regex(refused[0]!, /tbass plays at 48000 Hz, and tFx mixes at 44100 Hz/v)
  t.deepEqual(joined, [])
  odd.close()
  const fine = new FxSink({
    app: 'tdrums',
    sampleRate: 44_100,
    address: socket,
  })
  await until(() => joined.length === 1)
  t.deepEqual(joined, ['tdrums'])
  fine.close()
  hub.close()
})

test('a socket path too long to open is named, with what to shorten', (t) => {
  const long = `/${'x'.repeat(120)}/tfx.sock`
  t.regex(socketPathProblem(long, 'darwin')!, /at most 103.*XDG_RUNTIME_DIR/v)
  t.is(socketPathProblem('/run/user/501/tfx.sock', 'darwin'), undefined)
  t.is(socketPathProblem(long, 'win32'), undefined)
})

test('a hub won’t start at a path too long for a socket', async (t) => {
  const hub = new Hub(`/tmp/${'y'.repeat(200)}.sock`, quiet)
  await t.throwsAsync(hub.listen(), { message: /too long|at most/v })
})
