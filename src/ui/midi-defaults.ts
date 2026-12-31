import {
  type MidiControl,
  type MidiControlGroup,
  type MidiGroup,
  midiProfile,
} from '@gfargo/tsoundkit/midi-input'
import { type FxState, stripOf } from '../engine/state.js'
import {
  type Control,
  type MidiKnobs,
  NO_KNOB,
  sameControl,
} from './midi-knobs.js'

/**
What the knobs and faders of a controller tSoundKit has a profile of move
before any is learned. They go by their place on the device, not by what they
send, so every such device gets the same ones.
*/

/**
The settings of the knobs, from the left: Space's on the first four, Echo's on
the next. Every look has them.
*/
const KNOB_SETTINGS: readonly string[] = [
  'space.return',
  'space.reverb.size',
  'space.reverb.decay',
  'space.reverb.tone',
  'echo.return',
  'echo.delay.sync',
  'echo.delay.feedback',
  'echo.delay.tone',
]

const isRow = (
  controllers: MidiControlGroup['controllers']
): controllers is readonly number[] => Array.isArray(controllers)

/**
Which knob, fader, button or wheel of its device a control is, where that is
known. A port that isn't for playing sends other things under the same name.
*/
const partOf = ({
  device,
  channel,
  controller,
}: Control): MidiControl | undefined => {
  const profile = midiProfile(device)
  if (profile === undefined || profile.skip?.test(device)) {
    return undefined
  }

  for (const { kind, channel: only, controllers } of profile.controls) {
    if (only !== undefined && only !== channel - 1) {
      continue
    }

    if (isRow(controllers)) {
      const index = controllers.indexOf(controller)
      if (index !== -1) {
        return { kind, number: index + 1 }
      }

      continue
    }

    const name = Object.keys(controllers).find(
      (each) => controllers[each] === controller
    )
    if (name !== undefined) {
      return { kind, name }
    }
  }

  return undefined
}

const capital = (text: string): string =>
  text.charAt(0).toUpperCase() + text.slice(1)

/**
A control as the screen names it: `Knob 1` on a device that is known, and its
number, `CC 21`, on any other.
*/
export const controlText = (control: Control): string => {
  const part = partOf(control)
  return part === undefined
    ? `CC ${control.controller}`
    : part.number === undefined
      ? capital(`${part.name ?? ''} ${part.kind}`.trim())
      : `${capital(part.kind)} ${part.number}`
}

/**
What the faders start on, by the settings' ids from the left. An app that
shares its volume takes a fader for it by itself, so with one of those here
they are left to the apps: one fader shouldn't move two things. The demo
band's parts can't hear a controller, so tFx moves their volumes. Apps too old
for that get their sends, two faders to an app.
*/
export const faderSettings = (
  apps: ReadonlyArray<{ name: string; app: string }>,
  state: FxState
): string[] => {
  const shared = apps.filter(
    ({ name }) => stripOf(state, name).volume !== undefined
  )
  if (shared.length === 0) {
    return apps.flatMap(({ name }) => [
      `send.${name}.space`,
      `send.${name}.echo`,
    ])
  }

  return shared.every(({ app }) => app === 'demo')
    ? shared.map(({ name }) => `level.${name}`)
    : []
}

/**
The setting a knob or fader starts on.
*/
const startsOn = (
  { kind, number = 0 }: MidiControl,
  faders: readonly string[]
): string | undefined =>
  kind === 'knob'
    ? KNOB_SETTINGS[number - 1]
    : kind === 'fader'
      ? faders[number - 1]
      : undefined

/**
Whether a control is a fader of a device that is known.
*/
export const isFader = (control: Control): boolean =>
  partOf(control)?.kind === 'fader'

/**
The setting a control moves now: the one it was put on, else the one it starts
on. What the user chose wins both ways: a control put on a setting leaves the
one it starts on, and a setting given a control, or cleared, takes no other.
*/
export const settingOf = (
  knobs: MidiKnobs,
  control: Control,
  faders: readonly string[]
): string | undefined => {
  const own = Object.keys(knobs).find((id) => sameControl(knobs[id], control))
  if (own !== undefined) {
    return own
  }

  const part = partOf(control)
  const id = part && startsOn(part, faders)
  // One put on a setting while the device sent on another channel is still
  // that knob, so it doesn't start on a second.
  const isTaken = Object.values(knobs).some(
    (each) =>
      each !== NO_KNOB &&
      each.device === control.device &&
      controlText(each) === controlText(control)
  )
  return id === undefined || isTaken || Object.hasOwn(knobs, id)
    ? undefined
    : id
}

/**
Every control on a setting now, by the setting's id: the user's own, then
those the devices plugged in start with. `listensTo` is the parts of a device
that are heard, for a `--midi` that names some.
*/
export const knobsNow = (
  knobs: MidiKnobs,
  devices: readonly string[],
  {
    faders,
    listensTo,
  }: {
    readonly faders: readonly string[]
    readonly listensTo?: readonly MidiGroup[] | undefined
  }
): Record<string, Control> => {
  const now: Record<string, Control> = {}
  for (const [id, control] of Object.entries(knobs)) {
    if (control !== NO_KNOB) {
      now[id] = control
    }
  }

  for (const device of devices) {
    for (const { kind, channel = 0, controllers } of midiProfile(device)
      ?.controls ?? []) {
      const heard =
        listensTo === undefined || listensTo.some((part) => part === `${kind}s`)
      if (!heard || !isRow(controllers)) {
        continue
      }

      for (const controller of controllers) {
        const control = { device, channel: channel + 1, controller }
        const id = settingOf(knobs, control, faders)
        if (id !== undefined) {
          now[id] ??= control
        }
      }
    }
  }

  return now
}
