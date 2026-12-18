import { useInput } from 'ink'
import React, { useState } from 'react'
import {
  HelpScreen,
  helpPageStep,
  layoutHelp,
  type HelpLayout,
  type HelpPageKeys,
} from '@gfargo/tsoundkit/ink'
import { COLORS } from './theme.js'

/**
Every key, grouped. The `--help` text lists them too. Tempo, tap, help,
Esc, Ctrl+Z and Ctrl+C are on the same keys as in tBass, tDrums, tPiano
and tBand.
*/
export const HELP_SECTIONS: ReadonlyArray<
  readonly [string, ReadonlyArray<readonly [string, string]>]
> = [
  [
    'Rack',
    [
      ['↑ ↓', 'pick an app or a bus'],
      ['Tab  Shift+Tab', 'next / previous knob'],
      ['← →  [ ]', 'turn the knob down / up'],
      ['Shift+← →  { }', 'turn it further'],
      ['M', 'mute an app / bypass a bus'],
    ],
  ],
  [
    'Looks',
    [
      [', .', 'previous / next look'],
      ['1–7', 'jump to a look'],
      ['R', 'put the look back (muted apps stay muted)'],
    ],
  ],
  [
    'App',
    [
      ['- =', 'tempo (Shift: ±5)'],
      ['0', 'tap the tempo'],
      ['Esc', 'silence the echoes and reverb tails'],
      ['? /', 'this help'],
      ['Ctrl+Z', 'suspend to the shell'],
      ['Ctrl+C', 'quit'],
    ],
  ],
]

export const HELP_NOTES = [
  'Each app plays its own dry sound and sends a copy here; tFx plays the reverb and echo back in time with it.',
  'A look sets all three buses and every send at once. Turning a knob marks the look as edited, and R puts the look back, leaving muted apps muted.',
  'The echo follows the tempo: - = here, or the shared tempo with --sync.',
]

export type HelpProps = {
  readonly width: number
  readonly height: number
  readonly syncText?: string
}

/**
The keys the help's page line names: Page Up and Page Down, not the ↑ ↓
that pick the row in the Rack.
*/
export const HELP_PAGE_KEYS: HelpPageKeys = ['PgUp', 'PgDn']

const notesFor = (syncText: string | undefined): string[] =>
  syncText === undefined ? HELP_NOTES : [...HELP_NOTES, syncText]

/**
How the help is laid out in this much room: its columns and pages.
*/
export const helpLayout = ({
  width,
  height,
  syncText,
}: HelpProps): HelpLayout =>
  layoutHelp(HELP_SECTIONS, { width, height, notes: notesFor(syncText) })

/**
Every key, on as many pages as the height needs. Only Page Up and Page Down
turn the pages, as in the other apps.
*/
export default function Help(props: HelpProps) {
  const { width, height, syncText } = props
  const pages = helpLayout(props).pages.length
  const [page, setPage] = useState(0)
  useInput(
    (_input, key) => {
      const step = key.pageUp || key.pageDown ? helpPageStep(key) : 0
      if (step !== 0) {
        setPage((previous) =>
          Math.max(0, Math.min(pages - 1, Math.min(previous, pages - 1) + step))
        )
      }
    },
    { isActive: pages > 1 }
  )

  return (
    <HelpScreen
      sections={HELP_SECTIONS}
      width={width}
      height={height}
      notes={notesFor(syncText)}
      keyColor={COLORS.brand}
      page={page}
      pageKeys={HELP_PAGE_KEYS}
    />
  )
}
