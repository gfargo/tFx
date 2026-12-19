import { applyKeysSetting } from '@gfargo/tsoundkit/keymap'
import {
  loadSettings,
  oneOfCheck,
  settingsPath,
  sharedSettings,
} from '@gfargo/tsoundkit/settings'
import { THEME_SETTINGS } from '@gfargo/tsoundkit/theme'
import { FX_KEYS, OWN_KEYS } from './keys.js'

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
])

export const SETTINGS_SCHEMA = { ...SHARED.schema, theme: 'string' } as const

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
  return {
    settings: values,
    problems: [
      ...problems,
      ...applyKeysSetting(FX_KEYS, values.keys, {
        own: OWN_KEYS,
        app: 'tFx',
        source: file,
      }),
    ],
  }
}
