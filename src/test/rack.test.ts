import test from 'ava'
import { initialState, isChanged, stripOf, withStrip } from '../engine/state.js'
import {
  actionFor,
  applyAction,
  withoutSolo,
  byFader,
  cursorIndex,
  hearLevel,
  knobPage,
  type RackState,
  rackRows,
  rowKey,
  rowKnobs,
  settleCursor,
  startRack,
} from '../ui/rack.js'

const rows = rackRows(['drums', 'bass'])

/**
A Rack with the cursor on row `index` of `rows`.
*/
const rackOn = (index: number, state = initialState('Dub')): RackState => ({
  ...startRack(state, rows),
  row: rowKey(rows[index]!),
  rowIndex: index,
})

test('the rack lists apps, then the buses', (t) => {
  t.deepEqual(
    rows.map((row) => (row.kind === 'strip' ? row.name : row.bus)),
    ['drums', 'bass', 'space', 'echo', 'master']
  )
})

test('the apps are in the order of their faders, those without one last', (t) => {
  const apps = [
    { name: 'guide' },
    { name: 'piano', fader: 2 },
    { name: 'late', fader: 0 },
    { name: 'drums', fader: 1 },
  ]
  t.deepEqual(
    byFader(apps).map(({ name }) => name),
    ['drums', 'piano', 'guide', 'late']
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
  const start = rackOn(0)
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

test('the cursor stays on the rack, and Tab goes round the knobs', (t) => {
  let rack = rackOn(0)
  for (let index = 0; index < 10; index++) {
    rack = applyAction(rack, rows, { type: 'row', step: 1 })
  }

  t.is(cursorIndex(rack, rows), rows.length - 1)
  const count = rowKnobs(rack.state, rows.at(-1)!).length
  for (let index = 0; index < count - 1; index++) {
    rack = applyAction(rack, rows, { type: 'knob', step: 1 })
  }

  t.is(rack.knob, count - 1)
  rack = applyAction(rack, rows, { type: 'knob', step: 1 })
  t.is(rack.knob, 0)
  rack = applyAction(rack, rows, { type: 'knob', step: -1 })
  t.is(rack.knob, count - 1)
})

test('an app joining or leaving above the cursor leaves it on its row', (t) => {
  // On bass, then drums leaves and keys joins in front.
  let rack = rackOn(1)
  rack = applyAction(rack, rows, { type: 'knob', step: 1 })
  const later = rackRows(['keys', 'bass'])
  t.is(later[cursorIndex(rack, later)]!.kind, 'strip')
  t.is(rowKey(later[cursorIndex(rack, later)]!), 'strip:bass')
  // A turn goes to bass's Echo send, not to whichever app is first now.
  const turned = applyAction(rack, later, {
    type: 'turn',
    steps: 1,
    big: false,
  })
  t.true(
    stripOf(turned.state, 'bass').sendB > stripOf(rack.state, 'bass').sendB
  )
  t.is(stripOf(turned.state, 'keys').sendB, stripOf(rack.state, 'keys').sendB)
})

test('when the cursor’s app leaves, it lands on the row that took its place', (t) => {
  const rack = rackOn(0)
  const later = rackRows(['bass'])
  const settled = settleCursor(rack, later)
  t.is(settled.row, 'strip:bass')
  t.is(cursorIndex(settled, later), 0)
})

test('a bus’s knobs come a page at a time, and every setting is there', (t) => {
  const state = initialState('Wash')
  const knobs = rowKnobs(state, { kind: 'bus', bus: 'space' })
  t.true(knobs.length > 4)
  t.deepEqual(knobPage(0, knobs.length), {
    page: 0,
    pages: Math.ceil(knobs.length / 4),
    first: 0,
  })
  t.is(knobPage(4, knobs.length).page, 1)
  t.is(knobPage(4, knobs.length).first, 4)
})

test('Ctrl+Y brings back', (t) => {
  t.deepEqual(actionFor('y', { ctrl: true }), { type: 'bringBack' })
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
  const muted = applyAction(rackOn(1, initialState()), rows, {
    type: 'toggle',
  })
  t.true(stripOf(muted.state, 'bass').muted)
  t.false(muted.state.edited, 'a mute is not an edit to the look')
  const bypassed = applyAction(rackOn(3, initialState()), rows, {
    type: 'toggle',
  })
  t.true(bypassed.state.bypass.echo)
  t.true(bypassed.state.edited)
})

test('R puts the look back as it was', (t) => {
  const edited = applyAction(rackOn(2), rows, {
    type: 'turn',
    steps: -10,
    big: true,
  })
  t.true(edited.state.edited)
  const reset = applyAction(edited, rows, { type: 'reset' })
  t.false(reset.state.edited)
  t.deepEqual(reset.state.returns, initialState('Dub').returns)
})

test('R keeps muted apps muted', (t) => {
  const muted = applyAction(rackOn(0), rows, { type: 'toggle' })
  const reset = applyAction(muted, rows, { type: 'reset' })
  t.true(stripOf(reset.state, 'drums').muted)
})

test('S plays one app by itself, and again puts the mutes back', (t) => {
  const mutes = ({ state }: RackState) =>
    rows.flatMap((row) =>
      row.kind === 'strip' && stripOf(state, row.name).muted ? row.name : []
    )
  const apps = rows.flatMap((row) => (row.kind === 'strip' ? row.name : []))
  const [first, second] = apps
  const before = applyAction(rackOn(1), rows, { type: 'toggle' })
  t.deepEqual(mutes(before), [second!])
  const solo = applyAction({ ...before, row: '', rowIndex: 0 }, rows, {
    type: 'solo',
  })
  t.deepEqual(
    mutes(solo),
    apps.filter((name) => name !== first)
  )
  t.false(solo.state.edited)
  // What is kept for next time has only the mutes set by hand.
  t.deepEqual(mutes({ ...solo, state: withoutSolo(solo) }), [second!])
  const moved = applyAction({ ...solo, row: '', rowIndex: 1 }, rows, {
    type: 'solo',
  })
  t.deepEqual(
    mutes(moved),
    apps.filter((name) => name !== second)
  )
  const back = applyAction(moved, rows, { type: 'solo' })
  t.deepEqual(mutes(back), [second!])
  t.is(back.solo, undefined)
  // Muting by hand ends it.
  t.is(applyAction(solo, rows, { type: 'toggle' }).solo, undefined)
})

test('a knob already at its end isn’t an edit', (t) => {
  const state = withStrip(initialState('Dub'), 'drums', { sendA: 1 })
  const saved = { ...state, edited: false }
  const turned = applyAction(rackOn(0, saved), rows, {
    type: 'turn',
    steps: 3,
    big: true,
  })
  t.is(turned.state, saved)
  t.false(turned.state.edited)
})

test('in kitty terminals a release does nothing, and only sweeps repeat', (t) => {
  const release = { eventType: 'release' } as const
  const repeat = { eventType: 'repeat' } as const
  t.is(actionFor('m', release), undefined)
  t.is(actionFor('?', release), undefined)
  t.is(actionFor('c', { ctrl: true, ...release }), undefined)
  t.is(actionFor('', { rightArrow: true, ...release }), undefined)
  // Holding a sweep key sweeps…
  t.deepEqual(actionFor('', { rightArrow: true, ...repeat }), {
    type: 'turn',
    steps: 1,
    big: false,
  })
  t.deepEqual(actionFor('', { downArrow: true, ...repeat }), {
    type: 'row',
    step: 1,
  })
  t.deepEqual(actionFor('\t', { tab: true, ...repeat }), {
    type: 'knob',
    step: 1,
  })
  t.deepEqual(actionFor(']', repeat), { type: 'turn', steps: 1, big: false })
  t.deepEqual(actionFor('=', repeat), { type: 'tempo', step: 1 })
  // …the rest act once per press.
  t.is(actionFor('m', repeat), undefined)
  t.is(actionFor('r', repeat), undefined)
  t.is(actionFor('.', repeat), undefined)
  t.is(actionFor('3', repeat), undefined)
  t.is(actionFor('?', repeat), undefined)
  t.is(actionFor('c', { ctrl: true, ...repeat }), undefined)
  t.deepEqual(actionFor('m', { eventType: 'press' }), { type: 'toggle' })
  t.deepEqual(actionFor('c', { ctrl: true, eventType: 'press' }), {
    type: 'quit',
  })
})

test('the cursor stays on its send as an app’s volume appears', (t) => {
  const apps = rackRows(['tdrums', 'tbass'])
  const rack = {
    ...startRack(initialState('Dub'), apps),
    row: rowKey(apps[0]!),
    rowIndex: 0,
    knob: 1,
  }
  const heard = hearLevel(rack, apps, 'tdrums', { volume: 0.5, muted: false })
  t.is(heard.knob, 2)
  t.is(rowKnobs(heard.state, apps[0]!)[heard.knob]!.label, 'to Echo')
  // Another app's, or a later one, moves nothing.
  t.is(hearLevel(rack, apps, 'tbass', { volume: 0.5 }).knob, 1)
  t.is(hearLevel(heard, apps, 'tdrums', { volume: 0.4 }).knob, 2)
  // An app says a saved mute isn't so.
  const muted = withStrip(rack.state, 'tdrums', { muted: true })
  t.false(
    stripOf(
      hearLevel({ ...rack, state: muted }, apps, 'tdrums', {
        volume: 1,
        muted: false,
      }).state,
      'tdrums'
    ).muted
  )
  // The app keeps its volume, so there is nothing to save.
  t.false(isChanged(heard.state, initialState('Dub')))
})
