import test from 'ava'
import { unexpectedKeyDifferences } from '@gfargo/tsoundkit/keymap'
import { FX_KEYS, OWN_KEYS } from '../keys.js'
import { actionFor } from '../ui/rack.js'

test('tFx’s keys match the shared map, but for Ctrl+Y', (t) => {
  // TSoundKit 0.23 still lists Ctrl+Y (bring back) as a key tFx lacks. tFx
  // has it now, to bring back a look a key replaced; once tSoundKit drops
  // that entry, this list is empty.
  t.deepEqual(unexpectedKeyDifferences('tfx', FX_KEYS, OWN_KEYS), [
    { status: 'gone', difference: { kind: 'missing', action: 'bringBack' } },
  ])
})

test('the shared keys do what the map says', (t) => {
  t.like(actionFor('', { escape: true }), { type: 'panic' })
  t.like(actionFor('y', { ctrl: true }), { type: 'bringBack' })
  t.like(actionFor('z', { ctrl: true }), { type: 'suspend' })
  t.like(actionFor('0', {}), { type: 'tap' })
  t.like(actionFor('?', {}), { type: 'help' })
})
