import { color, ink } from '@gfargo/tsoundkit/theme'

/**
The colours tFx draws with, in the theme picked as it starts (see
`setTheme`): the terminal colours on a dark background, darker ones that
read on a light one. Each app in the family has one colour of its own for
its name and keys: tFx's is blue.
*/
export const COLORS = {
  get brand() {
    return ink('blueBright')
  },
  get space() {
    return ink('cyan')
  },
  get echo() {
    return ink('magenta')
  },
  get master() {
    return ink('yellow')
  },
  get meter() {
    return ink('green')
  },
  get hot() {
    return ink('yellowBright')
  },
  get clip() {
    return color('error')
  },
  get muted() {
    return color('muted')
  },
}

/**
A level as a bar `width` characters wide, in eighths, with dots for the
rest.
*/
export const levelBar = (value: number, width: number): string => {
  const eighths = Math.round(Math.max(0, Math.min(1, value)) * width * 8)
  const full = Math.floor(eighths / 8)
  const part = eighths % 8
  return (
    '█'.repeat(full) +
    (part > 0 ? ' ▏▎▍▌▋▊▉'[part]! : '') +
    '·'.repeat(Math.max(0, width - full - (part > 0 ? 1 : 0)))
  )
}

/**
A peak level (0 to 1, linear) on a meter `width` characters wide, read in
decibels from -48 dB, so quiet parts still move it.
*/
export const meterBar = (peak: number, width: number): string => {
  const database = peak > 0 ? 20 * Math.log10(peak) : -Infinity
  return levelBar(Number.isFinite(database) ? (database + 48) / 48 : 0, width)
}

/**
A fraction as a whole percentage, padded to four characters.
*/
export const percent = (value: number): string =>
  `${Math.round(value * 100)}%`.padStart(4)
