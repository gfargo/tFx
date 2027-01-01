import { LOOKS } from '@gfargo/tsoundkit/fx'
import { actionKeyLabel, helpRows } from '@gfargo/tsoundkit/keymap'
import { FX_KEYS } from '../keys.js'
import { controlText } from './midi-defaults.js'
import { type Control, settingName } from './midi-knobs.js'

export type HelpSections = ReadonlyArray<
  readonly [string, ReadonlyArray<readonly [string, string]>]
>

/**
Every key, grouped. The `--help` text lists them too. The App group's keys
and words come from tSoundKit's shared map, so tempo, tap, help, Esc,
Ctrl+Y, Ctrl+Z and Ctrl+C read the same as in the other apps. A function,
so it names the keys where the `keys` setting put them.
*/
export const helpSections = (): HelpSections => [
  [
    'Rack',
    [
      ['↑ ↓', 'pick an app or a bus'],
      ['Tab  Shift+Tab', 'next / previous knob'],
      ['← →  [ ]', 'turn the knob down / up'],
      ['Shift+← →  { }', 'turn it further'],
      ['M', 'mute an app / bypass a bus'],
      ['S', 'solo an app: mute the others, and S again puts them back'],
      ['L', 'learn: move a MIDI knob to put it on the setting'],
    ],
  ],
  [
    'Looks',
    [
      [', .', 'previous / next look'],
      [`1–${LOOKS.length}`, 'jump to a look'],
      ['R', 'put the look back (volumes and mutes stay)'],
    ],
  ],
  [
    'App',
    helpRows(FX_KEYS).map(({ keys, label }) => [
      keys,
      label.charAt(0).toLowerCase() + label.slice(1),
    ]),
  ],
]

/**
The help's fixed notes, with the keys where the `keys` setting put them.
*/
export const fixedHelpNotes = (): string[] => {
  const key = (action: 'bringBack' | 'tempoDown' | 'tempoUp') =>
    actionKeyLabel(FX_KEYS, action, { first: true })
  return [
    'Each app plays its own dry sound and sends a copy; tFx plays the reverb and echo in time with it.',
    "LEVEL: an app's sound now and its volume, the same one its fader moves. An older version of an app shows none, and M mutes only its sends.",
    `A changed look shows *. R puts it back (volumes and mutes stay); ${key('bringBack')} brings back a look a key replaced.`,
    "LAG: how far behind the dry sound an app's effects play.",
    `The echo follows the tempo: ${key('tempoDown')} ${key('tempoUp')} here, or the shared one with --sync.`,
  ]
}

/**
The settings that MIDI knobs move, for the help's notes.
*/
export const midiHelpNotes = (
  knobs: Readonly<Record<string, Control>>
): string[] => {
  const list = Object.entries(knobs).map(
    ([id, control]) => `${controlText(control)} ${settingName(id) ?? id}`
  )
  return list.length === 0
    ? []
    : [`MIDI knobs: ${list.join(', ')}. L then Backspace clears one.`]
}
