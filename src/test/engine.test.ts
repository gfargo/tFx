import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import {
  FxEngine,
  type FromEngine,
  sameSnapshot,
  type Snapshot,
} from '../engine/engine.js'
import { initialState } from '../engine/state.js'
import { sharedClock } from '../link/protocol.js'
import { FxSink } from '../link/sink.js'

test('the engine takes an app’s sends and reports it on the rack', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tfx-engine-'))
  t.teardown(() => {
    fs.rmSync(folder, { recursive: true, force: true })
  })
  const address = path.join(folder, 'tfx.sock')
  const events: FromEngine[] = []
  const engine = new FxEngine(
    {
      state: initialState('Wash'),
      address,
      prefer: 'none',
      snapshotsPerSecond: 50,
    },
    (event) => {
      events.push(event)
    }
  )
  await engine.start()
  t.like(events[0], { type: 'ready', output: 'off' })
  const sink = new FxSink({ app: 'tdrums', sampleRate: 44_100, address })
  const noise = new Float32Array(512 * 2).map(() => Math.random() - 0.5)
  const deadline = Date.now() + 3000
  let seen = false
  while (!seen && Date.now() < deadline) {
    sink.send(sharedClock() + 0.05, noise)
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => {
      setTimeout(resolve, 12)
    })
    seen = events.some(
      (event) =>
        event.type === 'snapshot' &&
        event.snapshot.strips.some((strip) => strip.peak > 0)
    )
  }

  t.true(
    events.some((event) => event.type === 'join' && event.strip === 'tdrums')
  )
  t.true(seen)
  sink.close()
  engine.close()
})

test('a snapshot that would draw the same isn’t sent again', (t) => {
  const quiet: Snapshot = {
    strips: [
      {
        name: 'drums',
        app: 'tdrums',
        peak: 0.00001,
        delayMs: 0,
        late: 0,
        blocks: 3,
      },
    ],
    meters: { space: 0.0002, echo: 0, master: 0 },
  }
  const quieter: Snapshot = {
    strips: [{ ...quiet.strips[0]!, peak: 0, blocks: 4 }],
    meters: { space: 0.0001, echo: 0, master: 0 },
  }
  t.false(sameSnapshot(undefined, quiet))
  t.true(sameSnapshot(quiet, quieter))
  t.false(
    sameSnapshot(quiet, {
      ...quieter,
      meters: { ...quieter.meters, master: 0.5 },
    })
  )
  t.false(sameSnapshot(quiet, { ...quieter, strips: [] }))
})

test('the engine says sync is off when it can’t join the beat', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tfx-engine-'))
  t.teardown(() => {
    fs.rmSync(folder, { recursive: true, force: true })
  })
  const events: FromEngine[] = []
  const engine = new FxEngine(
    {
      state: initialState('Dub'),
      address: path.join(folder, 'tfx.sock'),
      prefer: 'none',
      sync: true,
      // Nothing can listen in a folder that isn't there.
      syncAddress: path.join(folder, 'missing', 'sync.sock'),
    },
    (event) => {
      events.push(event)
    }
  )
  await engine.start()
  engine.close()
  const sync = events.find((event) => event.type === 'sync')
  t.like(sync, { type: 'sync', link: 'off' })
  t.true(
    events.some((event) => event.type === 'problem' && event.id === 'sync')
  )
})
