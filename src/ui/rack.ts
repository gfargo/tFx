import { LOOKS } from '@gfargo/tsoundkit/fx'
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
import { percent } from './theme.js'

/**
The Rack: one row for each app sending, then one for each bus. The row the
cursor is on shows its knobs underneath; Tab picks one and ← → turns it.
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
  which: 'sendA' | 'sendB'
  label: string
}

export type Knob = SendKnob | BusKnob

export const rowKnobs = (state: FxState, row: Row): Knob[] =>
  row.kind === 'strip'
    ? [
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
      const value = stripOf(state, knob.strip)[knob.which]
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
    const current = stripOf(state, knob.strip)[knob.which]
    return withStrip(state, knob.strip, {
      [knob.which]: clamp01(current + steps * (big ? 0.1 : 0.02)),
    })
  }

  return turnKnob(state, knob, steps, big)
}

/**
M on a row: mutes an app's sends, or bypasses a bus.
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
  | { type: 'reset' }
  | { type: 'tempo'; step: number }
  | { type: 'tap' }
  | { type: 'panic' }
  | { type: 'help' }
  | { type: 'suspend' }
  | { type: 'quit' }

export type Pressed = {
  upArrow?: boolean
  downArrow?: boolean
  leftArrow?: boolean
  rightArrow?: boolean
  escape?: boolean
  tab?: boolean
  ctrl?: boolean
  shift?: boolean
}

export const actionFor = (input: string, key: Pressed): Action | undefined => {
  if (key.ctrl) {
    if (input === 'c') {
      return { type: 'quit' }
    }

    return input === 'z' ? { type: 'suspend' } : undefined
  }

  if (key.upArrow === true || key.downArrow === true) {
    return { type: 'row', step: key.upArrow ? -1 : 1 }
  }

  if (key.leftArrow === true || key.rightArrow === true) {
    return {
      type: 'turn',
      steps: key.leftArrow ? -1 : 1,
      big: key.shift === true,
    }
  }

  // Tab picks the next knob, Shift+Tab the previous, as in tBand and tSynth.
  if (key.tab === true) {
    return { type: 'knob', step: key.shift ? -1 : 1 }
  }

  if (key.escape) {
    return { type: 'panic' }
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

    // Shift+R and Caps Lock give R, which the help and readme show.
    case 'r':
    case 'R': {
      return { type: 'reset' }
    }

    case '-':
    case '=': {
      return { type: 'tempo', step: input === '-' ? -1 : 1 }
    }

    case '_':
    case '+': {
      return { type: 'tempo', step: input === '_' ? -5 : 5 }
    }

    case '0': {
      return { type: 'tap' }
    }

    case '?':
    case '/': {
      return { type: 'help' }
    }

    default: {
      return undefined
    }
  }
}

export type RackState = {
  state: FxState
  row: number
  knob: number
}

/**
The Rack after an action that changes the sound or the cursor. Tempo, tap,
panic, help, suspend and quit are the app's to handle.
*/
export const applyAction = (
  rack: RackState,
  rows: readonly Row[],
  action: Action
): RackState => {
  const row = Math.min(rack.row, rows.length - 1)
  const current = rows[row]
  const knobs = current ? rowKnobs(rack.state, current) : []
  switch (action.type) {
    case 'row': {
      const next = Math.min(rows.length - 1, Math.max(0, row + action.step))
      return { ...rack, row: next, knob: 0 }
    }

    case 'knob': {
      return {
        ...rack,
        row,
        knob: Math.min(
          Math.max(0, knobs.length - 1),
          Math.max(0, rack.knob + action.step)
        ),
      }
    }

    case 'turn': {
      const knob = knobs[Math.min(rack.knob, knobs.length - 1)]
      return knob
        ? { ...rack, state: turn(rack.state, knob, action.steps, action.big) }
        : rack
    }

    case 'look': {
      return { ...rack, state: stepLook(rack.state, action.step) }
    }

    case 'lookAt': {
      return { ...rack, state: lookAt(rack.state, action.index) }
    }

    case 'toggle': {
      return current ? { ...rack, state: toggleRow(rack.state, current) } : rack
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
    case 'panic':
    case 'help':
    case 'suspend':
    case 'quit': {
      return rack
    }
  }
}
