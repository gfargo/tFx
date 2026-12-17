import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import {
  CHAIN_VERSION,
  EFFECT_PARAMS,
  type ChainSpec,
  type FxParam,
  type FxValue,
  LOOKS,
  type Look,
  parseChain,
  stepParam,
} from '@gfargo/tsoundkit/fx'
import { configDirectory } from '@gfargo/tsoundkit/settings'
import { MAX_SYNC_TEMPO, MIN_SYNC_TEMPO } from '@gfargo/tsoundkit/sync'

/**
Everything tFx remembers about the sound: the look it started from, the
three chains as they are now, how loud each return is, and what each app
sends, remembered by name so an app that quits and comes back gets its
sends back.
*/

export type BusName = 'space' | 'echo' | 'master'
export const BUSES: readonly BusName[] = ['space', 'echo', 'master']

export type Strip = {
  /**
  How much goes to Space and to Echo, 0 to 1.
  */
  sendA: number
  sendB: number
  muted: boolean
}

export type FxState = {
  look: string
  /**
  True once anything differs from the look.
  */
  edited: boolean
  space: ChainSpec
  echo: ChainSpec
  master: ChainSpec
  /**
  How loud each return bus comes back, 0 to 1.
  */
  returns: { space: number; echo: number }
  bypass: { space: boolean; echo: boolean; master: boolean }
  strips: Record<string, Strip>
  tempo: number
}

export const STATE_VERSION = 1
export const DEFAULT_TEMPO = 120
export const DEFAULT_RETURN = 0.8

export const clamp01 = (value: number): number =>
  Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0))

export const clampTempo = (tempo: number): number => {
  const whole = Math.round(Number.isFinite(tempo) ? tempo : DEFAULT_TEMPO)
  return Math.min(MAX_SYNC_TEMPO, Math.max(MIN_SYNC_TEMPO, whole))
}

const copy = (spec: ChainSpec): ChainSpec => structuredClone(spec)

export const findLook = (name: string): Look | undefined =>
  LOOKS.find((look) => look.name.toLowerCase() === name.trim().toLowerCase())

export const lookIndex = (name: string): number =>
  Math.max(
    0,
    LOOKS.findIndex((look) => look.name === name)
  )

/**
The state a look starts with. Every strip's sends go to the look's.
*/
export const fromLook = (look: Look, previous?: FxState): FxState => ({
  look: look.name,
  edited: false,
  space: copy(look.space),
  echo: copy(look.echo),
  master: copy(look.master),
  returns: { space: DEFAULT_RETURN, echo: DEFAULT_RETURN },
  bypass: { space: false, echo: false, master: false },
  strips: Object.fromEntries(
    Object.entries(previous?.strips ?? {}).map(([name, strip]) => [
      name,
      { ...strip, sendA: look.sendA, sendB: look.sendB },
    ])
  ),
  tempo: previous?.tempo ?? DEFAULT_TEMPO,
})

export const initialState = (lookName = 'Dub'): FxState =>
  fromLook(findLook(lookName) ?? LOOKS[0]!)

/**
Step to the next or previous look, round and round.
*/
export const stepLook = (state: FxState, step: number): FxState => {
  const index = lookIndex(state.look)
  const next = LOOKS[(index + step + LOOKS.length * 4) % LOOKS.length]!
  return fromLook(next, state)
}

export const lookAt = (state: FxState, index: number): FxState => {
  const look = LOOKS[index]
  return look ? fromLook(look, state) : state
}

/**
A strip's settings, the look's sends for one not seen before.
*/
export const stripOf = (state: FxState, name: string): Strip =>
  state.strips[name] ?? {
    sendA: findLook(state.look)?.sendA ?? 0,
    sendB: findLook(state.look)?.sendB ?? 0,
    muted: false,
  }

export const withStrip = (
  state: FxState,
  name: string,
  change: Partial<Strip>
): FxState => {
  const strip = { ...stripOf(state, name), ...change }
  strip.sendA = clamp01(strip.sendA)
  strip.sendB = clamp01(strip.sendB)
  return {
    ...state,
    edited: true,
    strips: { ...state.strips, [name]: strip },
  }
}

/**
Make sure a strip that just joined is remembered, without counting that as
an edit.
*/
export const rememberStrip = (state: FxState, name: string): FxState =>
  Object.hasOwn(state.strips, name)
    ? state
    : { ...state, strips: { ...state.strips, [name]: stripOf(state, name) } }

// The knobs a bus row shows: which slot and setting each turns.

export type BusKnob =
  | { kind: 'return'; bus: 'space' | 'echo'; label: string }
  | {
      kind: 'param'
      bus: BusName
      slot: number
      param: FxParam
      label: string
    }

const PREFERRED: Record<string, readonly string[]> = {
  reverb: ['size', 'decay', 'tone', 'predelay'],
  delay: ['sync', 'feedback', 'wobble', 'tone'],
  filter: ['cutoff', 'resonance'],
  drive: ['amount'],
  compressor: ['threshold', 'ratio'],
  eq: ['low', 'mid', 'high'],
  crush: ['bits', 'mix'],
  duck: ['depth'],
}

const LABELS: Record<string, string> = {
  predelay: 'pre-delay',
  sync: 'time',
  feedback: 'feedback',
  threshold: 'threshold',
  resonance: 'resonance',
  cutoff: 'cutoff',
}

/**
The knobs on a bus's row: its return level, then the main settings of the
effects on it, at most `limit` in all.
*/
export const busKnobs = (
  state: FxState,
  bus: BusName,
  limit = 4
): BusKnob[] => {
  const knobs: BusKnob[] =
    bus === 'master' ? [] : [{ kind: 'return', bus, label: 'return' }]
  const spec = state[bus]
  for (const [slot, { effect }] of spec.slots.entries()) {
    for (const key of PREFERRED[effect] ?? []) {
      const param = EFFECT_PARAMS[effect].find((each) => each.key === key)
      if (param && knobs.length < limit) {
        knobs.push({
          kind: 'param',
          bus,
          slot,
          param,
          label: LABELS[key] ?? param.label,
        })
      }
    }
  }

  return knobs
}

/**
A setting as it is now: the slot's own value or the effect's default.
*/
export const paramValue = (
  state: FxState,
  bus: BusName,
  slot: number,
  param: FxParam
): FxValue => state[bus].slots[slot]?.params?.[param.key] ?? param.default

export const withParam = (
  state: FxState,
  { bus, slot, key }: { bus: BusName; slot: number; key: string },
  value: FxValue
): FxState => {
  const spec = copy(state[bus])
  const target = spec.slots[slot]
  if (!target) {
    return state
  }

  target.params = { ...target.params, [key]: value }
  return { ...state, edited: true, [bus]: spec }
}

/**
Turn a bus knob by `steps` (negative to turn down), Shift-sized when `big`.
A choice moves to the next one and stops at the ends; a number moves by its
own step size.
*/
export const turnKnob = (
  state: FxState,
  knob: BusKnob,
  steps: number,
  big = false
): FxState => {
  if (knob.kind === 'return') {
    return {
      ...state,
      edited: true,
      returns: {
        ...state.returns,
        [knob.bus]: clamp01(
          state.returns[knob.bus] + steps * (big ? 0.1 : 0.02)
        ),
      },
    }
  }

  const { param, bus, slot } = knob
  const current = paramValue(state, bus, slot, param)
  if (param.kind === 'choice') {
    const index = Math.max(0, param.choices.indexOf(String(current)))
    const next = Math.min(
      param.choices.length - 1,
      Math.max(0, index + Math.sign(steps))
    )
    return withParam(state, { bus, slot, key: param.key }, param.choices[next]!)
  }

  return withParam(
    state,
    { bus, slot, key: param.key },
    stepParam(param, current, steps, big)
  )
}

/**
Where a setting sits between its ends, 0 to 1, on its own curve.
*/
export const knobPosition = (param: FxParam, value: FxValue): number => {
  if (param.kind === 'choice') {
    return param.choices.length <= 1
      ? 0
      : Math.max(0, param.choices.indexOf(String(value))) /
          (param.choices.length - 1)
  }

  const v = Number(value)
  const position =
    param.curve === 'log'
      ? Math.log(v / param.min) / Math.log(param.max / param.min)
      : (v - param.min) / (param.max - param.min)
  return clamp01(position)
}

/**
A setting in words: "2.5 s", "1/8.", "60%".
*/
export const valueText = (param: FxParam, value: FxValue): string =>
  param.kind === 'choice' ? String(value) : param.text(Number(value))

// Saving

export const statePath = (directory = configDirectory('tfx')): string =>
  path.join(directory, 'state.json')

export const serializeState = (state: FxState): string =>
  `${JSON.stringify({ version: STATE_VERSION, ...state }, undefined, 2)}\n`

const readChain = (value: unknown, fallback: ChainSpec): ChainSpec => {
  const { chain, problems } = parseChain(value)
  return problems.length === 0 && chain.version === CHAIN_VERSION
    ? chain
    : fallback
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
Read saved state, keeping what is usable and starting the rest from the
look. Anything unreadable gives the starting state.
*/
export const parseState = (text: string, fallback: FxState): FxState => {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return fallback
  }

  if (!isRecord(raw) || raw['version'] !== STATE_VERSION) {
    return fallback
  }

  const look = findLook(typeof raw['look'] === 'string' ? raw['look'] : '')
  const base = look ? fromLook(look, fallback) : fallback
  const returns = isRecord(raw['returns']) ? raw['returns'] : {}
  const bypass = isRecord(raw['bypass']) ? raw['bypass'] : {}
  const strips: Record<string, Strip> = {}
  if (isRecord(raw['strips'])) {
    for (const [name, value] of Object.entries(raw['strips']).slice(0, 64)) {
      if (isRecord(value) && /^[a-z][\w\-]{0,31}$/iv.test(name)) {
        strips[name] = {
          sendA: clamp01(Number(value['sendA'])),
          sendB: clamp01(Number(value['sendB'])),
          muted: value['muted'] === true,
        }
      }
    }
  }

  return {
    ...base,
    edited: raw['edited'] === true,
    space: readChain(raw['space'], base.space),
    echo: readChain(raw['echo'], base.echo),
    master: readChain(raw['master'], base.master),
    returns: {
      space: clamp01(Number(returns['space'] ?? DEFAULT_RETURN)),
      echo: clamp01(Number(returns['echo'] ?? DEFAULT_RETURN)),
    },
    bypass: {
      space: bypass['space'] === true,
      echo: bypass['echo'] === true,
      master: bypass['master'] === true,
    },
    strips,
    tempo: clampTempo(Number(raw['tempo'] ?? base.tempo)),
  }
}

export const loadState = (file: string, fallback: FxState): FxState => {
  try {
    return parseState(fs.readFileSync(file, 'utf8'), fallback)
  } catch {
    return fallback
  }
}

/**
Write the state, replacing the file in one step so a crash can't leave
half of it.
*/
export const saveState = (file: string, state: FxState): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temporary, serializeState(state))
  fs.renameSync(temporary, file)
}
