import fs from 'node:fs'
import path from 'node:path'
import test from 'ava'
import { LOOKS } from '@gfargo/tsoundkit/fx'
import { temporaryFolder } from '@gfargo/tsoundkit/testing'
import {
  busKnobs,
  initialState,
  isChanged,
  loadState,
  loadStateFile,
  lookAt,
  lookText,
  parseState,
  rememberStrip,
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
  const folder = temporaryFolder('tfx-state-', t)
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

test('a file tFx can’t read is copied aside, and the problem says so', (t) => {
  const folder = temporaryFolder('tfx-state-', t)
  const file = path.join(folder, 'state.json')
  fs.writeFileSync(file, '{broken')
  const broken = loadStateFile(file, initialState())
  t.deepEqual(broken.state, initialState())
  t.regex(
    broken.problem!,
    /^Couldn't read the sound; the old file is kept aside as state\.broken-\d{8}-\d{6}\.json, and tFx started fresh\. .*state\.json: .*Started from the Dry look\.$/v
  )
  t.regex(
    broken.short!,
    /^Couldn't read the sound; the old file is kept aside$/v
  )
  t.false(broken.short!.includes('/'))
  t.false(broken.keep)
  const copy = fs.readdirSync(folder).find((name) => name.includes('broken'))
  t.is(fs.readFileSync(path.join(folder, copy!), 'utf8'), '{broken')
  fs.writeFileSync(file, '{"version": 99}')
  const newer = loadStateFile(file, initialState())
  t.regex(newer.problem!, /newer tFx/v)
  t.true(newer.keep)
  fs.rmSync(file)
  t.is(loadStateFile(file, initialState()).problem, undefined)
})

test('a mute, or a knob already at its end, isn’t an edit (#11)', (t) => {
  const start = initialState('Dub')
  const muted = withStrip(start, 'drums', { muted: true })
  t.true(stripOf(muted, 'drums').muted)
  t.false(muted.edited)
  const [returnKnob] = busKnobs(start, 'space')
  const full = { ...start, returns: { ...start.returns, space: 1 } }
  t.is(turnKnob(full, returnKnob!, 5), full)
  t.is(withStrip(start, 'drums', {}), start)
})

test('tFx opens on a look that sends nothing, and says how to hear one', (t) => {
  const state = initialState()
  t.is(state.look, 'Dry')
  const strip = stripOf(state, 'tdrums')
  t.is(strip.sendA, 0)
  t.is(strip.sendB, 0)
  t.deepEqual(state.master.slots, [])
  t.regex(lookText(state), /^no effects yet: 2–7 pick a look/v)
  t.is(lookText(initialState('Dub')), 'dark echoes that bounce and drift')
  const raised = withStrip(state, 'tdrums', { sendA: 0.2 })
  t.is(lookText(raised), 'no effects')
})

test('an app joining changes nothing worth saving; a send, look or tempo does', (t) => {
  const start = initialState('Dub')
  const joined = rememberStrip(start, 'tbass')
  t.false(isChanged(joined, start))
  t.true(isChanged(withStrip(joined, 'tbass', { sendA: 0.9 }), start))
  t.true(isChanged(withStrip(joined, 'tbass', { muted: true }), start))
  t.true(isChanged(stepLook(joined, 1), start))
  t.true(isChanged({ ...joined, tempo: start.tempo + 5 }, start))
  t.false(
    isChanged({ ...joined, tempo: start.tempo + 5 }, start, { tempo: false })
  )
})
