import test from 'ava'
import { findLook, fromLook, withStrip } from '../engine/state.js'
import {
  AppInput,
  CHANNELS,
  HubMixer,
  MAX_DELAY_SECONDS,
  SAMPLE_RATE,
} from '../engine/mixer.js'

const block = (frames: number, value = 0.5) =>
  new Float32Array(frames * CHANNELS).fill(value)

const energy = (audio: Float32Array) =>
  audio.reduce((sum, sample) => sum + sample * sample, 0)

const look = (name: string) => fromLook(findLook(name)!)

/**
Play `blocks` blocks of noise from app "a" through a mixer set to `state`,
and return everything the mixer rendered.
*/
const playThrough = (state = look('Wash'), blocks = 20) => {
  const mixer = new HubMixer(state)
  mixer.input('a')
  const out: Float32Array[] = []
  for (let index = 0; index < blocks; index++) {
    const noise = new Float32Array(256 * CHANNELS).map(
      () => Math.random() - 0.5
    )
    mixer.receive(
      'a',
      { stream: 0, time: (index * 256 + 512) / SAMPLE_RATE, audio: noise },
      (time) => Math.round(time * SAMPLE_RATE)
    )
    out.push(mixer.render(256))
  }

  return { mixer, energy: out.reduce((sum, each) => sum + energy(each), 0) }
}

test('a block is laid out where the app says it is heard', (t) => {
  const input = new AppInput()
  input.place(block(64), 1000, 0)
  const out = new Float32Array(2000 * CHANNELS)
  input.take(out, 0, 2000)
  t.is(out[999 * CHANNELS], 0)
  t.is(out[1000 * CHANNELS], 0.5)
  t.is(out[1063 * CHANNELS], 0.5)
  t.is(out[1064 * CHANNELS], 0)
})

test('a late block makes the wait grow, up to its limit', (t) => {
  const input = new AppInput()
  input.place(block(64), 100, 400)
  t.true(input.delayFrames >= 300)
  input.place(block(64), 0, SAMPLE_RATE * 0.9)
  t.true(input.delaySeconds <= MAX_DELAY_SECONDS)
})

test('blocks while the wait settles are not counted as late', (t) => {
  const input = new AppInput()
  input.place(block(64), 100, 400)
  t.is(input.late, 0)
  for (let index = 0; index < 60; index++) {
    input.place(block(64), index * 64, index * 64 + SAMPLE_RATE * 0.3)
  }

  t.true(input.late > 0)
})

test('a block far from now is dropped', (t) => {
  const input = new AppInput()
  input.place(block(64), SAMPLE_RATE * 5, 0)
  t.is(input.dropped, 1)
  t.is(input.blocks, 0)
})

test('the Dry look sends nothing back', (t) => {
  t.is(playThrough(look('Dry')).energy, 0)
})

test('sends reach the buses and come back', (t) => {
  t.true(playThrough(look('Wash')).energy > 0)
})

test('a muted app sends nothing', (t) => {
  const muted = withStrip(look('Wash'), 'a', { muted: true })
  t.is(playThrough(muted).energy, 0)
})

test('bypassed buses send nothing back', (t) => {
  const state = look('Wash')
  const bypassed = {
    ...state,
    bypass: { space: true, echo: true, master: false },
  }
  t.is(playThrough(bypassed).energy, 0)
})

test('reset silences the tails', (t) => {
  const { mixer } = playThrough(look('Wash'))
  // The app leaves, so nothing new comes in; what's left is the tails.
  mixer.remove('a')
  t.true(energy(mixer.render(256)) > 0)
  mixer.reset()
  t.is(energy(mixer.render(4096)), 0)
})

test('a send or return turned while sound plays eases there', (t) => {
  const quiet = withStrip(look('Dry'), 'a', { sendA: 0, sendB: 0 })
  const mixer = new HubMixer({
    ...quiet,
    returns: { space: 0, echo: 0 },
  })
  const play = (index: number) => {
    mixer.receive(
      'a',
      { stream: 0, time: (index * 256) / SAMPLE_RATE, audio: block(256) },
      (time) => Math.round(time * SAMPLE_RATE)
    )
    return [...mixer.render(256)]
  }

  play(0)
  // Fully up in one move: each sample still follows the one before.
  const up = withStrip(quiet, 'a', { sendA: 1, sendB: 0 })
  mixer.setState({ ...up, returns: { space: 1, echo: 0 } })
  const audio = [play(1), play(2)].flat()
  let jump = 0
  for (let at = CHANNELS; at < audio.length; at++) {
    jump = Math.max(jump, Math.abs(audio[at]! - audio[at - CHANNELS]!))
  }

  t.true(Math.abs(audio[0]!) < 0.01)
  t.true(jump < 0.2, `jumped by ${jump}`)
})
