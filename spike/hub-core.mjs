// The throwaway hub: takes stamped blocks from any number of apps over a
// local socket, places each on its own output timeline and mixes on the
// family's 5 ms pump, `hubLeadMs` ahead of the clock, like AudioStream.
import fs from 'node:fs'
import net from 'node:net'
import { Limiter } from '@gfargo/tsoundkit/dsp'
import { BlockReader, now, PUMP_MS, SAMPLE_RATE } from './common.mjs'

const RING_FRAMES = SAMPLE_RATE * 4
const WARMUP_MS = 1500

// The Freeverb layout tBand uses, so the hub does the work a Space bus would.
class Comb {
  constructor(size) {
    this.buffer = new Float32Array(size)
    this.index = 0
    this.store = 0
  }

  process(input) {
    const output = this.buffer[this.index]
    this.store = output * 0.65 + this.store * 0.35
    this.buffer[this.index] = input + this.store * 0.82
    this.index = (this.index + 1) % this.buffer.length
    return output
  }
}

class Allpass {
  constructor(size) {
    this.buffer = new Float32Array(size)
    this.index = 0
  }

  process(input) {
    const buffered = this.buffer[this.index]
    this.buffer[this.index] = input + buffered * 0.5
    this.index = (this.index + 1) % this.buffer.length
    return buffered - input
  }
}

class Reverb {
  constructor() {
    const make = (offset) => ({
      combs: [1116, 1188, 1277, 1356, 1422, 1491].map(
        (n) => new Comb(n + offset)
      ),
      allpasses: [556, 441, 341].map((n) => new Allpass(n + offset)),
    })
    this.sides = [make(0), make(23)]
  }

  process(input, out) {
    for (let side = 0; side < 2; side++) {
      let sum = 0
      for (const comb of this.sides[side].combs) sum += comb.process(input)
      for (const allpass of this.sides[side].allpasses) {
        sum = allpass.process(sum)
      }

      out[side] = sum
    }
  }
}

export const runHub = ({ socketPath, hubLeadMs, load, seconds, outPath }) =>
  new Promise((resolve) => {
    const startMs = now()
    const apps = new Map()
    const blocks = []
    const pumpGaps = []
    let cursor = 0
    let late = 0
    let lateFrames = 0
    let checks = 0
    let lastPump
    const heavy = load === 'heavy'
    // Two reverbs and a limiter: one Space bus and the master.
    const reverbs = heavy ? [new Reverb(), new Reverb()] : []
    const limiter = new Limiter({ sampleRate: SAMPLE_RATE, channels: 2 })
    const wet = [0, 0]

    const appFor = (id, stems) => {
      let app = apps.get(id)
      if (!app) {
        app = {
          stems,
          rings: Array.from(
            { length: stems },
            () => new Float32Array(RING_FRAMES * 2)
          ),
          coveredUntil: -1,
          firstFrame: undefined,
        }
        apps.set(id, app)
      }

      return app
    }

    const server = net.createServer((socket) => {
      let app
      const reader = new BlockReader((block) => {
        const stems = block.audio.length / (block.frames * 2)
        app = appFor(block.app, stems)
        // Its place on the hub's timeline.
        const at = Math.round(((block.stampMs - startMs) / 1000) * SAMPLE_RATE)
        app.firstFrame ??= at
        for (let stem = 0; stem < stems; stem++) {
          const ring = app.rings[stem]
          const base = stem * block.frames * 2
          for (let i = 0; i < block.frames; i++) {
            const slot = ((at + i) % RING_FRAMES) * 2
            ring[slot] = block.audio[base + i * 2]
            ring[slot + 1] = block.audio[base + i * 2 + 1]
          }
        }

        app.coveredUntil = Math.max(app.coveredUntil, at + block.frames)
        if (block.arrivedMs - startMs > WARMUP_MS) {
          blocks.push({
            app: block.app,
            seq: block.seq,
            frames: block.frames,
            stampMs: block.stampMs,
            sentMs: block.sentMs,
            arrivedMs: block.arrivedMs,
          })
        }
      })
      socket.on('data', (chunk) => reader.push(chunk))
      // An app that has gone is no longer late.
      socket.on('end', () => {
        if (app) {
          app.gone = true
        }
      })
      socket.on('error', () => {})
    })

    const mixLeft = new Float32Array(SAMPLE_RATE)
    const out = new Float32Array(SAMPLE_RATE * 2)
    const pump = () => {
      const time = now()
      if (lastPump !== undefined && time - startMs > WARMUP_MS) {
        pumpGaps.push(time - lastPump)
      }

      lastPump = time
      const target = Math.floor(
        ((time - startMs + hubLeadMs) / 1000) * SAMPLE_RATE
      )
      const frames = Math.min(target - cursor, SAMPLE_RATE / 2)
      if (frames <= 0) {
        return
      }

      out.fill(0, 0, frames * 2)
      mixLeft.fill(0, 0, frames)
      for (const app of apps.values()) {
        if (
          app.gone ||
          app.firstFrame === undefined ||
          app.firstFrame >= target
        ) {
          continue
        }

        if (time - startMs > WARMUP_MS) {
          checks++
          if (app.coveredUntil < target) {
            late++
            lateFrames += target - Math.max(app.coveredUntil, cursor)
            if (process.env.SPIKE_DEBUG) {
              console.error(
                'late',
                ((target - app.coveredUntil) / SAMPLE_RATE) * 1000,
                'cursor short',
                ((cursor - app.coveredUntil) / SAMPLE_RATE) * 1000
              )
            }
          }
        }

        for (const ring of app.rings) {
          for (let i = 0; i < frames; i++) {
            const slot = ((cursor + i) % RING_FRAMES) * 2
            out[i * 2] += ring[slot]
            out[i * 2 + 1] += ring[slot + 1]
            mixLeft[i] += ring[slot] * 0.3
          }
        }
      }

      for (const reverb of reverbs) {
        for (let i = 0; i < frames; i++) {
          reverb.process(mixLeft[i], wet)
          out[i * 2] += wet[0] * 0.2
          out[i * 2 + 1] += wet[1] * 0.2
        }
      }

      limiter.process(out.subarray(0, frames * 2))
      cursor += frames
    }

    fs.rmSync(socketPath, { force: true })
    server.listen(socketPath, () => {
      const timer = setInterval(pump, PUMP_MS)
      setTimeout(() => {
        clearInterval(timer)
        server.close()
        const result = { blocks, pumpGaps, late, lateFrames, checks }
        if (outPath) {
          fs.writeFileSync(outPath, JSON.stringify(result))
        }

        resolve(result)
      }, seconds * 1000)
    })
  })
