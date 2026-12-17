// Run one spike app, on the main thread or in a worker thread while the
// main thread stalls like a busy Ink screen.
import { parseArgs } from 'node:util'
import {
  Worker,
  isMainThread,
  workerData,
  parentPort,
} from 'node:worker_threads'
import { startStalls } from './common.mjs'
import { runProducer } from './producer-core.mjs'

if (isMainThread) {
  const { values } = parseArgs({
    options: {
      socket: { type: 'string' },
      app: { type: 'string', default: '0' },
      lead: { type: 'string', default: '100' },
      load: { type: 'string', default: 'light' },
      stems: { type: 'string', default: '1' },
      seconds: { type: 'string', default: '20' },
      stall: { type: 'string', default: 'none' },
      worker: { type: 'boolean', default: false },
    },
  })
  const options = {
    socketPath: values.socket,
    app: Number(values.app),
    leadMs: Number(values.lead),
    load: values.load,
    stems: Number(values.stems),
    seconds: Number(values.seconds),
  }
  const stop = startStalls(values.stall)
  const done = values.worker
    ? new Promise((resolve, reject) => {
        const worker = new Worker(new URL(import.meta.url), {
          workerData: options,
        })
        worker.once('message', resolve)
        worker.once('error', reject)
      })
    : runProducer(options)
  await done
  stop()
  process.exit(0)
} else {
  parentPort.postMessage(await runProducer(workerData))
}
