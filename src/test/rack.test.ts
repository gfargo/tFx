import test from 'ava'
import { initialState, stripOf } from '../engine/state.js'
import { actionFor, applyAction, rackRows, rowKnobs } from '../ui/rack.js'

const rows = rackRows(['drums', 'bass'])

test('the rack lists apps, then the buses', (t) => {
  t.deepEqual(
    rows.map((row) => (row.kind === 'strip' ? row.name : row.bus)),
    ['drums', 'bass', 'space', 'echo', 'master']
  )
})

test('keys become actions', (t) => {
  t.deepEqual(actionFor('', { downArrow: true }), { type: 'row', step: 1 })
  t.deepEqual(actionFor(']', {}), { type: 'turn', steps: 1, big: false })
  t.deepEqual(actionFor('{', {}), { type: 'turn', steps: -1, big: true })
  t.deepEqual(actionFor('', { rightArrow: true, shift: true }), {
    type: 'turn',
    steps: 1,
    big: true,
  })
  t.deepEqual(actionFor('', { leftArrow: true }), {
    type: 'turn',
    steps: -1,
    big: false,
  })
  t.deepEqual(actionFor('3', {}), { type: 'lookAt', index: 2 })
  t.is(actionFor('9', {}), undefined)
  t.deepEqual(actionFor('c', { ctrl: true }), { type: 'quit' })
  t.deepEqual(actionFor('+', {}), { type: 'tempo', step: 5 })
})

test('R puts the look back, upper or lower case', (t) => {
  t.deepEqual(actionFor('r', {}), { type: 'reset' })
  t.deepEqual(actionFor('R', { shift: true }), { type: 'reset' })
})

test('turning a send changes only that app', (t) => {
  const start = { state: initialState('Dub'), row: 0, knob: 0 }
  const turned = applyAction(start, rows, {
    type: 'turn',
    steps: 5,
    big: false,
  })
  t.is(
    stripOf(turned.state, 'drums').sendA,
    stripOf(start.state, 'drums').sendA + 0.1
  )
  t.is(stripOf(turned.state, 'bass').sendA, stripOf(start.state, 'bass').sendA)
})

test('the cursor stays on the rack and its knobs', (t) => {
  let rack = { state: initialState('Dub'), row: 0, knob: 0 }
  for (let index = 0; index < 10; index++) {
    rack = applyAction(rack, rows, { type: 'row', step: 1 })
  }

  t.is(rack.row, rows.length - 1)
  for (let index = 0; index < 10; index++) {
    rack = applyAction(rack, rows, { type: 'knob', step: 1 })
  }

  t.is(rack.knob, rowKnobs(rack.state, rows.at(-1)!).length - 1)
})

test('Tab and Shift+Tab pick the next and previous knob', (t) => {
  t.deepEqual(actionFor('', { tab: true }), { type: 'knob', step: 1 })
  t.deepEqual(actionFor('', { tab: true, shift: true }), {
    type: 'knob',
    step: -1,
  })
})

test('M mutes, and Space is unbound', (t) => {
  t.deepEqual(actionFor('m', {}), { type: 'toggle' })
  t.deepEqual(actionFor('M', { shift: true }), { type: 'toggle' })
  t.is(actionFor(' ', {}), undefined)
})

test('M mutes an app and bypasses a bus', (t) => {
  const muted = applyAction({ state: initialState(), row: 1, knob: 0 }, rows, {
    type: 'toggle',
  })
  t.true(stripOf(muted.state, 'bass').muted)
  const bypassed = applyAction(
    { state: initialState(), row: 3, knob: 0 },
    rows,
    { type: 'toggle' }
  )
  t.true(bypassed.state.bypass.echo)
})

test('R puts the look back as it was', (t) => {
  const edited = applyAction(
    { state: initialState('Dub'), row: 2, knob: 0 },
    rows,
    { type: 'turn', steps: -10, big: true }
  )
  t.true(edited.state.edited)
  const reset = applyAction(edited, rows, { type: 'reset' })
  t.false(reset.state.edited)
  t.deepEqual(reset.state.returns, initialState('Dub').returns)
})

test('R keeps muted apps muted', (t) => {
  const muted = applyAction(
    { state: initialState('Dub'), row: 0, knob: 0 },
    rows,
    {
      type: 'toggle',
    }
  )
  const reset = applyAction(muted, rows, { type: 'reset' })
  t.true(stripOf(reset.state, 'drums').muted)
})
