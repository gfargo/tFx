import test from 'ava'
import { EFFECT_PARAMS, LOOKS } from '@gfargo/tsoundkit/fx'
import { delay, eventually } from '@gfargo/tsoundkit/testing'
import {
  BUSES,
  busKnobs,
  type FxState,
  initialState,
  lookAt,
} from '../engine/state.js'
import {
  assign,
  type Control,
  type ControlMove,
  ControlMoves,
  findKnob,
  type MidiKnobs,
  moveKnob,
  readMidiKnobs,
  settingId,
  settingName,
  unassign,
  valueAt,
} from '../ui/midi-knobs.js'
import { type Knob, knobReading, turn } from '../ui/rack.js'

const control = (controller: number, device = 'Pads'): Control => ({
  device,
  channel: 1,
  controller,
})

const knobOf = (state: FxState, id: string) => {
  const knob = findKnob(state, id, ['drums'])
  if (knob === undefined) {
    throw new Error(`no ${id}`)
  }

  return knob
}

/**
Turn a control through `values`, as its messages come.
*/
const turnThrough = (state: FxState, id: string, values: number[]) =>
  moveKnob(state, knobOf(state, id), values)

test('every knob of every look has an id of its own, with a name', (t) => {
  for (const index of LOOKS.keys()) {
    const state = lookAt(initialState(), index)
    const knobs = BUSES.flatMap((bus) => busKnobs(state, bus))
    const ids = knobs.map((knob) => settingId(state, knob))
    t.is(new Set(ids).size, ids.length)
    for (const [at, id] of ids.entries()) {
      t.truthy(settingName(id), id)
      t.deepEqual(findKnob(state, id, []), knobs[at])
    }
  }
})

test('two of one effect on a bus are told apart', (t) => {
  const start = initialState()
  const state: FxState = {
    ...start,
    master: {
      ...start.master,
      slots: [{ effect: 'drive' }, { effect: 'drive' }],
    },
  }
  const knob = findKnob(state, 'master.drive#2.amount', [])
  t.like(knob, { kind: 'param', slot: 1 })
  t.is(settingId(state, knob!), 'master.drive#2.amount')
  t.is(settingName('master.drive#2.amount'), 'Master drive 2 amount')
})

test('a setting that is not there now has no knob, but keeps its name', (t) => {
  const dry = initialState('Dry')
  t.is(findKnob(dry, 'master.eq.low', []), undefined)
  t.is(settingName('master.eq.low'), 'Master eq low')
  t.is(findKnob(dry, 'send.bass.echo', ['drums']), undefined)
  t.is(settingName('send.bass.echo'), 'bass to Echo')
  t.is(settingName('master.return'), undefined)
  t.is(settingName('space.reverb.nope'), undefined)
})

/**
Every value a control's travel gives a knob, 0 to 127.
*/
const travel = (knob: Knob) =>
  Array.from({ length: 128 }, (_, at) => valueAt(knob, at))

const everyKnob = LOOKS.flatMap((_, index) => {
  const state = lookAt(initialState(), index)
  return BUSES.flatMap((bus) => busKnobs(state, bus))
})

test('a control’s travel covers each number’s own range, always upward', (t) => {
  const params = everyKnob.filter((knob) => knob.kind === 'param')
  for (const knob of params) {
    const { param } = knob
    if (param.kind !== 'number') {
      continue
    }

    const values = travel(knob).map(Number)
    const rises = values.every(
      (value, at) => at === 0 || value >= values[at - 1]!
    )
    t.deepEqual(
      [values[0], values[127], rises],
      [param.min, param.max, true],
      knob.label
    )
  }
})

test('a control’s travel goes through every choice, and all of a return', (t) => {
  for (const knob of everyKnob) {
    const choices =
      knob.kind === 'param' && knob.param.kind === 'choice'
        ? knob.param.choices
        : undefined
    if (choices === undefined) {
      continue
    }

    const reached = new Set(travel(knob))
    t.deepEqual([...reached], [...choices], knob.label)
  }

  const back = travel(knobOf(initialState(), 'space.return'))
  t.deepEqual([back[0], back[127]], [0, 1])
})

test('a log setting is even in octaves, and a linear one goes in its steps', (t) => {
  const state = initialState('Dub')
  const cutoff = travel(knobOf(state, 'echo.filter.cutoff')).map(Number)
  const low = cutoff[40]! / cutoff[20]!
  const high = cutoff[100]! / cutoff[80]!
  t.true(Math.abs(low - high) < 1e-6)

  const eq = EFFECT_PARAMS.eq.find((param) => param.key === 'low')
  const step = eq?.kind === 'number' ? eq.step : NaN
  const steps = Number(valueAt(knobOf(state, 'master.eq.low'), 77)) / step
  t.true(Math.abs(steps - Math.round(steps)) < 1e-6)
})

test('a control away from its setting waits until it reaches it', (t) => {
  const start = initialState('Dub')
  // The return is at 80%, near 102 of 127.
  const below = turnThrough(start, 'space.return', [10, 40, 90])
  t.is(below.state, start)
  t.true(below.waiting)
  const reached = turnThrough(start, 'space.return', [10, 40, 90, 101, 50])
  t.false(reached.waiting)
  t.is(reached.state.returns.space, 0.39)
  t.true(reached.state.edited)
})

test('a control turned past its setting in one go takes it over', (t) => {
  const start = initialState('Dub')
  t.is(turnThrough(start, 'space.return', [10, 120]).state.returns.space, 0.94)
  // The first message says nothing of where it came from.
  t.is(turnThrough(start, 'space.return', [120]).state, start)
})

test('a control that swings past its setting and back takes it over', (t) => {
  const { state } = turnThrough(
    initialState('Dub'),
    'space.return',
    [10, 120, 64]
  )
  t.is(state.returns.space, 0.5)
})

test('pre-delay, which starts at 0, moves over its whole range', (t) => {
  const id = 'space.reverb.predelay'
  const start = initialState('Dub')
  const values = travel(knobOf(start, id))
  t.deepEqual([values[0], values[127]], [0, 250])
  t.true(values.every((value) => Number.isFinite(value)))
  const { state } = turnThrough(start, id, [0, 127, 64])
  t.is(state.space.slots[0]?.params?.['predelay'], 126)
})

test('the arrow keys turn pre-delay too', (t) => {
  const start = initialState('Dub')
  const knob = knobOf(start, 'space.reverb.predelay')
  const before = knobReading(start, knob).position
  const up = turn(start, knob, 1, false)
  t.true(knobReading(up, knob).position > before)
  let down = start
  for (let press = 0; press < 60; press++) {
    down = turn(down, knob, -1, true)
  }

  t.is(knobReading(down, knob).position, 0)
  t.true(knobReading(turn(down, knob, 1, false), knob).position > 0)
})

test('a setting changed by something else is waited for again', (t) => {
  const { state, grip } = turnThrough(initialState(), 'space.return', [101, 20])
  const moved = { ...state, returns: { ...state.returns, space: 0.9 } }
  const knob = knobOf(moved, 'space.return')
  t.true(moveKnob(moved, knob, [21], grip).waiting)
  t.false(moveKnob(state, knob, [60], grip).waiting)
})

test('a button turns an on/off setting on and off', (t) => {
  const id = 'echo.delay.pingpong'
  const value = (state: FxState) => {
    const knob = knobOf(state, id)
    return knob.kind === 'param'
      ? state.echo.slots[knob.slot]?.params?.['pingpong']
      : undefined
  }

  const on = initialState('Dub')
  t.is(value(on), 'on')
  t.is(value(turnThrough(on, id, [127, 0]).state), 'off')
  t.is(value(turnThrough(on, id, [127, 0, 127]).state), 'on')
  // The first press counts, with the setting off.
  const { state: off } = turnThrough(on, id, [0])
  t.is(value(off), 'off')
  t.is(value(turnThrough(off, id, [127]).state), 'on')
})

test('a control has one setting, and a setting one control', (t) => {
  const first = assign({}, 'space.return', control(1))
  const moved = assign(first, 'echo.return', control(1))
  t.deepEqual(moved, { 'echo.return': control(1) })
  const second = control(2)
  t.deepEqual(assign(moved, 'echo.return', second), { 'echo.return': second })
  // The same number on another controller is another control.
  const other = control(1, 'Keys')
  const both = assign(moved, 'space.return', other)
  t.is(Object.keys(both).length, 2)
  t.deepEqual(unassign(moved, 'echo.return'), { 'echo.return': 'none' })
})

test('the setting reads back, leaving out what can’t be used', (t) => {
  t.deepEqual(readMidiKnobs(), { knobs: {}, problems: [] })
  const good: MidiKnobs = {
    'send.drums.echo': control(21),
    'echo.return': 'none',
  }
  t.deepEqual(readMidiKnobs(good), { knobs: good, problems: [] })
  const { knobs, problems } = readMidiKnobs({
    ...good,
    'space.nope': control(1),
    'space.return': { ...control(1), channel: 17 },
    'echo.delay.tone': 21,
  })
  t.deepEqual(knobs, good)
  t.is(problems.length, 3)
  t.regex(problems[0]!, /"space\.nope", which isn't one of tFx's settings/v)
  t.regex(problems[1]!, /"space\.return" in "midiKnobs" must have/v)
})

test('many moves pass on as a few, the first at once and the last always', async (t) => {
  const batches: ControlMove[][] = []
  const moves = new ControlMoves((batch) => {
    batches.push([...batch])
  }, 20)
  moves.add(control(1), 0)
  t.is(batches.length, 1)
  for (const value of [10, 20, 30]) {
    moves.add(control(1), value)
    moves.add(control(2), 100 - value)
  }

  t.is(batches.length, 1)
  t.true(await eventually(() => batches.length === 2))
  t.deepEqual(batches[1], [
    { control: control(1), values: [10, 20, 30] },
    { control: control(2), values: [90, 80, 70] },
  ])
  await delay(60)
  moves.add(control(1), 5)
  moves.add(control(1), 6)
  moves.close()
  await delay(60)
  t.is(batches.length, 3)
})

test('a known device learned under its longer name is still that device', (t) => {
  const learned = control(21, 'Launchkey MK3 49 LKMK3 MIDI Out')
  t.deepEqual(readMidiKnobs({ 'space.return': learned }).knobs, {
    'space.return': control(21, 'Launchkey MK3 49'),
  })
})

test('a control that moved one setting does not make the next jump', (t) => {
  const { state, grip } = turnThrough(initialState(), 'space.return', [102, 64])
  const other = { ...state, returns: { space: 0.5, echo: 0.9 } }
  const moved = moveKnob(other, knobOf(other, 'echo.return'), [70], grip)
  t.true(moved.waiting)
  t.is(moved.state, other)
})
