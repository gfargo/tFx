import { Worker } from 'node:worker_threads'
import type { EngineOptions, FromEngine, ToEngine } from './engine.js'

/**
The screen's handle on the sound side, which runs on a worker thread.
*/
export type EngineHandle = {
  send(message: ToEngine): void
  close(): Promise<void>
}

export const startEngine = (
  options: EngineOptions,
  onMessage: (message: FromEngine) => void
): EngineHandle => {
  const worker = new Worker(new URL('worker.js', import.meta.url), {
    workerData: options,
  })
  worker.on('message', onMessage)
  worker.on('error', (error) => {
    onMessage({ type: 'failed', reason: `The sound stopped: ${error.message}` })
  })
  return {
    send(message) {
      worker.postMessage(message)
    },
    async close() {
      const exited = new Promise<void>((resolve) => {
        worker.once('exit', () => {
          resolve()
        })
      })
      worker.postMessage({ type: 'close' } satisfies ToEngine)
      const timeout = setTimeout(() => {
        void worker.terminate()
      }, 1000)
      await exited
      clearTimeout(timeout)
    },
  }
}
