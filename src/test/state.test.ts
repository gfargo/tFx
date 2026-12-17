import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'ava'
import { LOOKS } from '@gfargo/tsoundkit/fx'
import {
  busKnobs,
  initialState,
  loadState,
  lookAt,
  parseState,
  saveState,
  serializeState,
  stepLook,
  stripOf,
  turnKnob,
  withStrip,
} from '../engine/state.js'

test('a look sets the buses and every strip’s sends', (t) => {
  const state = withStrip(initialState('Dub'), 'drums', { sendA: 0.9 })
  const wash = lookAt(
    state,
    LOOKS.findIndex((look) => look.name === 'Wash')
  )
  t.is(wash.look, 'Wash')
  t.false(wash.edited)
  t.is(
    stripOf(wash, 'drums').sendA,
    LOOKS.find((look) => look.name === 'Wash')!.sendA
  )
})

test('looks step round and round', (t) => {
  const last = lookAt(initialState(), LOOKS.length - 1)
  t.is(stepLook(last, 1).look, LOOKS[0]!.name)
  t.is(stepLook(initialState(LOOKS[0]!.name), -1).look, LOOKS.at(-1)!.name)
})

test('turning a knob changes the setting and marks the look edited', (t) => {
  const state = initialState('Wash')
  const [returnKnob, size] = busKnobs(state, 'space')
  t.is(returnKnob!.kind, 'return')
  const louder = turnKnob(state, returnKnob!, 5)
  t.true(louder.returns.space > state.returns.space)
  t.true(louder.edited)
  t.truthy(size)
  const bigger = turnKnob(state, size!, 3, true)
  t.notDeepEqual(bigger.space, state.space)
})

test('saved state reads back the same', (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'tfx-state-'))
  const file = path.join(folder, 'state.json')
  const state = withStrip(initialState('Lo-fi'), 'bass', {
    sendB: 0.6,
    muted: true,
  })
  saveState(file, state)
  t.deepEqual(loadState(file, initialState()), state)
})

test('a broken or strange file gives the starting state', (t) => {
  const fallback = initialState()
  t.deepEqual(parseState('{nope', fallback), fallback)
  t.deepEqual(parseState('{"version": 99}', fallback), fallback)
  const odd = parseState(
    JSON.stringify({
      version: 1,
      look: 'Room',
      returns: { space: 7 },
      strips: { '../x': { sendA: 1 }, keys: { sendA: 'loud', sendB: 0.5 } },
      tempo: 9000,
    }),
    fallback
  )
  t.is(odd.look, 'Room')
  t.is(odd.returns.space, 1)
  t.deepEqual(Object.keys(odd.strips), ['keys'])
  t.is(odd.strips['keys']!.sendA, 0)
  t.true(odd.tempo <= 300)
  t.true(serializeState(odd).endsWith('\n'))
})
