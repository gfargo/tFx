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
  // Then it dies away within a few milliseconds.
  t.true(Math.abs(out[1064 * CHANNELS]!) < 0.5)
  t.is(out[1500 * CHANNELS], 0)
})

/**
Send a 220 Hz tone in blocks of 220 frames, each `ahead` frames early and
its time off by `wobble(index)` frames, and return the left channel as it
is played, with the largest step from one sample to the next.
*/
const playTone = (
  wobble: (index: number) => number,
  { blocks = 400, ahead = 1000, skip = -1 } = {}
) => {
  const input = new AppInput()
  const out: number[] = []
  for (let index = 0; index < blocks; index++) {
    const from = index * 220
    const tone = new Float32Array(220 * CHANNELS).map(
      (_, at) =>
        0.5 *
        Math.sin(
          (2 * Math.PI * 220 * (from + Math.floor(at / CHANNELS))) / SAMPLE_RATE
        )
    )
    if (index !== skip) {
      input.place(tone, from + ahead + wobble(index), from)
    }

    const played = new Float32Array(220 * CHANNELS)
    input.take(played, from, 220)
    for (let frame = 0; frame < 220; frame++) {
      out.push(played[frame * CHANNELS]!)
    }
  }

  let step = 0
  for (let at = 1; at < out.length; at++) {
    step = Math.max(step, Math.abs(out[at]! - out[at - 1]!))
  }

  return { input, out, step }
}

/**
The steepest step of the tone itself, with a little room.
*/
const TONE_STEP = ((0.5 * 2 * Math.PI * 220) / SAMPLE_RATE) * 1.01

test('blocks whose times wobble play as one unbroken sound', (t) => {
  const { step } = playTone((index) => ((index * 7) % 5) - 2)
  t.true(step <= TONE_STEP, `stepped by ${step}`)
})

test('one stray time does not move the sound', (t) => {
  const { step } = playTone((index) => (index === 200 ? 1500 : 0))
  t.true(step <= TONE_STEP, `stepped by ${step}`)
})

test('an app whose clock really moves is followed, without a click', (t) => {
  for (const moved of [1500, -900]) {
    const { out, step } = playTone((index) => (index < 100 ? 0 : moved), {
      ahead: 2000,
    })
    t.true(step < 0.03, `stepped by ${step}`)
    // By the end each frame plays where its time says.
    const at = 60_000
    const expected =
      0.5 * Math.sin((2 * Math.PI * 220 * (at - 2000 - moved)) / SAMPLE_RATE)
    t.true(Math.abs(out[at]! - expected) < 1e-3)
  }
})

test('running dry and starting again fades rather than clicks', (t) => {
  // Blocks that arrive just in time, then one that never does.
  const { step } = playTone(() => 0, { ahead: 0, skip: 201 })
  t.true(step < 0.03, `stepped by ${step}`)
})

test('the wait shrinks once blocks come early for long enough', (t) => {
  const input = new AppInput()
  input.place(block(220), 0, 4000)
  const waited = input.delayFrames
  t.true(waited >= 4000)
  for (let index = 1; index < 9000; index++) {
    input.place(block(220), index * 220 + 4000, index * 220)
  }

  t.true(input.delayFrames < waited)
})

/**
Start an app with one block far too late, then send blocks of `value` on time
for `seconds`, and return how long the wait is at the end.
*/
const waitAfter = (seconds: number, value: number) => {
  const input = new AppInput()
  input.place(block(220, value), 0, 11_000)
  const most = input.delaySeconds
  let next = 11_000
  for (; next < 11_000 + seconds * SAMPLE_RATE; next += 220) {
    input.place(block(220, value), next, next)
    input.take(new Float32Array(220 * CHANNELS), next, 220)
  }

  return { most, wait: input.delaySeconds }
}

test('a silent app that started late soon gets a short wait', (t) => {
  const { most, wait } = waitAfter(7, 0)
  t.is(most, MAX_DELAY_SECONDS)
  t.true(wait <= 0.03, `${wait} s`)
})

test('while an app plays, a long wait comes down once, and later', (t) => {
  t.is(waitAfter(7, 0.5).wait, MAX_DELAY_SECONDS)
  const { wait } = waitAfter(45, 0.5)
  t.true(wait <= 0.04, `${wait} s`)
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
