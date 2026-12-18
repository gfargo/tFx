import test from 'ava'
import { decodeWav, encodeWav } from '@gfargo/tsoundkit/wav'
import { DemoBand, stepLength } from '../demo.js'
import { initialState } from '../engine/state.js'
import { renderFile, renderThrough } from '../render.js'

const click = (rate: number, seconds = 0.5) => {
  const data = new Float32Array(Math.round(rate * seconds))
  data[0] = 0.5
  data[1] = -0.5
  return data
}

test('a file through the Dry look comes back as it went in', (t) => {
  const input = click(44_100)
  const out = renderThrough(input, 44_100, {
    state: initialState('Dry'),
    sendA: 0,
    sendB: 0,
    maxTail: 0.1,
  })
  t.true(Math.abs(out[0]! - 0.5) < 0.01)
  t.true(Math.abs(out[1]! - 0.5) < 0.01)
  t.true(Math.abs(out[2]! + 0.5) < 0.01)
})

test('a look adds a tail after the file ends', (t) => {
  const input = click(44_100)
  const out = renderThrough(input, 44_100, {
    state: initialState('Wash'),
    sendA: 0.5,
    sendB: 0.3,
  })
  t.true(out.length / 2 > input.length * 2)
  const tail = out.subarray(input.length * 2)
  t.true(tail.some((sample) => Math.abs(sample) > 1e-4))
  t.true(out.every((sample) => Math.abs(sample) <= 1))
})

test('render reads and writes WAV at any rate', (t) => {
  const wav = encodeWav(click(22_050), 22_050, 1)
  const out = decodeWav(
    renderFile(wav, { state: initialState('Room'), sendA: 0.3, sendB: 0 })
  )
  t.is(out.sampleRate, 44_100)
  t.is(out.channels, 2)
})

test('the demo band plays', (t) => {
  const band = new DemoBand({ sinks: false })
  let loud = 0
  for (let index = 0; index < 40; index++) {
    loud += band.render(1024).reduce((sum, x) => sum + Math.abs(x), 0)
  }

  t.true(loud > 0)
  band.close()
})

test('the demo band follows a tempo that changes', (t) => {
  const band = new DemoBand({ sinks: false, tempo: 120 })
  t.is(band.stepLength, stepLength(120))
  band.tempo = 60
  t.is(band.stepLength, stepLength(60))
  t.is(band.stepLength, band.stepLength)
  t.true(band.stepLength > stepLength(120))
  band.tempo = NaN
  t.is(band.tempo, 60)
  band.close()
})
