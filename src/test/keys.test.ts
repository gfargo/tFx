import test from 'ava'
import { unexpectedKeyDifferences } from '@gfargo/tsoundkit/keymap'
import { FX_KEYS, OWN_KEYS } from '../keys.js'
import { actionFor } from '../ui/rack.js'

test('tFx’s keys match the shared map', (t) => {
  t.deepEqual(unexpectedKeyDifferences('tfx', FX_KEYS, OWN_KEYS), [])
})

test('the shared keys do what the map says', (t) => {
  t.like(actionFor('', { escape: true }), { type: 'panic' })
  t.like(actionFor('y', { ctrl: true }), { type: 'bringBack' })
  t.like(actionFor('z', { ctrl: true }), { type: 'suspend' })
  t.like(actionFor('0', {}), { type: 'tap' })
  t.like(actionFor('?', {}), { type: 'help' })
})

test('the default keys do what they did before the keys setting', (t) => {
  t.deepEqual(actionFor('-', {}), { type: 'tempo', step: -1 })
  t.deepEqual(actionFor('=', {}), { type: 'tempo', step: 1 })
  t.deepEqual(actionFor('_', { shift: true }), { type: 'tempo', step: -5 })
  t.deepEqual(actionFor('+', { shift: true }), { type: 'tempo', step: 5 })
  t.deepEqual(actionFor('/', {}), { type: 'help' })
  t.deepEqual(actionFor('c', { ctrl: true }), { type: 'quit' })
  // Other Ctrl keys, and Ctrl with an arrow, do nothing.
  t.is(actionFor('m', { ctrl: true }), undefined)
  t.is(actionFor('', { ctrl: true, upArrow: true }), undefined)
  t.is(actionFor(')', { shift: true }), undefined)
  t.is(actionFor('', { return: true }), undefined)
  t.deepEqual(actionFor('l', {}), { type: 'learn' })
  t.deepEqual(actionFor('L', { shift: true }), { type: 'learn' })
  t.deepEqual(actionFor(',', {}), { type: 'look', step: -1 })
  t.deepEqual(actionFor('.', {}), { type: 'look', step: 1 })
  t.deepEqual(actionFor('7', {}), { type: 'lookAt', index: 6 })
  t.deepEqual(actionFor('}', { shift: true }), {
    type: 'turn',
    steps: 1,
    big: true,
  })
})
