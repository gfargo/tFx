import { readMidiMessage } from '@gfargo/tsoundkit/midi-input'
import test from 'ava'
import { LOOKS } from '@gfargo/tsoundkit/fx'
import { initialState, lookAt, withStrip } from '../engine/state.js'
import {
  controlText,
  faderSettings,
  knobsNow,
  settingOf,
} from '../ui/midi-defaults.js'
import { type Control, findKnob, type MidiKnobs } from '../ui/midi-knobs.js'

const LAUNCHKEY = 'Launchkey MK3 49'
const apps = ['tdrums', 'tbass', 'tpiano', 'tsynth', 'tsampler'].map(
  (name) => ({ name, app: name })
)
// Apps too old to share their volume.
const faders = faderSettings(apps, initialState())
const launchkey = (controller: number, channel = 1): Control => ({
  device: LAUNCHKEY,
  channel,
  controller,
})

/**
Messages a Launchkey MK3 49 sent, in hex: its first and last knob, its first
and last fader, the mod wheel, a button over the keys, a key and a pad.
*/
const RECORDED: ReadonlyArray<readonly [string, string, string | undefined]> = [
  ['b0 15 40', 'Knob 1', 'space.return'],
  ['b0 1c 40', 'Knob 8', 'echo.delay.tone'],
  ['b0 47 40', 'Fader 1', 'send.tdrums.space'],
  ['b0 4f 40', 'Fader 9', 'send.tsampler.space'],
  ['b0 01 40', 'Mod wheel', undefined],
  ['bf 73 7f', 'Play button', undefined],
  ['90 24 28', '', undefined],
  ['99 28 28', '', undefined],
]

test('what a Launchkey MK3 49 sends is named, and starts on a setting', (t) => {
  for (const [hex, name, id] of RECORDED) {
    const bytes = hex.split(' ').map((byte) => Number.parseInt(byte, 16))
    const message = readMidiMessage(bytes)
    const control =
      message?.type === 'control'
        ? launchkey(message.controller, message.channel + 1)
        : undefined
    t.is(control ? controlText(control) : '', name, hex)
    t.is(control && settingOf({}, control, faders), id, hex)
  }
})

test('every look has the settings the knobs start on', (t) => {
  const starts = Object.keys(knobsNow({}, [LAUNCHKEY], { faders: [] }))
  t.is(starts.length, 8)
  for (const index of LOOKS.keys()) {
    const state = lookAt(initialState(), index)
    for (const id of starts) {
      t.truthy(findKnob(state, id, []), id)
    }
  }
})

test('other known devices start the same way, and their controls have names of their own', (t) => {
  const devices = ['LPD8', 'MPD218', 'MPK mini 3', 'Minilab3', 'KeyStep 37']
  for (const device of devices) {
    const now = knobsNow({}, [device], { faders })
    const names = Object.values(now).map((control) => controlText(control))
    t.true(names.includes('Knob 1'), device)
    t.is(new Set(names).size, names.length, device)
  }
})

test('a device that isn’t known, or a port for a DAW, starts with nothing', (t) => {
  const daw = 'Launchkey MK3 49 LKMK3 DAW Out'
  t.deepEqual(knobsNow({}, ['nanoKONTROL2', daw], { faders }), {})
  t.is(controlText({ ...launchkey(21), device: 'nanoKONTROL2' }), 'CC 21')
})

test('the user’s knobs win over where knobs start', (t) => {
  // Knob 2 on Knob 1's setting: neither starts anywhere else.
  const own: MidiKnobs = {
    'space.return': launchkey(22),
    'echo.return': 'none',
  }
  t.is(settingOf(own, launchkey(22), faders), 'space.return')
  t.is(settingOf(own, launchkey(21), faders), undefined)
  t.is(settingOf(own, launchkey(25), faders), undefined)
  // The same knob, with the device set to another channel.
  t.is(settingOf(own, launchkey(22, 3), faders), undefined)
  const now = knobsNow(own, [LAUNCHKEY], { faders })
  t.deepEqual(now['space.return'], launchkey(22))
  t.false(Object.hasOwn(now, 'echo.return'))
  t.false(Object.hasOwn(now, 'space.reverb.size'))
  t.deepEqual(now['space.reverb.decay'], launchkey(23))
})

test('only the parts listened to are shown', (t) => {
  const now = knobsNow({}, [LAUNCHKEY], { faders, listensTo: ['faders'] })
  t.is(Object.keys(now).length, 9)
  t.true(Object.keys(now).every((id) => id.startsWith('send.')))
})

test('the faders are left to apps that share their volume, and move the demo band’s', (t) => {
  const one = withStrip(initialState(), 'tbass', { volume: 1 })
  t.deepEqual(faderSettings(apps, one), [])
  let demo = initialState()
  const parts = ['drums', 'bass', 'keys']
  for (const name of parts) {
    demo = withStrip(demo, name, { volume: 1 })
  }

  const band = parts.map((name) => ({ name, app: 'demo' }))
  t.deepEqual(faderSettings(band, demo), [
    'level.drums',
    'level.bass',
    'level.keys',
  ])
  t.deepEqual(
    faderSettings([...band, ...apps], withStrip(demo, 'tbass', { volume: 1 })),
    []
  )
})
