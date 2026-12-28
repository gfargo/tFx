import { applyKeysSetting } from '@gfargo/tsoundkit/keymap'
import {
  loadSettings,
  oneOfCheck,
  settingsPath,
  sharedSettings,
  updateSettings,
} from '@gfargo/tsoundkit/settings'
import { THEME_SETTINGS } from '@gfargo/tsoundkit/theme'
import { FX_KEYS, OWN_KEYS } from './keys.js'
import { type MidiKnobs, readMidiKnobs } from './ui/midi-knobs.js'

/**
The shared settings tFx takes. It streams to a player and never plays a
file, so `player` isn't one of them: one in the file is said to have no
effect.
*/
const SHARED = sharedSettings([
  'output',
  'stream',
  'latency',
  'playerBuffer',
  'keys',
  'midi',
])

export const SETTINGS_SCHEMA = {
  ...SHARED.schema,
  theme: 'string',
  midiKnobs: 'object',
} as const

/**
Read the settings file and put the shared actions on the keys its `keys`
names, kept off tFx's own keys. The footer, the help and the Rack all read
FX_KEYS, so they follow. Each problem is one line.
*/
export const readSettings = (file = settingsPath('tfx')) => {
  const { values, problems } = loadSettings(file, SETTINGS_SCHEMA, {
    checks: { ...SHARED.checks, theme: oneOfCheck(THEME_SETTINGS) },
    app: 'tFx',
  })
  const { knobs, problems: knobProblems } = readMidiKnobs(values.midiKnobs)
  return {
    settings: values,
    /**
    The MIDI controls learned with L, by the setting each moves.
    */
    knobs,
    problems: [
      ...problems,
      ...knobProblems,
      ...applyKeysSetting(FX_KEYS, values.keys, {
        own: OWN_KEYS,
        app: 'tFx',
        source: file,
      }),
    ],
  }
}

/**
Keep the learned MIDI controls in the settings file, and everything else in
it as it is. Returns where a file that couldn't be read was copied, if it was.
*/
export const saveMidiKnobs = (
  knobs: MidiKnobs,
  file = settingsPath('tfx')
): string | undefined =>
  updateSettings(file, {
    midiKnobs: Object.keys(knobs).length === 0 ? undefined : knobs,
  })
