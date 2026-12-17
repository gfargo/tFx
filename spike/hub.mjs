// Run the spike hub, on the main thread or mixing in a worker thread.
import { parseArgs } from 'node:util'
import {
  Worker,
  isMainThread,
  workerData,
  parentPort,
} from 'node:worker_threads'
import { startStalls } from './common.mjs'
import { runHub } from './hub-core.mjs'

if (isMainThread) {
  const { values } = parseArgs({
    options: {
      socket: { type: 'string' },
      'hub-lead': { type: 'string', default: '40' },
      load: { type: 'string', default: 'light' },
      seconds: { type: 'string', default: '22' },
      stall: { type: 'string', default: 'none' },
      worker: { type: 'boolean', default: false },
      out: { type: 'string' },
    },
  })
  const options = {
    socketPath: values.socket,
    hubLeadMs: Number(values['hub-lead']),
    load: values.load,
    seconds: Number(values.seconds),
    outPath: values.out,
  }
  const stop = startStalls(values.stall)
  if (values.worker) {
    await new Promise((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url), {
        workerData: options,
      })
      worker.once('message', resolve)
      worker.once('error', reject)
    })
  } else {
    await runHub(options)
  }

  stop()
  process.exit(0)
} else {
  await runHub(workerData)
  parentPort.postMessage('done')
}
