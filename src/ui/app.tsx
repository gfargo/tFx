import { useApp, useInput, useWindowSize } from 'ink'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useHelp } from '@gfargo/tsoundkit/app-help'
import { LOOKS } from '@gfargo/tsoundkit/fx'
import {
  type HeaderPart,
  headerParts,
  soundPart,
  type SoundState,
  tempoPart,
} from '@gfargo/tsoundkit/header'
import {
  Box,
  HeaderLine,
  HelpScreen,
  MessageLine,
  Text,
  useMessages,
  wrapText,
} from '@gfargo/tsoundkit/ink'
import { actionKeyLabel, type SharedAction } from '@gfargo/tsoundkit/keymap'
import { splitKeys } from '@gfargo/tsoundkit/keys'
import { MessageBoard } from '@gfargo/tsoundkit/messages'
import { midiPart } from '@gfargo/tsoundkit/midi-input'
import { syncWords as syncWordsFor } from '@gfargo/tsoundkit/sync'
import { TapTempo } from '@gfargo/tsoundkit/tempo'
import {
  CannotSuspendError,
  noColor,
  suspendToShell,
} from '@gfargo/tsoundkit/terminal'
import { cellWidth, truncateCells } from '@gfargo/tsoundkit/text'
import {
  isTooSmall,
  TooSmallScreen,
  tooSmallAllows,
} from '@gfargo/tsoundkit/too-small'
import type {
  FromEngine,
  Snapshot,
  SyncState,
  ToEngine,
} from '../engine/engine.js'
import {
  withoutVolume,
  clampTempo,
  type FxState,
  lookText,
  rememberStrip,
  stripOf,
} from '../engine/state.js'
import { FX_KEYS } from '../keys.js'
import { fixedHelpNotes, helpSections, midiHelpNotes } from './help.js'
import { controlText, faderSettings } from './midi-defaults.js'
import { type Control, type MidiKnobs, settingId } from './midi-knobs.js'
import { type Controllers, useMidiKnobs } from './use-midi-knobs.js'
import {
  type Action,
  actionFor,
  applyAction,
  BUS_NAMES,
  busSummary,
  cursorIndex,
  isOff,
  knobPage,
  KNOBS_PER_PAGE,
  knobReading,
  type RackState,
  rackRows,
  type Row,
  rowKey,
  rowKnobs,
  type Knob,
  hearLevel,
  endSolo,
  quietForSolo,
  withoutSolo,
  levelChange,
  settleCursor,
  startRack,
  byFader,
  withoutOldVolume,
} from './rack.js'
import { COLORS, levelBar, meterBar, percent } from './theme.js'

export const MIN_COLUMNS = 56
export const MIN_ROWS = 18
const MINIMUM = { columns: MIN_COLUMNS, rows: MIN_ROWS }

/**
What the screen hears: the engine's messages, and the demo band stopping,
which the command line reports on the same link.
*/
export type AppEvent = FromEngine | { type: 'demoStopped'; reason: string }

/**
The screen's side of the engine: messages to it, and a way to hear back.
*/
export type EngineLink = {
  send(message: ToEngine): void
  subscribe(listener: (message: AppEvent) => void): () => void
}

/**
A problem from start-up, with the few words that show when the window is
narrow. `id` is for one that can clear up later, such as a MIDI device that
isn't plugged in yet.
*/
export type StartProblem = {
  text: string
  short?: string | undefined
  id?: string
}

export type AppProps = {
  readonly initial: FxState
  readonly engine: EngineLink
  /**
  Called after every change to the sound, to save it.
  */
  readonly onState?: (state: FxState) => void
  /**
  Problems from start-up, such as a broken settings file. They stay on the
  message line until Esc, and in the help's notes.
  */
  readonly problems?: ReadonlyArray<string | StartProblem>
  /**
  The app's messages. The command line passes its own, to show save
  problems on it.
  */
  readonly messages?: MessageBoard
  readonly sync?: boolean
  /**
  The demo band is playing alongside.
  */
  readonly demo?: boolean
  /**
  Called as Ctrl+Z hands the terminal to the shell (true) and once it is
  back (false), so the demo band can stop and go on with tFx.
  */
  readonly onSuspend?: (suspended: boolean) => void
  /**
  The MIDI controllers whose knobs move the settings. Missing with
  `--midi off` and where MIDI can't be used; `noMidi` then says which.
  */
  readonly midi?: Controllers | undefined
  readonly noMidi?: string
  /**
  The knobs learned or cleared before, by the setting.
  */
  readonly midiKnobs?: MidiKnobs
  /**
  Called when a knob is learned or cleared, to save them.
  */
  readonly onMidiKnobs?: (knobs: MidiKnobs) => void
}

type Sound =
  | { kind: 'starting' }
  | { kind: 'ready'; sound: SoundState }
  | { kind: 'failed'; reason: string }

const NO_PROBLEMS: readonly string[] = []

const EMPTY: Snapshot = {
  strips: [],
  meters: { space: 0, echo: 0, master: 0 },
}

const LATE_SHOWS_MS = 4000
const CLIP_SHOWS_MS = 2000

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

// Both sets list the apps in the snapshot's order.
const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
  [...a].join('\n') === [...b].join('\n')

/**
How the rows are shared out: how many app rows show and from which, the
knob page under a bus, and whether the look's description has a line.
Every line is counted, so the screen never runs past the window's height.
*/
export type RackLayout = {
  /**
  The first app row shown, and how many show.
  */
  firstApp: number
  appRows: number
  /**
  Lines for the empty note, when no app is sending.
  */
  emptyLines: number
  /**
  Knobs shown under a bus, or 0 for no panel.
  */
  panelKnobs: number
  description: boolean
}

export const rackLayout = ({
  height,
  apps,
  cursorApp,
  busKnobs,
  extraLines = 0,
}: {
  height: number
  apps: number
  /**
  The app row the cursor is on, or -1 when it's on a bus.
  */
  cursorApp: number
  /**
  The knobs of the bus the cursor is on, or 0 when it's on an app.
  */
  busKnobs: number
  /**
  Lines under the header, such as why the sound stopped.
  */
  extraLines?: number
}): RackLayout => {
  // Header, blank, apps heading, blank, buses heading, 3 buses, blank,
  // looks, footer.
  let room = height - (11 + extraLines)
  const wanted = apps === 0 ? 2 : apps
  // One app row at least and one of the bus's knobs, then a row for each app:
  // turning them down matters most. What is left goes to more knobs, then to
  // the description.
  let appLines = 1
  room -= appLines
  // A bus's knobs: a blank, its title and a page of knobs.
  let panelKnobs = 0
  if (busKnobs > 0 && room >= 3) {
    panelKnobs = 1
    room -= 3
  }

  const moreApps = Math.max(0, Math.min(wanted - appLines, room))
  appLines += moreApps
  room -= moreApps
  if (panelKnobs > 0) {
    const moreKnobs = Math.min(
      Math.min(busKnobs, KNOBS_PER_PAGE) - panelKnobs,
      Math.max(0, room)
    )
    panelKnobs += moreKnobs
    room -= moreKnobs
  }

  const description = room >= 1
  if (apps === 0) {
    return {
      firstApp: 0,
      appRows: 0,
      emptyLines: appLines,
      panelKnobs,
      description,
    }
  }

  // Keep the cursor's row in view, as near the middle as the list allows.
  const focus = cursorApp === -1 ? 0 : cursorApp
  const firstApp = Math.max(
    0,
    Math.min(apps - appLines, focus - Math.floor(appLines / 2))
  )
  return { firstApp, appRows: appLines, emptyLines: 0, panelKnobs, description }
}

/**
The window's size, or 80 by 24 where the terminal can't say.
*/
const windowSize = (columns: number, rows: number) => ({
  width: columns > 0 ? columns : 80,
  height: rows > 0 ? rows : 24,
})

/**
How the shared beat stands, longest wording first: what the link says, or
"joining" until it says anything with --sync, or nothing without it.
*/
const syncWordsNow = (
  link: SyncState | 'off' | undefined,
  sync: boolean
): readonly string[] | undefined => {
  if (link === undefined) {
    return sync ? syncWordsFor('joining') : undefined
  }

  return syncWordsFor(link === 'off' ? 'off' : link, { self: 'tfx' })
}

/**
What the rack shows of its rows in a window of `width` by `height`: the
rows, the one the cursor is on and its knobs, how wide the bars are, and
which app rows fit.
*/
const rackView = ({
  rack,
  joined,
  snapshot,
  width,
  height,
  failureLines,
}: {
  rack: RackState
  joined: ReadonlyArray<{ name: string }>
  snapshot: Snapshot
  width: number
  height: number
  failureLines: number
}) => {
  const rows = rackRows(joined.map((each) => each.name))
  const row = cursorIndex(rack, rows)
  const selected = rows[row]
  const knobs = selected ? rowKnobs(rack.state, selected) : []
  const knob = Math.max(0, Math.min(rack.knob, knobs.length - 1))
  // Name, gaps, percentages and the lag column take about 42 columns; the
  // three bars share the rest.
  const bar = Math.max(4, Math.min(16, Math.floor((width - 45) / 3)))
  const strips = new Map(snapshot.strips.map((each) => [each.name, each]))
  const appRows = rows.filter(
    (each): each is Extract<Row, { kind: 'strip' }> => each.kind === 'strip'
  )
  const layout = rackLayout({
    height,
    apps: appRows.length,
    cursorApp: selected?.kind === 'strip' ? row : -1,
    busKnobs: selected?.kind === 'bus' ? knobs.length : 0,
    extraLines: failureLines,
  })
  const shownApps = appRows.slice(
    layout.firstApp,
    layout.firstApp + layout.appRows
  )
  const hidden = appRows.length - shownApps.length
  return {
    rows,
    selected,
    knobs,
    knob,
    bar,
    strips,
    layout,
    appRows,
    shownApps,
    hidden,
  }
}

export default function App({
  initial,
  engine,
  onState,
  problems = NO_PROBLEMS,
  messages,
  sync = false,
  demo = false,
  onSuspend,
  midi,
  noMidi,
  midiKnobs: learned,
  onMidiKnobs,
}: AppProps) {
  type Joined = { name: string; app: string; fader?: number }
  const { exit, suspendTerminal } = useApp()
  const { columns, rows: windowRows } = useWindowSize()
  const board = useMemo(() => messages ?? new MessageBoard(), [messages])
  const boardMessage = useMessages(board)
  const [joinedShown, setJoinedShown] = useState<Joined[]>([])
  const joined = joinedShown
  // The apps as of the last message, so keys see the rows as they are now.
  const joinedRef = useRef(joined)
  const setJoined = useCallback((change: (current: Joined[]) => Joined[]) => {
    joinedRef.current = change(joinedRef.current)
    setJoinedShown(joinedRef.current)
  }, [])

  const appsNow = useCallback(
    () => joinedRef.current.map((each) => each.name),
    []
  )
  const rowsNow = useCallback(() => rackRows(appsNow()), [appsNow])
  const [rackShown, setRackShown] = useState<RackState>(() =>
    startRack(initial, rackRows([]))
  )
  const rack = rackShown
  // The Rack as of the last key, so keys that arrive together each see
  // the one before.
  const rackRef = useRef(rack)
  // How many volumes each app was sent, to tell what it said before the last.
  const volumesSentRef = useRef(new Map<string, number>())
  const setRack = useCallback(
    (
      change: (current: RackState) => RackState,
      from: 'here' | 'app' = 'here'
    ) => {
      const { state } = rackRef.current
      const next = settleCursor(change(rackRef.current), rowsNow())
      if (next === rackRef.current) {
        return
      }

      rackRef.current = next
      for (const strip of from === 'here' ? appsNow() : []) {
        const level = levelChange(state, next.state, strip)
        if (level === undefined) {
          continue
        }

        const sent = volumesSentRef.current
        const id = (sent.get(strip) ?? 0) + 1
        if (level.volume !== undefined) {
          sent.set(strip, id)
        }

        engine.send({
          type: 'level',
          strip,
          level: level.volume === undefined ? level : { ...level, id },
        })
      }

      setRackShown(next)
    },
    [appsNow, engine, rowsNow]
  )

  const replacedRef = useRef<FxState | undefined>(undefined)
  const [snapshot, setSnapshot] = useState<Snapshot>(EMPTY)
  const [sound, setSound] = useState<Sound>({ kind: 'starting' })
  const [syncLink, setSyncLink] = useState<SyncState | 'off' | undefined>(
    undefined
  )
  const [demoStopped, setDemoStopped] = useState(false)
  const [showHelp, setShowHelp] = useState(false)
  const [clipping, setClipping] = useState(false)
  const tapperRef = useRef(new TapTempo())
  // Tempo that came from another app over the sync link: applied here
  // without being sent back out.
  const fromLinkRef = useRef(false)
  const lateRef = useRef<LateTimes>(new Map())
  const [recentlyLate, setRecentlyLate] = useState<ReadonlySet<string>>(
    () => new Set()
  )

  useEffect(() => {
    for (const [index, problem] of problems.entries()) {
      const {
        text,
        short,
        id = `start:${index}`,
      }: StartProblem = typeof problem === 'string'
        ? { text: problem }
        : problem
      board.problem(text, {
        id,
        ...(short !== undefined && { short }),
      })
    }
    // Only the problems tFx started with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [board])

  useEffect(
    () =>
      engine.subscribe((event) => {
        switch (event.type) {
          case 'ready': {
            setSound({ kind: 'ready', sound: event.sound })
            if (event.problems.length > 0 && event.output === 'off') {
              board.problem(`Sound: ${event.problems.join('; ')}`, {
                id: 'player',
              })
            }

            break
          }

          case 'player': {
            setSound((current) =>
              current.kind === 'ready'
                ? { kind: 'ready', sound: event.sound }
                : current
            )
            if (event.sound.failed !== true) {
              board.resolve('player')
            }

            break
          }

          case 'failed': {
            setSound({ kind: 'failed', reason: event.reason })
            break
          }

          case 'snapshot': {
            setSnapshot(event.snapshot)
            const late = lateNow(lateRef.current, event.snapshot)
            setRecentlyLate((before) => (sameSet(before, late) ? before : late))
            if (event.snapshot.meters.master >= 1) {
              setClipping(true)
            }

            break
          }

          case 'join': {
            setJoined((list) => [
              ...list.filter((each) => each.name !== event.strip),
              { name: event.strip, app: event.app },
            ])
            volumesSentRef.current.delete(event.strip)
            // One that was here before may be of a version that says nothing.
            setRack(
              (current) => ({
                ...current,
                state: withoutVolume(
                  rememberStrip(current.state, event.strip),
                  event.strip
                ),
              }),
              'app'
            )
            break
          }

          case 'level': {
            const { fader } = event.level
            if (fader !== undefined) {
              setJoined((list) =>
                byFader(
                  list.map((each) =>
                    each.name === event.strip ? { ...each, fader } : each
                  )
                )
              )
            }

            const isNew =
              stripOf(rackRef.current.state, event.strip).volume === undefined
            setRack(
              (current) =>
                hearLevel(
                  current,
                  rowsNow(),
                  event.strip,
                  withoutOldVolume(
                    event.level,
                    volumesSentRef.current.get(event.strip)
                  )
                ),
              'app'
            )
            if (isNew) {
              setRack((current) => quietForSolo(current, event.strip))
            }

            break
          }

          case 'leave': {
            setJoined((list) =>
              list.filter((each) => each.name !== event.strip)
            )
            // The cursor moves on only if its own app left.
            setRack((current) =>
              current.solo?.name === event.strip ? endSolo(current) : current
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
            setSyncLink(event.link)
            if (event.link !== 'off') {
              board.resolve('sync')
            }

            break
          }

          case 'notice': {
            board.notice(event.text)
            break
          }

          case 'problem': {
            board.problem(event.text, {
              id: event.id ?? event.text,
              ...(event.short !== undefined && { short: event.short }),
            })
            break
          }

          case 'demoStopped': {
            setDemoStopped(true)
            board.problem(event.reason, { id: 'demo' })
            break
          }
        }
      }),
    [engine, board, rowsNow, setJoined, setRack]
  )

  const midiKnobs = useMidiKnobs({
    midi,
    noMidi,
    initial: learned,
    onChange: onMidiKnobs,
    board,
    rackRef,
    setRack,
    faders: faderSettings(joined, rack.state),
    appsNow,
    fadersNow: () => faderSettings(joinedRef.current, rackRef.current.state),
  })

  // "clip" shows for a moment after the master hits the limiter.
  useEffect(() => {
    if (!clipping) {
      return
    }

    const timer = setTimeout(() => {
      setClipping(false)
    }, CLIP_SHOWS_MS)
    return () => {
      clearTimeout(timer)
    }
  }, [clipping, snapshot])

  // "late" goes after a few seconds even when no new snapshot comes.
  useEffect(() => {
    if (recentlyLate.size === 0) {
      return
    }

    const timer = setTimeout(() => {
      const late = lateNow(lateRef.current, snapshot)
      setRecentlyLate((before) => (sameSet(before, late) ? before : late))
    }, LATE_SHOWS_MS)
    return () => {
      clearTimeout(timer)
    }
  }, [recentlyLate, snapshot])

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

    onState?.(withoutSolo({ state: rack.state, solo: rack.solo }))
  }, [engine, onState, rack.state, rack.solo])

  const { width, height } = windowSize(columns, windowRows)
  const tooSmall = isTooSmall({ columns, rows: windowRows }, MINIMUM)
  const syncWords = syncWordsNow(syncLink, sync)
  const failureLines =
    sound.kind === 'failed' ? wrapText(sound.reason, width - 2).length : 0
  const sections = useMemo(() => helpSections(), [])
  const help = useHelp({
    open: showHelp,
    sections,
    width: width - 2,
    height: height - 3 - failureLines,
    problems: board.recall(),
    notes: [...fixedHelpNotes(), ...midiHelpNotes(midiKnobs.assigned)],
    sync:
      syncWords === undefined
        ? undefined
        : `${syncWords[0]}; the echo follows the shared tempo.`,
    keyColor: COLORS.brand,
    keys: FX_KEYS,
  })

  /**
  A look key, R, or Ctrl+Y changed the look: say what it replaced, and keep
  your changes to bring back.
  */
  const switchLook = (action: Action) => {
    const before = rackRef.current.state
    setRack((current) => applyAction(current, rowsNow(), action))
    if (!before.edited) {
      return
    }

    const after = rackRef.current.state
    replacedRef.current = before
    const bringBackKey = keyLabel('bringBack')
    board.notice(
      after.look === before.look
        ? `${after.look} put back; ${bringBackKey} brings back your changes`
        : `${after.look} replaced your changed ${before.look}; ${bringBackKey} brings it back`,
      {
        short:
          after.look === before.look
            ? `${bringBackKey} brings back your changes`
            : `${bringBackKey} brings back ${before.look}*`,
      }
    )
  }

  const bringBack = () => {
    const replaced = replacedRef.current
    if (replaced === undefined) {
      board.notice('Nothing to bring back')
      return
    }

    const before = rackRef.current.state
    replacedRef.current = before.edited ? before : undefined
    setRack((current) => ({
      ...current,
      state: {
        ...replaced,
        // The tempo, volumes and mutes are as they are now; apps that joined since
        // keep what they have.
        tempo: current.state.tempo,
        strips: Object.fromEntries(
          Object.entries({ ...current.state.strips, ...replaced.strips }).map(
            ([name, { sendA, sendB }]) => [
              name,
              { ...stripOf(current.state, name), sendA, sendB },
            ]
          )
        ),
      },
    }))
    board.notice(`Brought back your changed ${replaced.look}`)
  }

  const handle = (action: Action) => {
    switch (action.type) {
      case 'quit': {
        exit()
        return
      }

      case 'suspend': {
        onSuspend?.(true)
        suspendToShell(suspendTerminal)
          .catch((error: unknown) => {
            board.notice(
              error instanceof CannotSuspendError
                ? `${error.message}: this terminal has no job control`
                : `Couldn't suspend: ${error instanceof Error ? error.message : String(error)}`
            )
          })
          .finally(() => {
            onSuspend?.(false)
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

        board.dismiss()
        engine.send({ type: 'panic' })
        board.notice('Silenced')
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

      case 'learn': {
        midiKnobs.startLearning()
        return
      }

      case 'bringBack': {
        bringBack()
        return
      }

      case 'look':
      case 'lookAt':
      case 'reset': {
        switchLook(action)
        return
      }

      case 'solo': {
        const rows = rowsNow()
        if (rows[cursorIndex(rackRef.current, rows)]?.kind === 'bus') {
          board.notice(
            appsNow().length === 0
              ? 'No apps to solo yet'
              : 'Solo is for the apps: pick one with ↑ first'
          )
          return
        }

        setRack((current) => applyAction(current, rows, action))
        return
      }

      case 'row':
      case 'knob':
      case 'turn':
      case 'toggle':
      case 'tempo': {
        setRack((current) => applyAction(current, rowsNow(), action))
      }
    }
  }

  useInput((input, key) => {
    // Keys typed quickly, or pasted, can arrive together.
    for (const [one, oneKey] of splitKeys(input, key)) {
      const action = actionFor(one, oneKey)
      if (tooSmall && !tooSmallAllows(one, oneKey, FX_KEYS)) {
        continue
      }

      // With the help open, ↑ ↓ and the page keys turn its pages, and only
      // closing it, suspending and quitting act.
      if (midiKnobs.learnKey(oneKey, action) || help.onKey(oneKey)) {
        continue
      }

      if (
        action !== undefined &&
        (!showHelp ||
          ['help', 'panic', 'suspend', 'quit'].includes(action.type))
      ) {
        handle(action)
      }
    }
  })

  if (tooSmall) {
    return (
      <TooSmallScreen
        app="tFx"
        columns={width}
        rows={height}
        minimum={MINIMUM}
        keepsGoing="The effects keep playing."
        keys={FX_KEYS}
      />
    )
  }

  const header = (
    <Header
      state={rack.state}
      sound={sound}
      syncWords={syncWords}
      apps={joined.length}
      midi={midiKnobs.devices}
      width={width - 2}
    />
  )
  if (showHelp) {
    return (
      <Box flexDirection="column" paddingX={1}>
        {header}
        <Text> </Text>
        <HelpScreen {...help.props} />
        <Text dimColor wrap="truncate-end">
          {help.footer(width)}
        </Text>
      </Box>
    )
  }

  const {
    rows,
    selected,
    knobs: selectedKnobs,
    knob,
    bar,
    strips,
    layout,
    appRows,
    shownApps,
    hidden,
  } = rackView({ rack, joined, snapshot, width, height, failureLines })

  const message = midiKnobs.prompt ?? boardMessage
  return (
    <Box flexDirection="column" paddingX={1}>
      {header}
      <Text> </Text>
      <Text dimColor wrap="truncate-end">
        {'  '}
        {'APP'.padEnd(11)}
        {'LEVEL'.padEnd(bar + 6)}
        {'SPACE'.padEnd(bar + 6)}
        {'ECHO'.padEnd(bar + 6)}
        {'LAG '}
        {hiddenText(hidden, width - 2 - 13 - 3 * (bar + 6) - 4)}
      </Text>
      {appRows.length === 0 ? (
        <EmptyNote
          demo={demo}
          demoStopped={demoStopped}
          lines={layout.emptyLines}
        />
      ) : (
        shownApps.map((each) => (
          <StripRow
            key={rowKey(each)}
            name={each.name}
            state={rack.state}
            isSolo={rack.solo?.name === each.name}
            picked={
              selected !== undefined && rowKey(selected) === rowKey(each)
                ? selectedKnobs[knob]
                : undefined
            }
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
            clip={each.bus === 'master' && clipping}
            bar={bar}
            width={width - 2}
          />
        ))}
      {layout.panelKnobs > 0 && selected?.kind === 'bus' ? (
        <>
          <Text> </Text>
          <Panel
            state={rack.state}
            row={selected}
            knob={knob}
            midiKnobs={midiKnobs.assigned}
            perPage={layout.panelKnobs}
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
      {layout.description ? (
        message === undefined ? (
          <Text dimColor wrap="truncate-end">
            {lookText(rack.state)}
          </Text>
        ) : (
          <MessageLine message={message} width={width - 2} />
        )
      ) : undefined}
      {message === undefined || layout.description ? (
        <Footer width={width - 2} midi={midiKnobs.devices.length > 0} />
      ) : (
        <MessageLine message={message} width={width - 2} />
      )}
    </Box>
  )
}

type HeaderProps = {
  readonly state: FxState
  readonly sound: Sound
  /**
  How the shared beat stands, longest wording first, or nothing without
  --sync.
  */
  readonly syncWords: readonly string[] | undefined
  readonly apps: number
  /**
  The MIDI controllers listened to, by name.
  */
  readonly midi?: readonly string[]
  readonly width: number
}

const soundHeaderPart = (sound: Sound): HeaderPart | undefined => {
  switch (sound.kind) {
    case 'starting': {
      return undefined
    }

    case 'ready': {
      return soundPart(sound.sound)
    }

    case 'failed': {
      return { text: 'sound: stopped', short: 'stopped', problem: true }
    }
  }
}

/**
The header shows only what tells you something: the look and tempo, how
many apps are sending, the shared beat with --sync, and the sound only when
something is wrong with it.
*/
export const headerPartsFor = ({
  state,
  sound,
  syncWords,
  apps,
  midi = [],
}: Omit<HeaderProps, 'width'>): HeaderPart[] =>
  headerParts([
    { text: 'tFx', bold: true, color: COLORS.brand },
    { text: state.look, bold: true },
    tempoPart(state.tempo),
    { text: `${apps} ${apps === 1 ? 'app' : 'apps'}`, dim: true, drop: 2 },
    syncWords !== undefined && {
      text: syncWords[0]!,
      short: syncWords.at(-1)!,
      shorten: 3,
      drop: 1,
      dim: true,
    },
    soundHeaderPart(sound),
    midiPart(midi),
  ])

function Header({ width, sound, ...rest }: HeaderProps) {
  return (
    <Box flexDirection="column">
      <HeaderLine parts={headerPartsFor({ sound, ...rest })} width={width} />
      {sound.kind === 'failed' ? (
        <Text color={COLORS.clip} wrap="wrap">
          {sound.reason}
        </Text>
      ) : undefined}
    </Box>
  )
}

function EmptyNote({
  demo,
  demoStopped,
  lines,
}: {
  readonly demo: boolean
  readonly demoStopped: boolean
  readonly lines: number
}) {
  const [first, second] = demoStopped
    ? [
        'The demo band stopped; see the message below.',
        'Start an app, or tfx --demo again.',
      ]
    : demo
      ? [
          'The demo band is joining…',
          'Its drums, bass and keys show here as they connect.',
        ]
      : [
          'No apps are sending yet.',
          'Run tfx --demo to hear a band through the effects.',
        ]
  return (
    <Box flexDirection="column">
      <Text dimColor wrap="truncate-end">
        {'  '}
        {first}
      </Text>
      {lines > 1 ? (
        <Text dimColor wrap="truncate-end">
          {'  '}
          {second}
        </Text>
      ) : undefined}
    </Box>
  )
}

// As wide as a percentage.
const NO_VOLUME = ' '.repeat(4)

type StripRowProps = {
  readonly name: string
  readonly state: FxState
  /**
  Whether it plays by itself.
  */
  readonly isSolo: boolean
  /**
  The knob Tab has picked, when the cursor is on this row.
  */
  readonly picked: Knob | undefined
  readonly peak: number
  readonly delayMs: number | undefined
  /**
  Some of its blocks came too late to line up, just now.
  */
  readonly late: boolean
  readonly bar: number
}

/**
How far behind the dry sound an app's effects play: nothing when they're
right on it, else "+12 ms".
*/
export const lagText = (delayMs: number | undefined): string =>
  delayMs === undefined || delayMs < 1 ? '' : `+${Math.round(delayMs)} ms`

/**
How many apps the list has no room for, in `room` columns.
*/
export const hiddenText = (hidden: number, room: number): string => {
  const text = `+${hidden} more`
  return hidden === 0 ? '' : cellWidth(text) > room ? `+${hidden}` : text
}

function StripRow({
  name,
  state,
  isSolo,
  picked,
  peak,
  delayMs,
  late,
  bar,
}: StripRowProps) {
  const strip = stripOf(state, name)
  const off = strip.muted
  const cursor = picked !== undefined
  const label = truncateCells(name, 10)
  const isOn = (which: 'volume' | 'sendA' | 'sendB') =>
    picked?.kind === 'send' && picked.which === which
  const send = (which: 'sendA' | 'sendB') => {
    const value = strip[which]
    const on = isOn(which)
    const color = which === 'sendA' ? COLORS.space : COLORS.echo
    return (
      <>
        <Text
          color={off ? COLORS.muted : color}
          dimColor={cursor && !on && !noColor}
        >
          {levelBar(value, bar)}
        </Text>
        <Text bold={on} inverse={on} dimColor={!on}>
          {percent(value)}
        </Text>
        {'  '}
      </>
    )
  }

  const isVolume = isOn('volume')
  return (
    <Text wrap="truncate-end">
      <Text color={COLORS.brand}>{cursor ? '▸ ' : '  '}</Text>
      <Text bold={cursor} underline={noColor && cursor} dimColor={off}>
        {label}
        {' '.repeat(Math.max(1, 11 - cellWidth(label)))}
      </Text>
      <Text color={off ? COLORS.muted : COLORS.meter}>
        {meterBar(peak, bar)}
      </Text>
      <Text bold={isVolume} inverse={isVolume} dimColor={!isVolume}>
        {strip.volume === undefined ? NO_VOLUME : percent(strip.volume)}
      </Text>
      {'  '}
      {send('sendA')}
      {send('sendB')}
      {off ? (
        <Text dimColor>muted</Text>
      ) : isSolo ? (
        <Text color={COLORS.brand}>solo</Text>
      ) : (
        <Text dimColor>{lagText(delayMs)}</Text>
      )}
      {!off && late ? (
        <Text color={COLORS.hot}>
          {lagText(delayMs) === '' ? 'late' : ' late'}
        </Text>
      ) : undefined}
    </Text>
  )
}

type BusRowProps = {
  readonly row: Extract<Row, { kind: 'bus' }>
  readonly state: FxState
  readonly cursor: boolean
  readonly peak: number
  /**
  The master hit the limiter just now.
  */
  readonly clip: boolean
  readonly bar: number
  readonly width: number
}

function BusRow({ row, state, cursor, peak, clip, bar, width }: BusRowProps) {
  const off = isOff(state, row)
  const color = COLORS[row.bus]
  const summary = off ? 'bypassed' : busSummary(state, row.bus)
  const level =
    row.bus === 'master'
      ? ''
      : `  return ${percent(state.returns[row.bus]).trim()}`
  const mark = clip && !off ? 'clip  ' : ''
  const room = Math.max(4, width - 2 - 11 - bar - 2 - mark.length)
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
      {mark === '' ? undefined : (
        <Text bold color={COLORS.clip}>
          {mark}
        </Text>
      )}
      <Text dimColor={off}>{truncateCells(text, room)}</Text>
    </Text>
  )
}

type PanelProps = {
  readonly state: FxState
  readonly row: Extract<Row, { kind: 'bus' }>
  readonly knob: number
  readonly midiKnobs: Readonly<Record<string, Control>>
  /**
  Knobs on a page: Tab goes on to the next.
  */
  readonly perPage: number
  readonly width: number
}

function Panel({ state, row, knob, midiKnobs, perPage, width }: PanelProps) {
  const knobs = rowKnobs(state, row)
  const { page, pages, first } = knobPage(knob, knobs.length, perPage)
  const color = COLORS[row.bus]
  const bar = Math.max(8, Math.min(30, width - 32))
  return (
    <Box flexDirection="column">
      <Text wrap="truncate-end">
        <Text bold color={color}>
          {BUS_NAMES[row.bus]} bus
        </Text>
        {pages > 1 ? (
          <Text dimColor>
            {'  '}
            {page + 1}/{pages}
          </Text>
        ) : undefined}
      </Text>
      {knobs.length === 0 ? (
        <Text dimColor> Nothing to turn on this bus</Text>
      ) : (
        knobs.slice(first, first + perPage).map((each, index) => {
          const reading = knobReading(state, each)
          const on = first + index === knob
          const control = midiKnobs[settingId(state, each)]
          return (
            <Text key={each.label + String(first + index)} wrap="truncate-end">
              <Text color={COLORS.brand}>{on ? '▸ ' : '  '}</Text>
              <Text bold={on} underline={noColor && on}>
                {truncateCells(each.label, 11).padEnd(12)}
              </Text>
              <Text color={color} dimColor={!on && !noColor}>
                {levelBar(reading.position, bar)}
              </Text>
              <Text> {reading.text}</Text>
              {control === undefined ? undefined : (
                <Text dimColor>
                  {'  '}
                  {controlText(control)}
                </Text>
              )}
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

/**
The looks in a line: every name where they fit, else only their numbers
around the current look's name, as "1 2 3 Dub* 4 5 6 7". An edited look
has a star.
*/
export const looksLine = ({
  current,
  edited,
  width,
}: LooksProps): Array<{ text: string; on: boolean; key: number }> => {
  const full = LOOKS.map((look, index) =>
    look.name === current
      ? ` ${index + 1} ${look.name}${edited ? '*' : ''} `
      : `${index + 1} ${look.name}`
  )
  const fullWidth =
    5 + full.reduce((sum, text) => sum + cellWidth(text), 0) + full.length * 2
  const short = fullWidth > width
  return LOOKS.map((look, index) => {
    const on = look.name === current
    return {
      key: index + 1,
      on,
      text: short && !on ? `${index + 1}` : full[index]!,
    }
  })
}

function Looks(props: LooksProps) {
  const parts = looksLine(props)
  const gap = parts.some((each) => !each.on && each.text.includes(' '))
    ? '  '
    : ' '
  return (
    <Text wrap="truncate-end">
      <Text dimColor>LOOK </Text>
      {parts.map((part, index) => (
        <Text key={part.key}>
          {index === 0 ? ' ' : gap}
          <Text
            bold={part.on}
            inverse={part.on}
            color={part.on ? COLORS.brand : undefined}
            dimColor={!part.on}
          >
            {part.text}
          </Text>
        </Text>
      ))}
    </Text>
  )
}

/**
How the footer and messages write a shared action's key: the first of its
keys, where the `keys` setting put it.
*/
const keyLabel = (action: SharedAction): string =>
  actionKeyLabel(FX_KEYS, action, { first: true })

/**
The footer's keys, left to right, with the order they go in when the
window is narrow: the lowest number goes first. "? help" always stays.
A function, so the shared keys show where the `keys` setting put them.
*/
const footerParts = (
  midi: boolean
): Array<readonly [keys: string, what: string, drop: number]> => [
  ['↑↓', 'row', 4],
  ['Tab', 'knob', 5],
  ['←→', 'turn', 6],
  [', .', 'look', 1],
  ['M', 'mute', 3],
  ['S', 'solo', 2.5],
  ...(midi ? [['L', 'learn', 0] as const] : []),
  [keyLabel('silence'), 'silence', 2],
  [keyLabel('quit'), 'quit', 7],
  [keyLabel('help'), 'help', Infinity],
]

/**
The footer's text for a width: as many of its keys as fit, two spaces
apart, keeping the help key. L shows once a MIDI controller is there.
*/
export const footerText = (width: number, midi = false): string => {
  let parts = footerParts(midi)
  const text = () => parts.map(([keys, what]) => `${keys} ${what}`).join('  ')
  while (cellWidth(text()) > width && parts.length > 1) {
    const lowest = Math.min(...parts.map((part) => part[2]))
    parts = parts.filter((part) => part[2] !== lowest)
  }

  return text()
}

function Footer({
  width,
  midi,
}: {
  readonly width: number
  readonly midi: boolean
}) {
  return (
    <Text dimColor wrap="truncate-end">
      {footerText(width, midi)}
    </Text>
  )
}
