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
