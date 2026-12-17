import { useApp, useInput, useWindowSize } from 'ink'
import React, { useEffect, useRef, useState } from 'react'
import { LOOKS } from '@gfargo/tsoundkit/fx'
import { Box, Text } from '@gfargo/tsoundkit/ink'
import { splitKeys } from '@gfargo/tsoundkit/keys'
import { TapTempo } from '@gfargo/tsoundkit/tempo'
import {
  CannotSuspendError,
  noColor,
  suspendToShell,
} from '@gfargo/tsoundkit/terminal'
import type { FromEngine, Snapshot, ToEngine } from '../engine/engine.js'
import {
  clampTempo,
  findLook,
  type FxState,
  rememberStrip,
  stripOf,
} from '../engine/state.js'
import Help from './help.js'
import {
  type Action,
  actionFor,
  applyAction,
  BUS_NAMES,
  busSummary,
  isOff,
  knobReading,
  type RackState,
  rackRows,
  type Row,
  rowKey,
  rowKnobs,
} from './rack.js'
import { COLORS, levelBar, meterBar, percent } from './theme.js'

export const MIN_COLUMNS = 56
export const MIN_ROWS = 18

/**
The screen's side of the engine: messages to it, and a way to hear back.
*/
export type EngineLink = {
  send(message: ToEngine): void
  subscribe(listener: (message: FromEngine) => void): () => void
}

export type AppProps = {
  readonly initial: FxState
  readonly engine: EngineLink
  /**
  Called after every change to the sound, to save it.
  */
  readonly onState?: (state: FxState) => void
  /**
  A line to show at the start, such as a settings problem.
  */
  readonly notice?: string
  readonly sync?: boolean
  /**
  The demo band is playing alongside.
  */
  readonly demo?: boolean
}

type Sound =
  | { kind: 'starting' }
  | { kind: 'ready'; output: string; noPlayer: boolean }
  | { kind: 'failed'; reason: string }

const EMPTY: Snapshot = {
  strips: [],
  meters: { space: 0, echo: 0, master: 0 },
}

const NOTICE_SECONDS = 8
const LATE_SHOWS_MS = 4000

type LateTimes = Map<string, { count: number; at: number }>

/**
The apps with blocks that came too late to line up in the last few
seconds. Shown for a while after each one, so one hiccup doesn't stay on
the screen. `seen` keeps each app's count and when it last went up.
*/
export const lateNow = (
  seen: LateTimes,
  snapshot: Snapshot,
  now = Date.now()
): Set<string> => {
  const late = new Set<string>()
  for (const strip of snapshot.strips) {
    const before = seen.get(strip.name)
    if (before === undefined || strip.late > before.count) {
      seen.set(strip.name, {
        count: strip.late,
        at: before === undefined && strip.late === 0 ? 0 : now,
      })
    }

    if (now - (seen.get(strip.name)?.at ?? 0) < LATE_SHOWS_MS) {
      late.add(strip.name)
    }
  }

  return late
}

export default function App({
  initial,
  engine,
  onState,
  notice,
  sync = false,
  demo = false,
}: AppProps) {
  type Joined = { name: string; app: string }
  const { exit, suspendTerminal } = useApp()
  const { columns, rows: windowRows } = useWindowSize()
  const [rack, setRack] = useState<RackState>({
    state: initial,
    row: 0,
    knob: 0,
  })
  const [joined, setJoined] = useState<Joined[]>([])
  const [snapshot, setSnapshot] = useState<Snapshot>(EMPTY)
  const [sound, setSound] = useState<Sound>({ kind: 'starting' })
  const [syncStatus, setSyncStatus] = useState<string | undefined>(
    sync ? 'joining' : undefined
  )
  const [message, setMessage] = useState<string | undefined>(notice)
  const [showHelp, setShowHelp] = useState(false)
  const tapperRef = useRef(new TapTempo())
  // Tempo that came from another app over the sync link: applied here
  // without being sent back out.
  const fromLinkRef = useRef(false)
  const lateRef = useRef<LateTimes>(new Map())
  const [recentlyLate, setRecentlyLate] = useState<ReadonlySet<string>>(
    () => new Set()
  )

  useEffect(
    () =>
      engine.subscribe((event) => {
        switch (event.type) {
          case 'ready': {
            setSound({
              kind: 'ready',
              output: event.output,
              noPlayer: event.noPlayer,
            })
            if (event.problems.length > 0 && event.noPlayer) {
              setMessage(`Sound: ${event.problems.join('; ')}`)
            }

            break
          }

          case 'failed': {
            setSound({ kind: 'failed', reason: event.reason })
            break
          }

          case 'snapshot': {
            setSnapshot(event.snapshot)
            setRecentlyLate(lateNow(lateRef.current, event.snapshot))
            break
          }

          case 'join': {
            setJoined((list) => [
              ...list.filter((each) => each.name !== event.strip),
              { name: event.strip, app: event.app },
            ])
            setRack((current) => ({
              ...current,
              state: rememberStrip(current.state, event.strip),
            }))
            break
          }

          case 'leave': {
            setJoined((list) =>
              list.filter((each) => each.name !== event.strip)
            )
            break
          }

          case 'tempo': {
            fromLinkRef.current = true
            setRack((current) => ({
              ...current,
              state: { ...current.state, tempo: clampTempo(event.tempo) },
            }))
            break
          }

          case 'sync': {
            setSyncStatus(event.status)
            break
          }

          case 'notice':
          case 'problem': {
            setMessage(event.text)
            break
          }
        }
      }),
    [engine]
  )

  // Every change to the sound goes to the engine, and to be saved.
  const firstStateRef = useRef(true)
  const lastTempoRef = useRef(initial.tempo)
  useEffect(() => {
    engine.send({ type: 'state', state: rack.state })
    if (rack.state.tempo !== lastTempoRef.current) {
      lastTempoRef.current = rack.state.tempo
      if (!fromLinkRef.current) {
        engine.send({ type: 'tempo', tempo: rack.state.tempo })
      }
    }

    fromLinkRef.current = false
    if (firstStateRef.current) {
      firstStateRef.current = false
      return
    }

    onState?.(rack.state)
  }, [engine, onState, rack.state])

  useEffect(() => {
    if (message === undefined) {
      return
    }

    const timer = setTimeout(() => {
      setMessage(undefined)
    }, NOTICE_SECONDS * 1000)
    return () => {
      clearTimeout(timer)
    }
  }, [message])

  const rows = rackRows(joined.map((each) => each.name))

  const handle = (action: Action) => {
    switch (action.type) {
      case 'quit': {
        exit()
        return
      }

      case 'suspend': {
        suspendToShell(suspendTerminal).catch((error: unknown) => {
          setMessage(
            error instanceof CannotSuspendError
              ? `${error.message}: this terminal has no job control`
              : `Couldn't suspend: ${error instanceof Error ? error.message : String(error)}`
          )
        })
        return
      }

      case 'help': {
        setShowHelp((shown) => !shown)
        return
      }

      case 'panic': {
        if (showHelp) {
          setShowHelp(false)
          return
        }

        engine.send({ type: 'panic' })
        setMessage('Tails silenced')
        return
      }

      case 'tap': {
        const tempo = tapperRef.current.tap(performance.now() / 1000)
        if (tempo !== undefined) {
          setRack((current) => ({
            ...current,
            state: { ...current.state, tempo: clampTempo(tempo) },
          }))
        }

        return
      }

      case 'row':
      case 'knob':
      case 'turn':
      case 'look':
      case 'lookAt':
      case 'toggle':
      case 'reset':
      case 'tempo': {
        setRack((current) => applyAction(current, rows, action))
      }
    }
  }

  useInput((input, key) => {
    setMessage(undefined)
    // Keys typed quickly, or pasted, can arrive together.
    for (const [one, oneKey] of splitKeys(input, key)) {
      const action = actionFor(one, oneKey)
      // With the help open, only closing it, suspending and quitting work.
      if (
        action !== undefined &&
        (!showHelp ||
          ['help', 'panic', 'suspend', 'quit'].includes(action.type))
      ) {
        handle(action)
      }
    }
  })

  const width = columns > 0 ? columns : 80
  const height = windowRows > 0 ? windowRows : 24
  if (width < MIN_COLUMNS || height < MIN_ROWS) {
    return (
      <Box flexDirection="column">
        <Text bold>tFx needs a bigger window</Text>
        <Text>
          It's {width}×{height}; make it at least {MIN_COLUMNS}×{MIN_ROWS}.
        </Text>
        <Text dimColor>The effects keep playing. Ctrl+C quits.</Text>
      </Box>
    )
  }

  const header = (
    <Header
      state={rack.state}
      sound={sound}
      syncStatus={syncStatus}
      apps={joined.length}
      width={width}
    />
  )

  if (showHelp) {
    return (
      <Box flexDirection="column" paddingX={1}>
        {header}
        <Text> </Text>
        <Help
          width={width - 2}
          height={height - 3}
          syncText={
            syncStatus === undefined
              ? undefined
              : `Sync: ${syncStatus}; the echo follows the shared tempo`
          }
        />
      </Box>
    )
  }

  const row = Math.min(rack.row, rows.length - 1)
  const selected = rows[row]
  const knobs = selected ? rowKnobs(rack.state, selected) : []
  const knob = Math.min(rack.knob, knobs.length - 1)
  // Name, gaps, percentages and the wet column take about 42 columns; the
  // three bars share the rest.
  const bar = Math.max(4, Math.min(16, Math.floor((width - 44) / 3)))
  const look = findLook(rack.state.look)
  const strips = new Map(snapshot.strips.map((each) => [each.name, each]))
  // Rows: header, blank, apps heading, apps (or the empty note), blank,
  // buses heading, 3 buses, blank, panel title, knobs, blank, looks,
  // description, footer.
  const appLines = Math.max(joined.length, 2)
  const fixed =
    1 + 1 + 1 + appLines + 1 + 1 + 3 + 1 + 1 + knobs.length + 1 + 1 + 1
  const showDescription = fixed + 1 <= height
  const showPanel =
    fixed - (knobs.length + 2) + (showDescription ? 1 : 0) <= height

  return (
    <Box flexDirection="column" paddingX={1}>
      {header}
      <Text> </Text>
      <Text dimColor>
        {'  '}
        {'APP'.padEnd(11)}
        {'IN'.padEnd(bar + 2)}
        {'SPACE'.padEnd(bar + 6)}
        {'ECHO'.padEnd(bar + 6)}
        WET
      </Text>
      {joined.length === 0 ? (
        <EmptyNote demo={demo} />
      ) : (
        rows
          .filter(
            (each): each is Extract<Row, { kind: 'strip' }> =>
              each.kind === 'strip'
          )
          .map((each, index) => (
            <StripRow
              key={rowKey(each)}
              name={each.name}
              state={rack.state}
              cursor={index === row}
              peak={strips.get(each.name)?.peak ?? 0}
              delayMs={strips.get(each.name)?.delayMs}
              late={recentlyLate.has(each.name)}
              bar={bar}
            />
          ))
      )}
      <Text> </Text>
      <Text dimColor>
        {'  '}
        {'BUS'.padEnd(11)}
        {'LEVEL'.padEnd(bar + 2)}
        EFFECTS
      </Text>
      {rows
        .filter(
          (each): each is Extract<Row, { kind: 'bus' }> => each.kind === 'bus'
        )
        .map((each) => (
          <BusRow
            key={rowKey(each)}
            row={each}
            state={rack.state}
            cursor={selected !== undefined && rowKey(selected) === rowKey(each)}
            peak={snapshot.meters[each.bus]}
            bar={bar}
            width={width - 2}
          />
        ))}
      {showPanel && selected ? (
        <>
          <Text> </Text>
          <Panel
            state={rack.state}
            row={selected}
            knob={knob}
            width={width - 2}
          />
        </>
      ) : undefined}
      <Text> </Text>
      <Looks
        current={rack.state.look}
        edited={rack.state.edited}
        width={width - 2}
      />
      {showDescription ? (
        <Text dimColor wrap="truncate-end">
          {message ?? look?.description ?? ''}
        </Text>
      ) : undefined}
      <Footer
        width={width - 2}
        message={showDescription ? undefined : message}
      />
    </Box>
  )
}

type HeaderProps = {
  readonly state: FxState
  readonly sound: Sound
  readonly syncStatus: string | undefined
  readonly apps: number
  readonly width: number
}

const soundText = (sound: Sound): string => {
  switch (sound.kind) {
    case 'starting': {
      return 'sound: starting'
    }

    case 'ready': {
      return sound.noPlayer ? 'sound: none' : `sound: ${sound.output}`
    }

    case 'failed': {
      return 'sound: stopped'
    }
  }
}

function Header({ state, sound, syncStatus, apps, width }: HeaderProps) {
  const parts = [
    `${state.tempo} BPM`,
    `${apps} ${apps === 1 ? 'app' : 'apps'}`,
    soundText(sound),
    ...(syncStatus === undefined ? [] : [`sync: ${syncStatus}`]),
  ]
  // Drop parts from the end until the line fits.
  const look = `${state.look}${state.edited ? ' (edited)' : ''}`
  let shown = parts
  while (
    shown.length > 1 &&
    6 + look.length + shown.join(' · ').length + 3 > width - 2
  ) {
    shown = shown.slice(0, -1)
  }

  return (
    <Box flexDirection="column">
      <Text wrap="truncate-end">
        <Text bold color={COLORS.brand}>
          tFx
        </Text>
        {'  '}
        <Text bold>{look}</Text>
        <Text dimColor> · {shown.join(' · ')}</Text>
      </Text>
      {sound.kind === 'failed' ? (
        <Text color={COLORS.clip} wrap="wrap">
          {sound.reason}
        </Text>
      ) : undefined}
    </Box>
  )
}

function EmptyNote({ demo }: { readonly demo: boolean }) {
  return (
    <Box flexDirection="column">
      <Text dimColor>
        {'  '}
        {demo ? 'The demo band is joining…' : 'No apps are sending yet.'}
      </Text>
      <Text dimColor>
        {'  '}
        {demo
          ? 'Its drums, bass and keys show here as they connect.'
          : 'Run tfx --demo to hear a band through the effects.'}
      </Text>
    </Box>
  )
}

type StripRowProps = {
  readonly name: string
  readonly state: FxState
  readonly cursor: boolean
  readonly peak: number
  readonly delayMs: number | undefined
  /**
  Some of its blocks came too late to line up, just now.
  */
  readonly late: boolean
  readonly bar: number
}

function StripRow({
  name,
  state,
  cursor,
  peak,
  delayMs,
  late,
  bar,
}: StripRowProps) {
  const strip = stripOf(state, name)
  const off = strip.muted
  const label = name.length > 10 ? `${name.slice(0, 9)}…` : name
  return (
    <Text wrap="truncate-end">
      <Text color={COLORS.brand}>{cursor ? '▸ ' : '  '}</Text>
      <Text bold={cursor} underline={noColor && cursor} dimColor={off}>
        {label.padEnd(11)}
      </Text>
      <Text color={off ? COLORS.muted : COLORS.meter}>
        {meterBar(peak, bar)}
      </Text>
      {'  '}
      <Text color={off ? COLORS.muted : COLORS.space}>
        {levelBar(strip.sendA, bar)}
      </Text>
      <Text dimColor>{`${percent(strip.sendA)}  `}</Text>
      <Text color={off ? COLORS.muted : COLORS.echo}>
        {levelBar(strip.sendB, bar)}
      </Text>
      <Text dimColor>{`${percent(strip.sendB)}  `}</Text>
      {off ? (
        <Text dimColor>muted</Text>
      ) : (
        <Text dimColor>
          {delayMs === undefined
            ? ''
            : delayMs < 1
              ? 'in time'
              : `+${Math.round(delayMs)} ms`}
        </Text>
      )}
      {!off && late ? <Text color={COLORS.hot}> late</Text> : undefined}
    </Text>
  )
}

type BusRowProps = {
  readonly row: Extract<Row, { kind: 'bus' }>
  readonly state: FxState
  readonly cursor: boolean
  readonly peak: number
  readonly bar: number
  readonly width: number
}

function BusRow({ row, state, cursor, peak, bar, width }: BusRowProps) {
  const off = isOff(state, row)
  const color = COLORS[row.bus]
  const summary = off ? 'bypassed' : busSummary(state, row.bus)
  const level =
    row.bus === 'master'
      ? ''
      : `  return ${percent(state.returns[row.bus]).trim()}`
  const room = Math.max(4, width - 2 - 11 - bar - 2)
  const text = `${summary}${off ? '' : level}`
  return (
    <Text wrap="truncate-end">
      <Text color={COLORS.brand}>{cursor ? '▸ ' : '  '}</Text>
      <Text
        bold={cursor}
        underline={noColor && cursor}
        color={off ? COLORS.muted : color}
      >
        {BUS_NAMES[row.bus].padEnd(11)}
      </Text>
      <Text color={off ? COLORS.muted : COLORS.meter}>
        {meterBar(off ? 0 : peak, bar)}
      </Text>
      {'  '}
      <Text dimColor={off}>
        {text.length > room ? `${text.slice(0, room - 1)}…` : text}
      </Text>
    </Text>
  )
}

type PanelProps = {
  readonly state: FxState
  readonly row: Row
  readonly knob: number
  readonly width: number
}

function Panel({ state, row, knob, width }: PanelProps) {
  const knobs = rowKnobs(state, row)
  const title =
    row.kind === 'strip' ? `${row.name} sends` : `${BUS_NAMES[row.bus]} bus`
  const color = row.kind === 'strip' ? COLORS.brand : COLORS[row.bus]
  const rule = '─'.repeat(Math.max(0, Math.min(width, 60) - title.length - 4))
  const bar = Math.max(8, Math.min(30, width - 32))
  return (
    <Box flexDirection="column">
      <Text>
        <Text dimColor>── </Text>
        <Text bold color={color}>
          {title}
        </Text>
        <Text dimColor> {rule}</Text>
      </Text>
      {knobs.length === 0 ? (
        <Text dimColor> Nothing to turn on this bus</Text>
      ) : (
        knobs.map((each, index) => {
          const reading = knobReading(state, each)
          const on = index === knob
          const knobColor =
            row.kind === 'strip'
              ? each.kind === 'send' && each.which === 'sendA'
                ? COLORS.space
                : COLORS.echo
              : color
          return (
            <Text key={each.label} wrap="truncate-end">
              <Text color={COLORS.brand}>{on ? '▸ ' : '  '}</Text>
              <Text bold={on} underline={noColor && on}>
                {each.label.padEnd(12)}
              </Text>
              <Text color={knobColor} dimColor={!on && !noColor}>
                {levelBar(reading.position, bar)}
              </Text>
              <Text> {reading.text}</Text>
            </Text>
          )
        })
      )}
    </Box>
  )
}

type LooksProps = {
  readonly current: string
  readonly edited: boolean
  readonly width: number
}

function Looks({ current, edited, width }: LooksProps) {
  const full = LOOKS.reduce((sum, look) => sum + look.name.length + 4, 0) + 9
  const gap = full + LOOKS.length <= width ? '  ' : ' '
  const short = full > width
  return (
    <Text wrap="truncate-end">
      <Text dimColor>LOOK </Text>
      {LOOKS.map((look, index) => {
        const on = look.name === current
        const name = short && !on ? look.name.slice(0, 3) : look.name
        return (
          <Text key={look.name}>
            {index === 0 ? ' ' : gap}
            <Text dimColor>{index + 1} </Text>
            <Text
              bold={on}
              inverse={on}
              color={on ? COLORS.brand : undefined}
              dimColor={!on}
            >
              {on ? ` ${name}${edited ? '*' : ''} ` : name}
            </Text>
          </Text>
        )
      })}
    </Text>
  )
}

const FOOTER_PARTS: ReadonlyArray<readonly [string, string]> = [
  ['↑↓', 'row'],
  ['←→', 'knob'],
  ['[ ]', 'turn'],
  [', .', 'look'],
  ['space', 'mute'],
  ['esc', 'hush'],
  ['?', 'help'],
]

function Footer({
  width,
  message,
}: {
  readonly width: number
  readonly message: string | undefined
}) {
  if (message !== undefined) {
    return (
      <Text color={COLORS.hot} wrap="truncate-end">
        {message}
      </Text>
    )
  }

  const parts: string[] = []
  let used = 0
  for (const [keys, what] of FOOTER_PARTS) {
    const text = `${keys} ${what}`
    if (used + text.length + 3 > width) {
      break
    }

    parts.push(text)
    used += text.length + 3
  }

  return (
    <Text dimColor wrap="truncate-end">
      {parts.join(' '.repeat(3))}
    </Text>
  )
}
