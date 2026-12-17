import React from 'react'
import { HelpScreen } from '@gfargo/tsoundkit/ink'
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
      ['← →', 'pick a knob'],
      ['[ ]', 'turn the knob down / up'],
      ['{ }  Shift+← →', 'turn it further'],
      ['Space', 'mute an app / bypass a bus'],
    ],
  ],
  [
    'Looks',
    [
      [', .', 'previous / next look'],
      ['1–7', 'jump to a look'],
      ['R', 'back to the look as it was'],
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
  'A look sets all three buses and every send at once. Turning a knob marks the look as edited, and R puts it back.',
  'The echo follows the tempo: - = here, or the shared tempo with --sync.',
]

export type HelpProps = {
  readonly width: number
  readonly height: number
  readonly syncText?: string
}

export default function Help({ width, height, syncText }: HelpProps) {
  return (
    <HelpScreen
      sections={HELP_SECTIONS}
      width={width}
      height={height}
      notes={syncText === undefined ? HELP_NOTES : [...HELP_NOTES, syncText]}
      keyColor={COLORS.brand}
    />
  )
}
