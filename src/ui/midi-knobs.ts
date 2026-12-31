import { EFFECT_PARAMS, isEffectKind } from '@gfargo/tsoundkit/fx'
import { midiDeviceName } from '@gfargo/tsoundkit/midi-input'
import {
  BUSES,
  busKnobs,
  type BusName,
  clamp01,
  type FxState,
  type FxValue,
  inOctaves,
  paramLabel,
  paramValue,
  stripOf,
  withParam,
  withReturn,
  withStrip,
} from '../engine/state.js'
import { BUS_NAMES, type Knob, knobReading } from './rack.js'

/**
MIDI learn: which knob or slider of a MIDI controller moves which of tFx's
settings, and how one moves it. Pure, so the tests can turn knobs without a
controller.
*/

/**
A knob or slider: the device by name, its channel, 1 to 16 as controllers
number them, and the number of its control change.
*/
export type Control = {
  readonly device: string
  readonly channel: number
  readonly controller: number
}

/**
In place of a control: the setting was cleared, so no control starts on it.
*/
export const NO_KNOB = 'none'

/**
What the user put on each setting, by the setting's id: `level.drums`,
`send.drums.space`,
`space.return` or `echo.delay.feedback`. A setting is named by its effect,
not by its place in the chain, so a control keeps its setting from look to
look. The ones a known device starts with are in midi-defaults.ts.
*/
export type MidiKnobs = Readonly<Record<string, Control | typeof NO_KNOB>>

export const sameControl = (
  a: Control | typeof NO_KNOB | undefined,
  b: Control
): boolean =>
  a !== undefined &&
  a !== NO_KNOB &&
  a.device === b.device &&
  a.channel === b.channel &&
  a.controller === b.controller

/**
A setting's id. The second of the same effect on a bus is `reverb#2`.
*/
export const settingId = (state: FxState, knob: Knob): string => {
  switch (knob.kind) {
    case 'send': {
      if (knob.which === 'volume') {
        return `level.${knob.strip}`
      }

      return `send.${knob.strip}.${knob.which === 'sendA' ? 'space' : 'echo'}`
    }

    case 'return': {
      return `${knob.bus}.return`
    }

    case 'param': {
      const { slots } = state[knob.bus]
      const effect = slots[knob.slot]?.effect ?? ''
      const nth = slots
        .slice(0, knob.slot + 1)
        .filter((slot) => slot.effect === effect).length
      return `${knob.bus}.${effect}${nth > 1 ? `#${nth}` : ''}.${knob.param.key}`
    }
  }
}

const SEND = /^send\.(?<strip>[^.]+)\.(?<bus>space|echo)$/v
const LEVEL = /^level\.(?<strip>[^.]+)$/v
const RETURN = /^(?<bus>space|echo)\.return$/v
const PARAM =
  /^(?<bus>space|echo|master)\.(?<effect>[a-z]+)(?:#(?<nth>[2-9]))?\.(?<key>\w+)$/v

/**
A setting's name in words, from its id alone, so one the look doesn't have
can be named too. Undefined for an id that isn't one of tFx's settings.
*/
export const settingName = (id: string): string | undefined => {
  const send = SEND.exec(id)?.groups
  if (send) {
    return `${send['strip']} to ${BUS_NAMES[send['bus'] as BusName]}`
  }

  const level = LEVEL.exec(id)?.groups
  if (level) {
    return `${level['strip']} volume`
  }

  const back = RETURN.exec(id)?.groups
  if (back) {
    return `${BUS_NAMES[back['bus'] as BusName]} return`
  }

  const { bus, effect, nth, key } = PARAM.exec(id)?.groups ?? {}
  const param = isEffectKind(effect)
    ? EFFECT_PARAMS[effect].find((each) => each.key === key)
    : undefined
  return param === undefined
    ? undefined
    : `${BUS_NAMES[bus as BusName]} ${effect}${nth === undefined ? '' : ` ${nth}`} ${paramLabel(param)}`
}

/**
The knob an id names, or undefined where there's nothing to turn now: the
app isn't sending, or the look has no such effect.
*/
export const findKnob = (
  state: FxState,
  id: string,
  joined: readonly string[]
): Knob | undefined => {
  const send = SEND.exec(id)?.groups
  if (send) {
    const strip = send['strip']!
    return joined.includes(strip)
      ? {
          kind: 'send',
          strip,
          which: send['bus'] === 'space' ? 'sendA' : 'sendB',
          label: '',
        }
      : undefined
  }

  const strip = LEVEL.exec(id)?.groups?.['strip']
  if (strip !== undefined) {
    return joined.includes(strip) && stripOf(state, strip).volume !== undefined
      ? { kind: 'send', strip, which: 'volume', label: '' }
      : undefined
  }

  const bus = BUSES.find((each) => id.startsWith(`${each}.`))
  return bus === undefined
    ? undefined
    : busKnobs(state, bus).find((knob) => settingId(state, knob) === id)
}

/**
A setting's value now.
*/
const knobValue = (state: FxState, knob: Knob): FxValue => {
  switch (knob.kind) {
    case 'send': {
      return stripOf(state, knob.strip)[knob.which] ?? 1
    }

    case 'return': {
      return state.returns[knob.bus]
    }

    case 'param': {
      return paramValue(state, knob.bus, knob.slot, knob.param)
    }
  }
}

/**
What a control at `value`, 0 to 127, sets a knob to: its whole travel is the
setting's own range, on the setting's own curve and in its own steps. A
choice goes through its choices, spread evenly from end to end, and a send or
return goes in whole percents.
*/
export const valueAt = (knob: Knob, value: number): FxValue => {
  const position = clamp01(value / 127)
  if (knob.kind !== 'param') {
    return Math.round(position * 100) / 100
  }

  const { param } = knob
  if (param.kind === 'choice') {
    return param.choices[Math.round(position * (param.choices.length - 1))]!
  }

  // The ends exactly, whatever the steps between them.
  if (position === 0 || position === 1) {
    return position === 0 ? param.min : param.max
  }

  if (inOctaves(param)) {
    return param.min * (param.max / param.min) ** position
  }

  const raw = param.min + position * (param.max - param.min)
  // A log setting's step is a share of the knob, not of its value.
  if (param.curve === 'log') {
    return Math.round(raw)
  }

  const stepped = Number((Math.round(raw / param.step) * param.step).toFixed(4))
  return Math.min(param.max, Math.max(param.min, stepped))
}

const withValue = (state: FxState, knob: Knob, value: FxValue): FxState => {
  switch (knob.kind) {
    case 'send': {
      return withStrip(state, knob.strip, { [knob.which]: Number(value) })
    }

    case 'return': {
      return withReturn(state, knob.bus, Number(value))
    }

    case 'param': {
      return withParam(
        state,
        { bus: knob.bus, slot: knob.slot, key: knob.param.key },
        value
      )
    }
  }
}

/**
What is known of a control: where it last was, 0 to 127, and the setting it
last moved, by its id, with the value it gave it.
*/
export type Grip = {
  readonly at: number
  readonly on?: { readonly id: string; readonly value: FxValue }
}

/**
How near a control has to come to a setting to take it over, in its 127
steps.
*/
const NEAR = 2

/**
Move a setting with its control, through the places it has been, 0 to 127. A
control is seldom where the setting is: the setting may have come from a
look, the keys or the last time tFx ran. Following it at once would make the
sound jump, so the control does nothing (`waiting`) until it reaches the
setting or passes it, and from then on moves it, until something else changes
the setting. A setting with two choices follows at once, so the first press of
a button turns it on.
*/
export const moveKnob = (
  start: FxState,
  knob: Knob,
  values: readonly number[],
  before?: Grip
): { state: FxState; grip: Grip | undefined; waiting: boolean } => {
  const id = settingId(start, knob)
  const isSwitch =
    knob.kind === 'param' &&
    knob.param.kind === 'choice' &&
    knob.param.choices.length === 2
  let state = start
  let grip = before
  let waiting = false
  for (const value of values) {
    const now = knobValue(state, knob)
    const next = valueAt(knob, value)
    const setting = knobReading(state, knob).position * 127
    const isHeld = grip?.on?.id === id && grip.on.value === now
    const passed =
      grip !== undefined && (grip.at - setting) * (value - setting) < 0
    waiting = !(
      isSwitch ||
      passed ||
      next === now ||
      isHeld ||
      Math.abs(value - setting) <= NEAR
    )
    grip = waiting ? { at: value } : { at: value, on: { id, value: next } }
    if (!waiting) {
      state = withValue(state, knob, next)
    }
  }

  return { state, grip, waiting }
}

/**
Which way to turn a control that is waiting for its setting.
*/
export const wayToTurn = (
  state: FxState,
  knob: Knob,
  value: number
): 'up' | 'down' =>
  value < knobReading(state, knob).position * 127 ? 'up' : 'down'

/**
The assignments with `control` on the setting `id`. A control moves one
setting, so it leaves the one it had, and a setting has one control.
*/
export const assign = (
  knobs: MidiKnobs,
  id: string,
  control: Control
): MidiKnobs => ({
  ...Object.fromEntries(
    Object.entries(knobs).filter(([, each]) => !sameControl(each, control))
  ),
  [id]: control,
})

/**
The assignments with no control on the setting `id`, nor one that would start
on it.
*/
export const unassign = (knobs: MidiKnobs, id: string): MidiKnobs => ({
  ...knobs,
  [id]: NO_KNOB,
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isWhole = (value: unknown, min: number, max: number): value is number =>
  Number.isSafeInteger(value) && Number(value) >= min && Number(value) <= max

/**
Read the `midiKnobs` setting. Entries that can't be used are left out, each
with its own problem, and the rest are kept. A device goes by the name tSoundKit
gives it now, which for a known one is shorter than it was before 0.34.
*/
export const readMidiKnobs = (
  value: Readonly<Record<string, unknown>> = {}
): { knobs: MidiKnobs; problems: string[] } => {
  const knobs: Record<string, Control | typeof NO_KNOB> = {}
  const problems: string[] = []
  for (const [id, entry] of Object.entries(value)) {
    if (settingName(id) === undefined) {
      problems.push(
        `"midiKnobs" names "${id}", which isn't one of tFx's settings, so it was skipped`
      )
      continue
    }

    if (entry === NO_KNOB) {
      knobs[id] = NO_KNOB
      continue
    }

    const { device, channel, controller } = isRecord(entry) ? entry : {}
    if (
      typeof device !== 'string' ||
      !isWhole(channel, 1, 16) ||
      !isWhole(controller, 0, 127)
    ) {
      problems.push(
        `"${id}" in "midiKnobs" must have a device name, a channel from 1 to 16 and a controller from 0 to 127, or be "none", so it was skipped`
      )
      continue
    }

    knobs[id] = { device: midiDeviceName(device), channel, controller }
  }

  return { knobs, problems }
}

/**
A control in one string, to look things up by.
*/
export const controlKey = ({ device, channel, controller }: Control): string =>
  `${channel} ${controller} ${device}`

/**
How often, in ms, the controls' moves are passed on. A knob sends a message
for each of its steps, up to hundreds a second, and each move draws the
screen and sends the whole sound to the engine.
*/
export const MOVE_MS = 30

/**
A control and the places it has been since its last move was passed on, 0 to
127, the latest last.
*/
export type ControlMove = {
  readonly control: Control
  readonly values: readonly number[]
}

/**
Passes on the first move at once, then at most one batch every `MOVE_MS`. A
batch has every place each control has been, so one that swings past its
setting and back is still seen to reach it.
*/
export class ControlMoves {
  private moves = new Map<string, { control: Control; values: number[] }>()
  private timer: NodeJS.Timeout | undefined

  constructor(
    private readonly onMoves: (moves: Iterable<ControlMove>) => void,
    private readonly ms = MOVE_MS
  ) {}

  add(control: Control, value: number): void {
    const key = controlKey(control)
    const move = this.moves.get(key) ?? { control, values: [] }
    move.values.push(value)
    this.moves.set(key, move)
    if (this.timer === undefined) {
      this.pass()
    }
  }

  /**
  Drop the moves not passed on yet.
  */
  clear(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    this.moves.clear()
  }

  private pass(): void {
    const { moves } = this
    this.moves = new Map()
    this.timer = setTimeout(() => {
      this.timer = undefined
      if (this.moves.size > 0) {
        this.pass()
      }
    }, this.ms)
    this.onMoves(moves.values())
  }
}
