import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import process from 'node:process'
import { loadSavedFile } from '@gfargo/tsoundkit/autosave'
import {
  CHAIN_VERSION,
  EFFECT_PARAMS,
  type ChainSpec,
  type FxNumberParam,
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

export type { FxValue } from '@gfargo/tsoundkit/fx'

export type BusName = 'space' | 'echo' | 'master'
export const BUSES: readonly BusName[] = ['space', 'echo', 'master']

export type Strip = {
  /**
  How much goes to Space and to Echo, 0 to 1.
  */
  sendA: number
  sendB: number
  muted: boolean
  /**
  The app's own volume, 0 to 1, once it has said what it is. It isn't saved:
  the app has it. Without it a mute only cuts what the app sends.
  */
  volume?: number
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

/**
The look tFx opens on until another is picked: it leaves the sound alone.
*/
export const FIRST_LOOK = 'Dry'

/**
The one for the demo band and for rendering a file, which are there to hear
the effects.
*/
export const SHOW_LOOK = 'Dub'

export const initialState = (lookName = FIRST_LOOK): FxState =>
  fromLook(findLook(lookName) ?? LOOKS[0]!)

/**
What the line under the looks says of this one. On an untouched Dry it says
how to hear something.
*/
export const lookText = ({ look, edited }: FxState): string =>
  look === FIRST_LOOK && !edited
    ? `no effects yet: 2–${LOOKS.length} pick a look, or turn up a send`
    : (findLook(look)?.description ?? '')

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

/**
A strip with some of its settings changed. A send that moves marks the look
edited; a mute or a volume doesn't, since those are mixing choices apart from
the look (R keeps them). Nothing that stays as it was, such as a knob already at its
end, counts as an edit.
*/
export const withStrip = (
  state: FxState,
  name: string,
  change: Partial<Strip>
): FxState => {
  const before = stripOf(state, name)
  const strip = { ...before, ...change }
  strip.sendA = clamp01(strip.sendA)
  strip.sendB = clamp01(strip.sendB)
  if (strip.volume !== undefined) {
    strip.volume = clamp01(strip.volume)
  }

  const sendsMoved =
    strip.sendA !== before.sendA || strip.sendB !== before.sendB
  if (
    !sendsMoved &&
    strip.muted === before.muted &&
    strip.volume === before.volume
  ) {
    return state
  }

  return {
    ...state,
    edited: state.edited || sendsMoved,
    strips: { ...state.strips, [name]: strip },
  }
}

/**
A strip whose app isn't known to say how loud it is, as when it just joined.
*/
export const withoutVolume = (state: FxState, name: string): FxState => {
  const { volume, ...strip } = stripOf(state, name)
  return volume === undefined
    ? state
    : { ...state, strips: { ...state.strips, [name]: strip } }
}

/**
Make sure a strip that just joined is remembered, without counting that as
an edit.
*/
export const rememberStrip = (state: FxState, name: string): FxState =>
  Object.hasOwn(state.strips, name)
    ? state
    : { ...state, strips: { ...state.strips, [name]: stripOf(state, name) } }

/**
Whether anything was changed since `start`. Apps that only joined don't
count, nor do the volumes, which the apps keep, nor does the tempo with `tempo` false, as when the shared beat sets it.
*/
export const isChanged = (
  state: FxState,
  start: FxState,
  { tempo = true }: { tempo?: boolean } = {}
): boolean => {
  const joined = Object.keys(state.strips)
  let expected = start
  let now = state
  for (const name of joined) {
    expected = withoutVolume(rememberStrip(expected, name), name)
    now = withoutVolume(now, name)
  }

  return !isDeepStrictEqual(
    { ...now, tempo: tempo ? state.tempo : start.tempo },
    expected
  )
}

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

/**
The settings each effect shows first, in this order. The rest of its
settings follow, so every one can be reached.
*/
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
  // The delay's own time, used when it isn't set in beats.
  time: 'time in ms',
  pingpong: 'ping-pong',
  feedback: 'feedback',
  threshold: 'threshold',
  resonance: 'resonance',
  cutoff: 'cutoff',
}

/**
A setting's name on its knob.
*/
export const paramLabel = (param: FxParam): string =>
  LABELS[param.key] ?? param.label

/**
The knobs on a bus's row: its return level, then every setting of each
effect on it, the main ones first. `limit` keeps only the first few.
*/
export const busKnobs = (
  state: FxState,
  bus: BusName,
  limit = Infinity
): BusKnob[] => {
  const knobs: BusKnob[] =
    bus === 'master' ? [] : [{ kind: 'return', bus, label: 'return' }]
  const spec = state[bus]
  for (const [slot, { effect }] of spec.slots.entries()) {
    const params = EFFECT_PARAMS[effect]
    const first = PREFERRED[effect] ?? []
    const ordered = [
      ...first.flatMap((key) => params.filter((each) => each.key === key)),
      ...params.filter((each) => !first.includes(each.key)),
    ]
    for (const param of ordered) {
      if (knobs.length < limit) {
        knobs.push({
          kind: 'param',
          bus,
          slot,
          param,
          label: paramLabel(param),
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
  if (!target || target.params?.[key] === value) {
    return state
  }

  target.params = { ...target.params, [key]: value }
  return { ...state, edited: true, [bus]: spec }
}

export const withReturn = (
  state: FxState,
  bus: 'space' | 'echo',
  level: number
): FxState => {
  const value = clamp01(level)
  return value === state.returns[bus]
    ? state
    : { ...state, edited: true, returns: { ...state.returns, [bus]: value } }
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
    return withReturn(
      state,
      knob.bus,
      state.returns[knob.bus] + steps * (big ? 0.1 : 0.02)
    )
  }

  const { param, bus, slot } = knob
  const current = paramValue(state, bus, slot, param)
  let next: FxValue
  if (param.kind === 'choice') {
    const index = Math.max(0, param.choices.indexOf(String(current)))
    next =
      param.choices[
        Math.min(
          param.choices.length - 1,
          Math.max(0, index + Math.sign(steps))
        )
      ]!
  } else {
    next = stepParam(param, current, steps, big)
  }

  // A knob already at its end changes nothing, and isn't an edit.
  return next === current
    ? state
    : withParam(state, { bus, slot, key: param.key }, next)
}

/**
Whether a setting's knob goes evenly in octaves. One that starts at 0, as the
reverb's pre-delay does, can't: no number of octaves reaches 0.
*/
export const inOctaves = (param: FxNumberParam): boolean =>
  param.curve === 'log' && param.min > 0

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
  const position = inOctaves(param)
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
Saved state read back, or why it couldn't be: `unreadable` for a file that
isn't tFx's state, `newer` for one a newer tFx wrote.
*/
export type ReadState =
  | { state: FxState; problem?: undefined }
  | { state: FxState; problem: 'unreadable' | 'newer' }

/**
Read saved state, keeping what is usable and starting the rest from the
look. Anything unreadable gives the starting state, and says so.
*/
export const readState = (text: string, fallback: FxState): ReadState => {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { state: fallback, problem: 'unreadable' }
  }

  if (!isRecord(raw) || typeof raw['version'] !== 'number') {
    return { state: fallback, problem: 'unreadable' }
  }

  if (raw['version'] !== STATE_VERSION) {
    return {
      state: fallback,
      problem: raw['version'] > STATE_VERSION ? 'newer' : 'unreadable',
    }
  }

  return { state: stateFrom(raw, fallback) }
}

/**
Read saved state as `readState` does, without saying what went wrong.
*/
export const parseState = (text: string, fallback: FxState): FxState =>
  readState(text, fallback).state

const stateFrom = (
  raw: Record<string, unknown>,
  fallback: FxState
): FxState => {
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

/**
The saved state, or `fallback` when there is none. A file that can't be
read, or one from a newer tFx, is never saved over (`keep`); one that isn't
a tFx state file is copied aside first. `problem` says so, for the screen.
*/
export const loadStateFile = (
  file: string,
  fallback: FxState
): { state: FxState; keep: boolean; problem?: string; short?: string } => {
  const loaded = loadSavedFile(file, {
    parse(text) {
      const read = readState(text, fallback)
      if (read.problem !== undefined) {
        throw new Error("it isn't a tFx state file")
      }

      return read.state
    },
    fresh: () => fallback,
    newer: (text) => readState(text, fallback).problem === 'newer',
    what: 'sound',
    app: 'tFx',
  })
  return {
    state: loaded.value,
    keep: loaded.keep,
    ...(loaded.problem !== undefined && {
      problem: `${loaded.problem} Started from the ${fallback.look} look.`,
    }),
    ...(loaded.short !== undefined && { short: loaded.short }),
  }
}

export const loadState = (file: string, fallback: FxState): FxState =>
  loadStateFile(file, fallback).state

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
