import process from 'node:process'
import { parentPort, workerData } from 'node:worker_threads'
import { FxEngine, type EngineOptions, type ToEngine } from './engine.js'

// The sound side of tFx, on its own thread. See engine.ts.
const port = parentPort
if (port) {
  const engine = new FxEngine(workerData as EngineOptions, (message) => {
    port.postMessage(message)
  })
  port.on('message', (message: ToEngine) => {
    engine.receive(message)
    if (message.type === 'close') {
      // Give the player a moment to fade out and drain before the thread
      // ends. process.exit in a worker ends only the worker.
      setTimeout(() => {
        port.close()
        process.exit(0)
      }, 150)
    }
  })
  await engine.start()
}
