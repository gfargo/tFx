// One app in Through mode: renders its stems on the family's 5 ms pump,
// stamps each block with the time it should be heard and sends it to the
// hub over a local socket.
import net from 'node:net'
import { PolySynth } from '@gfargo/tsoundkit/synth'
import { encodeBlock, now, PUMP_MS, SAMPLE_RATE, stampSent } from './common.mjs'

const CHORDS = [
  [48, 55, 60, 64, 67],
  [45, 52, 57, 60, 64],
  [41, 48, 53, 57, 60],
  [43, 50, 55, 59, 62],
]

/**
Something to render. `light` is a sine per stem; `heavy` is a full
eight-voice PolySynth per stem changing chords every quarter second, about
what tSynth or tBand costs while playing.
*/
const makeSource = (load, stems, app) => {
  if (load === 'light') {
    const phases = Array.from({ length: stems }, () => 0)
    return (left, right, frames) => {
      for (let stem = 0; stem < stems; stem++) {
        const step = (220 * (stem + 1) * (app + 1)) / SAMPLE_RATE
        for (let i = 0; i < frames; i++) {
          const value = 0.1 * Math.sin(2 * Math.PI * phases[stem])
          phases[stem] = (phases[stem] + step) % 1
          left[stem][i] = value
          right[stem][i] = value
        }
      }
    }
  }

  const synths = Array.from(
    { length: stems },
    (_, stem) => new PolySynth(SAMPLE_RATE, undefined, { seed: app * 7 + stem })
  )
  let chord = -1
  let framesSince = Number.POSITIVE_INFINITY
  return (left, right, frames) => {
    framesSince += frames
    if (framesSince > SAMPLE_RATE / 4) {
      framesSince = 0
      for (const synth of synths) {
        for (const note of CHORDS[chord] ?? []) synth.noteOff(note)
      }

      chord = (chord + 1) % CHORDS.length
      for (const [index, synth] of synths.entries()) {
        for (const note of CHORDS[chord]) synth.noteOn(note + 12 * (index % 2))
      }
    }

    for (let stem = 0; stem < stems; stem++) {
      left[stem].fill(0, 0, frames)
      right[stem].fill(0, 0, frames)
      synths[stem].render(left[stem], right[stem], 0, frames)
    }
  }
}

export const runProducer = ({
  socketPath,
  app,
  leadMs,
  load,
  stems,
  seconds,
}) =>
  new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath)
    socket.on('error', reject)
    const maxFrames = Math.round(SAMPLE_RATE * 0.25)
    const left = Array.from(
      { length: stems },
      () => new Float32Array(maxFrames)
    )
    const right = Array.from(
      { length: stems },
      () => new Float32Array(maxFrames)
    )
    const source = makeSource(load, stems, app)
    let startMs
    let frame = 0
    let seq = 0
    const renderMs = []
    const pump = () => {
      const wanted = Math.floor(
        ((now() - startMs + leadMs) / 1000) * SAMPLE_RATE
      )
      let frames = wanted - frame
      if (frames <= 0) {
        return
      }

      frames = Math.min(frames, maxFrames)
      const began = now()
      source(left, right, frames)
      // Stem-major: each stem's interleaved stereo in turn.
      const audio = new Float32Array(frames * 2 * stems)
      for (let stem = 0; stem < stems; stem++) {
        const base = stem * frames * 2
        for (let i = 0; i < frames; i++) {
          audio[base + i * 2] = left[stem][i]
          audio[base + i * 2 + 1] = right[stem][i]
        }
      }

      renderMs.push(now() - began)
      const stampMs = startMs + (frame / SAMPLE_RATE) * 1000
      // The block's frame count covers every stem; the hub divides.
      const block = encodeBlock(app, seq++, stampMs, audio)
      block.writeUInt32LE(frames, 12)
      block.writeUInt32LE(stems, 36)
      socket.write(stampSent(block))
      frame += frames
    }

    socket.on('connect', () => {
      startMs = now()
      const timer = setInterval(pump, PUMP_MS)
      pump()
      setTimeout(() => {
        clearInterval(timer)
        socket.end()
        resolve({ app, blocks: seq, renderMs })
      }, seconds * 1000)
    })
  })
