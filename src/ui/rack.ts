import type { Key } from 'ink'
import { LOOKS } from '@gfargo/tsoundkit/fx'
import {
  actionFor as sharedAction,
  type SharedAction,
} from '@gfargo/tsoundkit/keymap'
import { normalizeKey } from '@gfargo/tsoundkit/keys'
import type { Level } from '../engine/hub.js'
import {
  type BusKnob,
  type BusName,
  BUSES,
  busKnobs,
  clamp01,
  clampTempo,
  type FxState,
  knobPosition,
  lookAt,
  paramValue,
  stepLook,
  stripOf,
  turnKnob,
  valueText,
  withStrip,
} from '../engine/state.js'
import { FX_KEYS } from '../keys.js'
import { percent } from './theme.js'

/**
The Rack: one row for each app sending, then one for each bus. Tab picks a
knob on the row the cursor is on and ← → turns it: an app's volume and its two
sends are in its own row, and a bus shows its knobs underneath, a page at a time.
*/

export type Row =
  { kind: 'strip'; name: string } | { kind: 'bus'; bus: BusName }

export const rackRows = (strips: readonly string[]): Row[] => [
  ...strips.map((name): Row => ({ kind: 'strip', name })),
  ...BUSES.map((bus): Row => ({ kind: 'bus', bus })),
]

export const rowKey = (row: Row): string =>
  row.kind === 'strip' ? `strip:${row.name}` : `bus:${row.bus}`

export const BUS_NAMES: Record<BusName, string> = {
  space: 'Space',
  echo: 'Echo',
  master: 'Master',
}

export type SendKnob = {
  kind: 'send'
  strip: string
  which: 'volume' | 'sendA' | 'sendB'
  label: string
}

export type Knob = SendKnob | BusKnob

/**
How many of a bus's knobs show under it at once. Tab goes on to the next
page.
*/
export const KNOBS_PER_PAGE = 4

/**
The page of `perPage` knobs that `knob` is on, and how many pages there are.
*/
export const knobPage = (
  knob: number,
  count: number,
  perPage = KNOBS_PER_PAGE
): { page: number; pages: number; first: number } => {
  const size = Math.max(1, perPage)
  const pages = Math.max(1, Math.ceil(count / size))
  const page = Math.min(pages - 1, Math.floor(Math.max(0, knob) / size))
  return { page, pages, first: page * size }
}

export const rowKnobs = (state: FxState, row: Row): Knob[] =>
  row.kind === 'strip'
    ? [
        ...(stripOf(state, row.name).volume === undefined
          ? []
          : [
              {
                kind: 'send',
                strip: row.name,
                which: 'volume',
                label: 'Volume',
              } as const,
            ]),
        { kind: 'send', strip: row.name, which: 'sendA', label: 'to Space' },
        { kind: 'send', strip: row.name, which: 'sendB', label: 'to Echo' },
      ]
    : busKnobs(state, row.bus)

/**
Where a knob sits, 0 to 1, and its value in words.
*/
export const knobReading = (
  state: FxState,
  knob: Knob
): { position: number; text: string } => {
  switch (knob.kind) {
    case 'send': {
      const value = stripOf(state, knob.strip)[knob.which] ?? 1
      return { position: value, text: percent(value).trim() }
    }

    case 'return': {
      const value = state.returns[knob.bus]
      return { position: value, text: percent(value).trim() }
    }

    case 'param': {
      const value = paramValue(state, knob.bus, knob.slot, knob.param)
      return {
        position: knobPosition(knob.param, value),
        text: valueText(knob.param, value),
      }
    }
  }
}

export const turn = (
  state: FxState,
  knob: Knob,
  steps: number,
  big: boolean
): FxState => {
  if (knob.kind === 'send') {
    const current = stripOf(state, knob.strip)[knob.which] ?? 1
    return withStrip(state, knob.strip, {
      [knob.which]: clamp01(current + steps * (big ? 0.1 : 0.02)),
    })
  }

  return turnKnob(state, knob, steps, big)
}

/**
The apps in the order of their faders on a controller, so that the rows from
the top are the faders from the left. Those without one come last, in the order
they joined.
*/
export const byFader = <T extends { readonly fader?: number }>(
  apps: readonly T[]
): T[] => {
  const place = ({ fader }: T): number =>
    fader === undefined || fader === 0 ? Infinity : fader
  return apps.toSorted((a, b) => {
    const [first, second] = [place(a), place(b)]
    return first === second ? 0 : first - second
  })
}

/**
What an app said, without a volume from before it took the last one sent to
it: what it has after that is on its way. An app from before volumes were
numbered is always believed.
*/
export const withoutOldVolume = (
  level: Level,
  sent: number | undefined
): Level => {
  const { volume, ...rest } = level
  const { heard } = rest
  return volume === undefined ||
    sent === undefined ||
    heard === undefined ||
    heard >= sent
    ? level
    : rest
}

/**
What an app said of its own level. Its Volume comes first in its row, so the
cursor stays on the knob it was on as that appears.
*/
export const hearLevel = (
  rack: RackState,
  rows: readonly Row[],
  strip: string,
  level: Level
): RackState => {
  const { volume, muted } = stripOf(rack.state, strip)
  const row = rows[cursorIndex(rack, rows)]
  const isNew = volume === undefined && level.volume !== undefined
  return {
    ...rack,
    knob:
      isNew && rack.knob > 0 && row?.kind === 'strip' && row.name === strip
        ? rack.knob + 1
        : rack.knob,
    state: withStrip(rack.state, strip, {
      volume: level.volume ?? volume,
      muted: level.muted ?? muted,
    }),
  }
}

/**
What to tell an app whose volume or mute was changed here, or undefined when
neither was or it can't be told.
*/
export const levelChange = (
  before: FxState,
  after: FxState,
  strip: string
): Level | undefined => {
  const was = stripOf(before, strip)
  const { volume, muted } = stripOf(after, strip)
  if (volume === undefined || (was.volume === volume && was.muted === muted)) {
    return undefined
  }

  return {
    ...(was.volume !== volume && { volume }),
    ...(was.muted !== muted && { muted }),
  }
}

/**
M on a row: mutes an app, or bypasses a bus. A mute isn't an edit
to the look; a bypass is.
*/
export const toggleRow = (state: FxState, row: Row): FxState =>
  row.kind === 'strip'
    ? withStrip(state, row.name, { muted: !stripOf(state, row.name).muted })
    : {
        ...state,
        edited: true,
        bypass: { ...state.bypass, [row.bus]: !state.bypass[row.bus] },
      }

export const isOff = (state: FxState, row: Row): boolean =>
  row.kind === 'strip' ? stripOf(state, row.name).muted : state.bypass[row.bus]

/**
What a bus does, in a few words: its effects in order.
*/
export const busSummary = (state: FxState, bus: BusName): string => {
  const effects = state[bus].slots
    .filter((slot) => !slot.bypass)
    .map((slot) => slot.effect)
  return effects.length === 0 ? 'empty' : effects.join(' → ')
}

// What the keys do. Pure, so the tests can drive the Rack without a screen.

export type Action =
  | { type: 'row'; step: number }
  | { type: 'knob'; step: number }
  | { type: 'turn'; steps: number; big: boolean }
  | { type: 'look'; step: number }
  | { type: 'lookAt'; index: number }
  | { type: 'toggle' }
  | { type: 'solo' }
  | { type: 'reset' }
  | { type: 'learn' }
  | { type: 'tempo'; step: number }
  | { type: 'tap' }
  | { type: 'bringBack' }
  | { type: 'panic' }
  | { type: 'help' }
  | { type: 'suspend' }
  | { type: 'quit' }

/**
A key as Ink's `useInput` gives it. Tests can leave out what they don't
press.
*/
export type Pressed = Partial<Key>

const NOTHING_PRESSED: Key = {
  upArrow: false,
  downArrow: false,
  leftArrow: false,
  rightArrow: false,
  pageDown: false,
  pageUp: false,
  home: false,
  end: false,
  return: false,
  escape: false,
  ctrl: false,
  shift: false,
  tab: false,
  backspace: false,
  delete: false,
  meta: false,
  super: false,
  hyper: false,
  capsLock: false,
  numLock: false,
}

/**
What a shared action does in tFx. The tempo keys step by 5 with Shift, on
whatever key the `keys` setting put them.
*/
const sharedActionOf = (
  action: SharedAction,
  shift: boolean
): Action | undefined => {
  switch (action) {
    case 'tempoDown':
    case 'tempoUp': {
      const step = shift ? 5 : 1
      return { type: 'tempo', step: action === 'tempoDown' ? -step : step }
    }

    case 'tapTempo': {
      return { type: 'tap' }
    }

    case 'bringBack': {
      return { type: 'bringBack' }
    }

    case 'silence': {
      return { type: 'panic' }
    }

    case 'help': {
      return { type: 'help' }
    }

    case 'suspend': {
      return { type: 'suspend' }
    }

    case 'quit': {
      return { type: 'quit' }
    }

    // FX_KEYS has none of these.
    case 'record':
    case 'playStop':
    case 'takeBackNote':
    case 'takeBackLayer':
    case 'clear':
    case 'click':
    case 'quantize':
    case 'snapLoop':
    case 'exportMidi':
    case 'sampleSets': {
      return undefined
    }
  }
}

/**
The actions a held key repeats, in a kitty terminal as in any other: moving
the cursor, picking a knob, turning it and the tempo, so holding sweeps.
Everything else acts once per press, so holding M or ? doesn't flicker.
*/
const REPEATS = new Set<Action['type']>(['row', 'knob', 'turn', 'tempo'])

/**
What a key does. In kitty terminals (Ghostty, WezTerm, kitty) a key also
reports its repeats and its release: a release does nothing, and a repeat
only what `REPEATS` lists.
*/
export const actionFor = (
  input: string,
  pressed: Pressed
): Action | undefined => {
  const key = { ...NOTHING_PRESSED, ...pressed }
  if (key.eventType === 'release') {
    return undefined
  }

  const action = pressAction(input, key)
  return action !== undefined &&
    key.eventType === 'repeat' &&
    !REPEATS.has(action.type)
    ? undefined
    : action
}

const pressAction = (input: string, key: Key): Action | undefined => {
  // The shared keys first, from FX_KEYS as the keys setting left it, so Esc,
  // Ctrl+Y, Ctrl+Z, Ctrl+C, help and the tempo keys are where the user put
  // them. The setting can't put one on any of tFx's own keys below.
  const press = normalizeKey(input, key, { keepDelete: true })
  const shared = sharedAction(FX_KEYS, press)
  if (shared !== undefined) {
    return sharedActionOf(shared, press.shift)
  }

  if (key.ctrl) {
    return undefined
  }

  if (key.upArrow || key.downArrow) {
    return { type: 'row', step: key.upArrow ? -1 : 1 }
  }

  if (key.leftArrow || key.rightArrow) {
    return {
      type: 'turn',
      steps: key.leftArrow ? -1 : 1,
      big: key.shift,
    }
  }

  // Tab picks the next knob, Shift+Tab the previous, as in tBand and tSynth.
  if (key.tab) {
    return { type: 'knob', step: key.shift ? -1 : 1 }
  }

  const digit = /^[1-9]$/v.test(input) ? Number(input) : 0
  if (digit > 0 && digit <= LOOKS.length) {
    return { type: 'lookAt', index: digit - 1 }
  }

  switch (input) {
    case '[':
    case ']': {
      return { type: 'turn', steps: input === '[' ? -1 : 1, big: false }
    }

    case '{':
    case '}': {
      return { type: 'turn', steps: input === '{' ? -1 : 1, big: true }
    }

    case ',':
    case '.': {
      return { type: 'look', step: input === ',' ? -1 : 1 }
    }

    // Space is unbound: in every other app it plays and stops.
    case 'm':
    case 'M': {
      return { type: 'toggle' }
    }

    case 's':
    case 'S': {
      return { type: 'solo' }
    }

    // Shift+R and Caps Lock give R, which the help and readme show.
    case 'r':
    case 'R': {
      return { type: 'reset' }
    }

    case 'l':
    case 'L': {
      return { type: 'learn' }
    }

    default: {
      return undefined
    }
  }
}

/**
Where the cursor is. It follows its row by `rowKey`, so an app joining or
leaving above it doesn't move it to another row. `rowIndex` is where that
row last was, for when it goes: the cursor then lands on the row that took
its place.
*/
export type RackState = {
  state: FxState
  row: string
  rowIndex: number
  knob: number
  /**
  The app playing by itself, and which were muted before it did.
  */
  solo?: { readonly name: string; readonly muted: ReadonlySet<string> }
}

export const startRack = (state: FxState, rows: readonly Row[]): RackState => ({
  state,
  row: rows[0] ? rowKey(rows[0]) : '',
  rowIndex: 0,
  knob: 0,
})

/**
The index of the cursor's row in `rows` as they are now.
*/
export const cursorIndex = (rack: RackState, rows: readonly Row[]): number => {
  const found = rows.findIndex((row) => rowKey(row) === rack.row)
  return found === -1
    ? Math.max(0, Math.min(rack.rowIndex, rows.length - 1))
    : found
}

const withMutes = (
  state: FxState,
  apps: readonly string[],
  isMuted: (name: string) => boolean
): FxState => {
  let next = state
  for (const name of apps) {
    next = withStrip(next, name, { muted: isMuted(name) })
  }

  return next
}

/**
The sound as it is without the solo: what is kept for the next time.
*/
export const withoutSolo = ({
  state,
  solo,
}: Pick<RackState, 'state' | 'solo'>): FxState =>
  solo === undefined
    ? state
    : withMutes(state, Object.keys(state.strips), (name) =>
        solo.muted.has(name)
      )

/**
The Rack with the solo over, and the mutes as they were before it.
*/
export const endSolo = (rack: RackState): RackState => {
  const { solo: _solo, ...rest } = rack
  return { ...rest, state: withoutSolo(rack) }
}

/**
An app that joined while another plays by itself is quiet too, until the solo
ends.
*/
export const quietForSolo = (rack: RackState, name: string): RackState =>
  rack.solo === undefined || rack.solo.name === name
    ? rack
    : { ...rack, state: withStrip(rack.state, name, { muted: true }) }

/**
S on an app: every other one goes quiet. On the one playing by itself, the
mutes go back to what they were, and on another the solo moves there.
*/
const soloRow = (
  rack: RackState,
  rows: readonly Row[],
  name: string
): RackState => {
  const apps = rows.flatMap((row) => (row.kind === 'strip' ? row.name : []))
  const { solo } = rack
  if (solo?.name === name) {
    return endSolo(rack)
  }

  return {
    ...rack,
    solo: {
      name,
      muted:
        solo?.muted ??
        new Set(apps.filter((each) => stripOf(rack.state, each).muted)),
    },
    state: withMutes(rack.state, apps, (each) => each !== name),
  }
}

/**
The cursor on the row at `index`.
*/
const onRow = (
  rack: RackState,
  rows: readonly Row[],
  index: number
): RackState => {
  const row = rows[index]
  return row ? { ...rack, row: rowKey(row), rowIndex: index } : rack
}

/**
The cursor's row and knob, kept on the rows as they are now: where its row
has gone, the row that took its place.
*/
export const settleCursor = (
  rack: RackState,
  rows: readonly Row[]
): RackState => {
  const index = cursorIndex(rack, rows)
  const row = rows[index]
  if (!row) {
    return rack
  }

  const key = rowKey(row)
  const knobs = rowKnobs(rack.state, row).length
  const knob = Math.max(0, Math.min(rack.knob, knobs - 1))
  return key === rack.row && index === rack.rowIndex && knob === rack.knob
    ? rack
    : { ...rack, row: key, rowIndex: index, knob }
}

/**
The Rack after an action that changes the sound or the cursor. Tempo, tap,
bring back, learn, panic, help, suspend and quit are the app's to handle.
*/
export const applyAction = (
  rack: RackState,
  rows: readonly Row[],
  action: Action
): RackState => {
  const row = cursorIndex(rack, rows)
  const current = rows[row]
  const knobs = current ? rowKnobs(rack.state, current) : []
  const knob = Math.max(0, Math.min(rack.knob, knobs.length - 1))
  switch (action.type) {
    case 'row': {
      const next = Math.min(rows.length - 1, Math.max(0, row + action.step))
      return next === row
        ? onRow(rack, rows, row)
        : { ...onRow(rack, rows, next), knob: 0 }
    }

    // Tab goes on round the row's knobs, page after page, and back to the
    // first.
    case 'knob': {
      return {
        ...onRow(rack, rows, row),
        knob:
          knobs.length === 0
            ? 0
            : (knob + action.step + knobs.length * 4) % knobs.length,
      }
    }

    case 'turn': {
      const picked = knobs[knob]
      return picked
        ? { ...rack, state: turn(rack.state, picked, action.steps, action.big) }
        : rack
    }

    case 'look': {
      return { ...rack, state: stepLook(rack.state, action.step) }
    }

    case 'lookAt': {
      return { ...rack, state: lookAt(rack.state, action.index) }
    }

    case 'toggle': {
      if (current === undefined) {
        return rack
      }

      const state = toggleRow(rack.state, current)
      if (current.kind === 'bus') {
        return { ...rack, state }
      }

      // A mute set by hand ends the solo, with the mutes as they are now.
      const { solo: _solo, ...rest } = rack
      return { ...rest, state }
    }

    case 'solo': {
      return current?.kind === 'strip'
        ? soloRow(rack, rows, current.name)
        : rack
    }

    case 'reset': {
      return { ...rack, state: stepLook(rack.state, 0) }
    }

    case 'tempo': {
      return {
        ...rack,
        state: {
          ...rack.state,
          tempo: clampTempo(rack.state.tempo + action.step),
        },
      }
    }

    case 'tap':
    case 'learn':
    case 'bringBack':
    case 'panic':
    case 'help':
    case 'suspend':
    case 'quit': {
      return rack
    }
  }
}
