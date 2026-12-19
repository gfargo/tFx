import React from 'react'
import { LOOKS } from '@gfargo/tsoundkit/fx'
import { HelpScreen, layoutHelp, type HelpLayout } from '@gfargo/tsoundkit/ink'
import { actionKeyLabel, helpRows } from '@gfargo/tsoundkit/keymap'
import { FX_KEYS } from '../keys.js'
import { COLORS } from './theme.js'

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
      ['M', "mute an app's sends / bypass a bus"],
    ],
  ],
  [
    'Looks',
    [
      [', .', 'previous / next look'],
      [`1–${LOOKS.length}`, 'jump to a look'],
      ['R', 'put the look back (muted apps stay muted)'],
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
    `A changed look shows *. R puts it back (mutes stay); ${key('bringBack')} brings back a look a key replaced.`,
    "LAG: how far behind the dry sound an app's effects play.",
    `The echo follows the tempo: ${key('tempoDown')} ${key('tempoUp')} here, or the shared one with --sync.`,
  ]
}

/**
The help's notes: the fixed ones, how sync stands, and the problems still
standing, so one that scrolled by can be found again.
*/
export const helpNotes = ({
  syncText,
  problems = [],
}: {
  syncText?: string | undefined
  problems?: readonly string[]
}): string[] => [
  ...fixedHelpNotes(),
  ...(syncText === undefined
    ? []
    : [`${syncText}; the echo follows the shared tempo.`]),
  ...problems,
]

export type HelpProps = {
  readonly width: number
  readonly height: number
  readonly notes?: readonly string[]
  /**
  The page to show. The app turns the pages, with ↑ ↓ and Page Up/Down.
  */
  readonly page?: number
}

/**
How the help is laid out in this much room: its columns and pages.
*/
export const helpLayout = ({
  width,
  height,
  notes = fixedHelpNotes(),
}: Omit<HelpProps, 'page'>): HelpLayout =>
  layoutHelp(helpSections(), { width, height, notes })

/**
Every key, on as many pages as the height needs.
*/
export default function Help({ width, height, notes, page = 0 }: HelpProps) {
  return (
    <HelpScreen
      sections={helpSections()}
      width={width}
      height={height}
      notes={notes ?? fixedHelpNotes()}
      keyColor={COLORS.brand}
      page={page}
      isActive={false}
    />
  )
}
