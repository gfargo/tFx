import path from 'node:path'
import test from 'ava'
import { OutputLevel } from '@gfargo/tsoundkit/output-level'
import { delay, temporaryFolder } from '@gfargo/tsoundkit/testing'
import {
  FxEngine,
  type FromEngine,
  sameSnapshot,
  type Snapshot,
} from '../engine/engine.js'
import { initialState } from '../engine/state.js'
import { sharedClock } from '../link/protocol.js'
import { FxSink } from '../link/sink.js'
import { DemoBand } from '../demo.js'

test('the engine takes an app’s sends and reports it on the rack', async (t) => {
  const folder = temporaryFolder('tfx-engine-', t)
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
  const folder = temporaryFolder('tfx-engine-', t)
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

test('an app and tFx share its volume, and a mute here silences it', async (t) => {
  const folder = temporaryFolder('tfx-engine-', t)
  const address = path.join(folder, 'tfx.sock')
  const events: FromEngine[] = []
  const engine = new FxEngine(
    {
      state: initialState('Dry'),
      address,
      prefer: 'none',
      snapshotsPerSecond: 50,
    },
    (event) => {
      events.push(event)
    }
  )
  await engine.start()
  const level = new OutputLevel()
  level.volume = 0.6
  const sink = new FxSink({ app: 'tdrums', sampleRate: 44_100, address, level })
  const heard = () => events.filter((event) => event.type === 'level')
  const until = async (isDone: () => boolean) => {
    for (let waited = 0; !isDone() && waited < 3000; waited += 10) {
      // eslint-disable-next-line no-await-in-loop
      await delay(10)
    }
  }

  await until(() => heard().length > 0)
  t.deepEqual(heard(), [
    { type: 'level', strip: 'tdrums', level: { volume: 0.6, muted: false } },
  ])
  engine.receive({ type: 'level', strip: 'tdrums', level: { muted: true } })
  await until(() => level.muted)
  t.true(level.muted)
  engine.receive({ type: 'level', strip: 'tdrums', level: { volume: 0.3 } })
  await until(() => level.volume === 0.3)
  t.is(level.volume, 0.3)
  // What tFx did isn't said back; a fader's moves are, the last at a tick.
  t.is(heard().length, 1)
  level.volume = 0.4
  level.volume = 0.5
  await until(() => heard().length > 1)
  t.deepEqual(heard()[1], {
    type: 'level',
    strip: 'tdrums',
    level: { volume: 0.5 },
  })
  // A mute from here leaves a volume that was on its way.
  level.volume = 0.2
  await delay(5)
  engine.receive({ type: 'level', strip: 'tdrums', level: { muted: true } })
  await until(() => heard().length > 2)
  t.is(heard().at(-1)?.level.volume, 0.2)
  // Without tFx it plays again.
  engine.close()
  await until(() => !level.muted)
  t.false(level.muted)
  sink.close()
})

test('a fader that moves as an app joins leaves what it said of its mute', async (t) => {
  const folder = temporaryFolder('tfx-engine-', t)
  const address = path.join(folder, 'tfx.sock')
  const events: FromEngine[] = []
  const engine = new FxEngine(
    {
      state: initialState('Dry'),
      address,
      prefer: 'none',
      snapshotsPerSecond: 5,
    },
    (event) => {
      events.push(event)
    }
  )
  await engine.start()
  const level = new OutputLevel()
  const sink = new FxSink({ app: 'tdrums', sampleRate: 44_100, address, level })
  const heard = () => events.filter((event) => event.type === 'level')
  for (let step = 0; step < 100 && heard().length === 0; step++) {
    level.volume = 0.5 + step / 1000
    // eslint-disable-next-line no-await-in-loop
    await delay(10)
  }

  t.false(heard()[0]?.level.muted)
  t.true(heard()[0]!.level.volume! < 1)
  sink.close()
  engine.close()
})

test('the demo band’s parts go down and mute like apps', (t) => {
  const peak = (band: DemoBand) => {
    let highest = 0
    for (let block = 0; block < 100; block++) {
      for (const sample of band.render(512)) {
        highest = Math.max(highest, Math.abs(sample))
      }
    }

    return highest
  }

  const band = new DemoBand({ sinks: false })
  t.true(peak(band) > 0.1)
  for (const level of Object.values(band.levels)) {
    level.setFromFx({ muted: true })
  }

  band.render(4096)
  t.true(peak(band) < 0.001)
})
