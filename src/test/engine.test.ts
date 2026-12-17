import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { FxEngine, type FromEngine } from '../engine/engine.js'
import { initialState } from '../engine/state.js'
import { sharedClock } from '../link/protocol.js'
import { FxSink } from '../link/sink.js'

test('the engine takes an app’s sends and reports it on the rack', async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tfx-engine-'))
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
