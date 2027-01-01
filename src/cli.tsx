#!/usr/bin/env node
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { Autosaver, saveProblems } from '@gfargo/tsoundkit/autosave'
import { LOOKS } from '@gfargo/tsoundkit/fx'
import { MessageBoard } from '@gfargo/tsoundkit/messages'
import {
  MIDI_OFF,
  midiReason,
  openMidiInput,
  readMidiSetting,
} from '@gfargo/tsoundkit/midi-input'
import { commandProblem } from '@gfargo/tsoundkit/players'
import { latencyProblem, settingsPath } from '@gfargo/tsoundkit/settings'
import {
  boundKeysHelp,
  keysHelpText,
  settingsHelpText,
} from '@gfargo/tsoundkit/help-text'
import { renderApp } from '@gfargo/tsoundkit/start'
import { endProcess, runUntilExit } from '@gfargo/tsoundkit/terminal'
import { applyTheme } from '@gfargo/tsoundkit/theme'
import { remindOfUpdate } from '@gfargo/tsoundkit/updates'
import { checkTerminal, readFlags } from '@gfargo/tsoundkit/cli'
import { MAX_SYNC_TEMPO, MIN_SYNC_TEMPO } from '@gfargo/tsoundkit/sync'
import meow from 'meow'
import React from 'react'
import { runDemo } from './demo.js'
import { startEngine } from './engine/client.js'
import { answers, socketPathProblem } from './engine/hub.js'
import {
  clampTempo,
  findLook,
  FIRST_LOOK,
  type FxState,
  fromLook,
  initialState,
  isChanged,
  loadStateFile,
  serializeState,
  SHOW_LOOK,
  statePath,
  stripOf,
} from './engine/state.js'
import { FLAGS, LAUNCH } from './flags.js'
import { fxAddress } from './link/protocol.js'
import { outputNameProblem } from './output.js'
import { renderFile } from './render.js'
import { FX_KEYS, OWN_KEYS } from './keys.js'
import { readSettings, saveMidiKnobs } from './settings.js'
import App, { type AppEvent, type EngineLink } from './ui/app.js'
import { helpSections } from './ui/help.js'
import type { MidiKnobs } from './ui/midi-knobs.js'

/* eslint-disable unicorn/no-incorrect-template-string-interpolation -- the help shows literal {rate} placeholders */
/**
The --help text. Built only for --help, once the keys setting is applied,
so it lists the keys as the user bound them.
*/
const helpText = (): string =>
  `
  Usage
    $ tfx                       Open the effects hub
    $ tfx --demo                Open it with a demo band playing through it
    $ tfx render <in.wav> [out.wav]
                                Put a file through a look and write the result
    $ tfx looks                 List the looks
    $ tfx demo                  Play the demo band on its own, for a tFx
                                running in another terminal

  Options
    --look, -l       Look to start on: ${LOOKS.map((look) => look.name).join(', ')}
                     (default: the one you left on)
    --tempo, -t      Tempo in BPM, for the echo
    --output         Sound output to use: pacat, aplay, sox, ffplay, ..., or none
    --stream         Custom command that plays raw audio from stdin,
                     e.g. "pacat --raw --rate={rate} --channels={channels}"
    --latency        Output latency in seconds
    --sync           Follow the tempo of tBass, tDrums, tPiano or tBand
                     running with --sync, so the echo stays on the beat
    --midi           Which MIDI controllers move the settings: auto (default:
                     every one plugged in, now or later), off, or part of a
                     device's name, such as --midi nanokontrol. Add parts
                     of the device to hear only those: auto:knobs, or
                     launchkey:knobs+faders (or buttons)
    --demo           Start the demo band too; it joins the shared beat
                     (--sync) and follows the tempo
    --force          With render: replace the file if it already exists

  How it works
    Each app plays its own dry sound and sends a copy to tFx, which plays
    the reverb and echo back in time with it. A look sets the Space reverb,
    the Echo delay, the master chain and every app's sends at once.

${settingsHelpText({
  boundKeys: true,
  file: settingsPath('tfx'),
  flags: ['output', 'stream', 'latency', 'midi'],
  example: '{"output": "sox"}',
  keysExample: { action: 'help', key: 'h' },
  more: `The sound you leave tFx on is kept in ${statePath()}.`,
})}

  MIDI knobs
    Pick a setting, press L and move a knob or slider of a MIDI controller:
    it moves that setting from then on, once it reaches where the setting
    is. L then Backspace clears it. They are kept as "midiKnobs" in the
    settings file. On a controller tFx knows, such as a Launchkey or an MPK
    mini, the first eight knobs start on Space and Echo. The faders are the
    apps' own volumes, which show here as they move. Notes, the pedal and the pitch wheel do nothing.

  Colors
    tFx picks dark or light colors from the terminal's background; set
    "theme" to choose. Set NO_COLOR to draw without colors. The cursor is
    then underlined.
${keysHelpText(helpSections())}
`

const cli = readFlags(
  (_argv, help = '') =>
    meow(help, {
      importMeta: import.meta,
      flags: FLAGS,
    }),
  {
    ...LAUNCH,
    help: boundKeysHelp(
      FX_KEYS,
      { file: settingsPath('tfx'), own: OWN_KEYS, app: 'tFx' },
      helpText
    ),
  }
)
/* eslint-enable unicorn/no-incorrect-template-string-interpolation -- end of help text */

const fail = (message: string): never => {
  console.error(message)
  process.exit(1)
}

const flagProblem =
  latencyProblem(cli.flags.latency) ??
  outputNameProblem(cli.flags.output) ??
  commandProblem('--stream', cli.flags.stream)
if (flagProblem !== undefined) {
  fail(flagProblem)
}

const midiProblem = midiReason(cli.flags.midi)
if (midiProblem !== undefined) {
  fail(`--midi ${midiProblem}`)
}

const askedTempo = cli.flags.tempo
if (
  askedTempo !== undefined &&
  !(askedTempo >= MIN_SYNC_TEMPO && askedTempo <= MAX_SYNC_TEMPO)
) {
  fail(
    `--tempo must be a number of beats per minute from ${MIN_SYNC_TEMPO} to ${MAX_SYNC_TEMPO}`
  )
}

const look = cli.flags.look === undefined ? undefined : findLook(cli.flags.look)
if (look === undefined && cli.flags.look !== undefined) {
  fail(
    `There's no look called "${cli.flags.look}". The looks are ${LOOKS.map((each) => each.name).join(', ')}.`
  )
}

// Checked after the flags, so a mistyped flag in a script is named as such
// rather than as a missing terminal.
checkTerminal(LAUNCH)

const { settings, knobs, problems: settingsProblems } = readSettings()
const outputOptions = {
  prefer: cli.flags.output ?? settings.output,
  stream: cli.flags.stream ?? settings.stream,
  latency: cli.flags.latency ?? settings.latency,
  playerBuffer: settings.playerBuffer,
}

// The flag each output option comes from, to pass on to the demo band.
// playerBuffer has no flag: the band reads it from the settings file.
const FLAG_FOR = {
  prefer: 'output',
  stream: 'stream',
  latency: 'latency',
} as const

const stateFile = statePath()
const startState = (): {
  state: FxState
  keep?: boolean
  /**
  Whether it's the look tFx starts on by itself, with none saved or asked for.
  */
  unpicked: boolean
  problem?: string
  short?: string
} => {
  const first =
    cli.flags.demo || cli.input[0] === 'render' ? SHOW_LOOK : FIRST_LOOK
  const unpicked = look === undefined && !fs.existsSync(stateFile)
  const loaded = loadStateFile(stateFile, initialState(first))
  let { state } = loaded
  if (look !== undefined) {
    state = fromLook(look, state)
  }

  if (cli.flags.tempo !== undefined) {
    state = { ...state, tempo: clampTempo(cli.flags.tempo) }
  }

  return loaded.problem === undefined
    ? { state, keep: loaded.keep, unpicked }
    : {
        state,
        keep: loaded.keep,
        unpicked,
        problem: loaded.problem,
        ...(loaded.short !== undefined && { short: loaded.short }),
      }
}

const [command, ...words] = cli.input

const listLooks = () => {
  const width = Math.max(...LOOKS.map((each) => each.name.length))
  for (const [index, each] of LOOKS.entries()) {
    console.log(
      `${index + 1}  ${each.name.padEnd(width)}  ${each.description}  (sends: Space ${Math.round(each.sendA * 100)}%, Echo ${Math.round(each.sendB * 100)}%)`
    )
  }
}

const renderCommand = () => {
  const [input, given] = words
  if (input === undefined) {
    fail('Usage: tfx render <in.wav> [out.wav] [--look <name>]')
  }

  const { state } = startState()
  const output =
    given ??
    `${path.basename(input!, path.extname(input!))}-${state.look.toLowerCase()}.wav`
  if (!output.toLowerCase().endsWith('.wav')) {
    fail(`${output} should end in .wav`)
  }

  let bytes: Uint8Array
  try {
    bytes = fs.readFileSync(input!)
  } catch (error) {
    fail(`Couldn't read ${input}: ${(error as Error).message}`)
  }

  const strip = stripOf(state, 'file')
  let wav: Uint8Array
  try {
    wav = renderFile(bytes!, {
      state,
      sendA: strip.sendA,
      sendB: strip.sendB,
    })
  } catch (error) {
    fail(`Couldn't use ${input}: ${(error as Error).message}`)
  }

  try {
    fs.writeFileSync(output, wav!, { flag: cli.flags.force ? 'w' : 'wx' })
  } catch (error) {
    fail(
      (error as NodeJS.ErrnoException).code === 'EEXIST'
        ? `${output} is already there. Add --force to replace it.`
        : `Couldn't write ${output}: ${(error as Error).message}`
    )
  }

  console.log(
    `Wrote ${output} through the ${state.look} look${state.edited ? ', as you changed it' : ''}`
  )
}

const demoCommand = async () => {
  const demo = await runDemo({
    ...outputOptions,
    tempo: startState().state.tempo,
    sync: true,
  })
  if (demo.problems.length > 0 && demo.output.kind !== 'stream') {
    console.error(`Sound: ${demo.problems.join('; ')}`)
  }

  if (demo.syncProblem !== undefined) {
    console.error(demo.syncProblem)
  }

  // Started by tFx --demo, the band has no terminal of its own to talk to.
  if (process.send === undefined) {
    console.log(
      `The demo band is playing (sound: ${demo.output.name}). It sends to tFx when one is open, and joins the shared beat. Ctrl+C stops it.`
    )
  }

  let stopping = false
  const stop = (code: number) => () => {
    if (stopping) {
      process.exit(code)
    }

    stopping = true
    demo.close()
    endProcess(code)
  }

  for (const [signal, code] of [
    ['SIGINT', 130],
    ['SIGQUIT', 131],
    ['SIGTERM', 143],
    ['SIGHUP', 129],
  ] as const) {
    process.on(signal, stop(code))
  }

  // Started by tFx --demo: stop when that tFx goes, however it goes, even
  // when it had no chance to stop the band itself.
  process.on('disconnect', stop(0))
  // The player keeps the process alive until a signal stops it.
}

/**
The demo band as its own process, as an app would be. It stops when tFx
does: on quit, on a signal, on a crash (the IPC channel closes), and while
tFx is suspended it is paused too.
*/
const startBand = (
  tempo: number,
  onStopped: (reason: string) => void
): {
  pause(paused: boolean): void
  stop(): void
} => {
  const bin = fileURLToPath(new URL('bin.js', import.meta.url))
  const passed = Object.entries(FLAG_FOR).flatMap(([name, flag]) => {
    const value = outputOptions[name as keyof typeof FLAG_FOR]
    return value === undefined ? [] : [`--${flag}`, String(value)]
  })
  const band: ChildProcess = spawn(
    process.execPath,
    [bin, 'demo', '--tempo', String(tempo), ...passed],
    { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] }
  )
  let errors = ''
  band.stderr?.setEncoding('utf8')
  band.stderr?.on('data', (chunk: string) => {
    errors = (errors + chunk).slice(-2000)
  })
  let stopping = false
  band.on('error', (error) => {
    if (!stopping) {
      onStopped(`The demo band couldn't start: ${error.message}`)
    }
  })
  band.on('exit', (code, signal) => {
    if (stopping) {
      return
    }

    const last = errors.trim().split('\n').at(-1) ?? ''
    onStopped(
      `The demo band stopped (${signal ?? `exit ${code}`})${last === '' ? '' : `: ${last}`}`
    )
  })
  // Its sound problems are said on its stderr; only an exit matters here.
  band.unref()
  band.channel?.unref()
  return {
    pause(paused) {
      if (!stopping && band.exitCode === null) {
        band.kill(paused ? 'SIGSTOP' : 'SIGCONT')
      }
    },
    stop() {
      if (stopping) {
        return
      }

      stopping = true
      if (band.exitCode === null) {
        // A stopped band can't act on SIGTERM until it goes on again.
        band.kill('SIGCONT')
        band.kill('SIGTERM')
      }

      if (band.connected) {
        band.disconnect()
      }
    },
  }
}

const hubCommand = async () => {
  const {
    state: initial,
    keep: keepFile,
    unpicked,
    problem: stateProblem,
    short: stateShort,
  } = startState()
  // A second tFx would fight the first for the socket and the state file,
  // so it stops before taking over the screen.
  const address = fxAddress()
  const pathProblem = socketPathProblem(address)
  if (pathProblem !== undefined) {
    fail(pathProblem)
  }

  if (await answers(address)) {
    fail('tFx is already running in another terminal')
  }

  await applyTheme(settings.theme)

  const listeners = new Set<(message: AppEvent) => void>()
  const tell = (message: AppEvent) => {
    for (const listener of listeners) {
      listener(message)
    }
  }

  // The demo band joins the shared beat, so tFx joins it too.
  const sync = cli.flags.sync || cli.flags.demo
  const engine = startEngine(
    { ...outputOptions, state: initial, sync, address },
    tell
  )

  const link: EngineLink = {
    send(message) {
      engine.send(message)
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }

  const band = cli.flags.demo
    ? startBand(initial.tempo, (reason) => {
        tell({ type: 'demoStopped', reason })
      })
    : undefined

  const board = new MessageBoard()
  let latest = initial
  // A look nobody picked isn't saved, or a first demo's would open the next
  // jam, and a first jam's would silence the demo.
  let worthSaving = !unpicked
  const saver = new Autosaver({
    file: stateFile,
    // A file that couldn't be read or copied aside is left alone.
    content: () =>
      keepFile === true || !worthSaving ? undefined : serializeState(latest),
    saved: stateProblem === undefined ? serializeState(initial) : undefined,
    ...saveProblems(board, {
      text: (error) => `Couldn't save to ${stateFile}: ${error.message}`,
      short: "Couldn't save the sound",
    }),
  })

  const onState = (state: FxState) => {
    latest = state
    worthSaving ||= isChanged(state, initial, { tempo: !sync })
    saver.change()
  }

  // MIDI controllers move the settings, those plugged in later too. Without
  // MIDI on the machine tFx runs on, and says so only when a device was asked
  // for.
  const wantedMidi = cli.flags.midi ?? settings.midi
  const { input: midi, problem: noDevice } = await openMidiInput({
    ...(wantedMidi !== undefined && { want: wantedMidi }),
  })

  const onMidiKnobs = (changed: MidiKnobs) => {
    try {
      const copy = saveMidiKnobs(changed)
      board.resolve('midi-knobs')
      if (copy !== undefined) {
        board.notice(`Couldn't read settings.json, so it was kept as ${copy}`)
      }
    } catch (error) {
      board.problem(
        `Couldn't save the MIDI knobs to ${settingsPath('tfx')}: ${(error as Error).message}`,
        { id: 'midi-knobs', short: "Couldn't save the MIDI knobs" }
      )
    }
  }

  const problems = [
    ...(noDevice === undefined ? [] : [{ text: noDevice, id: 'midi' }]),
    ...(settingsProblems.length > 0
      ? [`Settings: ${settingsProblems.join('; ')}`]
      : []),
    ...(stateProblem === undefined
      ? []
      : [{ text: stateProblem, short: stateShort }]),
  ]

  let app: ReturnType<typeof renderApp> | undefined
  try {
    app = renderApp(
      <App
        initial={initial}
        engine={link}
        problems={problems}
        messages={board}
        sync={sync}
        demo={cli.flags.demo}
        midi={midi}
        noMidi={
          readMidiSetting(wantedMidi ?? '').device.toLowerCase() === MIDI_OFF
            ? 'MIDI is off: start tFx with --midi auto to use a controller'
            : "MIDI can't be used on this computer"
        }
        midiKnobs={knobs}
        onState={onState}
        onMidiKnobs={onMidiKnobs}
        onSuspend={(suspended) => {
          band?.pause(suspended)
        }}
      />
    )
  } catch (error) {
    midi?.close()
    band?.stop()
    await engine.close()
    throw error
  }

  // Looked up in the background, once a day, and quiet when there's nothing new.
  void remindOfUpdate({
    app: 'tFx',
    from: import.meta.url,
    say(text) {
      board.notice(text)
    },
  })

  await runUntilExit(app, async () => {
    // An open MIDI device keeps the process alive.
    midi?.close()
    band?.stop()
    try {
      saver.close()
    } finally {
      await engine.close()
    }

    if (saver.problem !== undefined) {
      try {
        console.error(`Couldn't save to ${stateFile}: ${saver.problem.message}`)
      } catch {
        // The terminal may already be gone.
      }

      return false
    }

    return true
  })
}

switch (command) {
  case 'looks': {
    listLooks()
    process.exit(0)
    break
  }

  case 'render': {
    renderCommand()
    process.exit(0)
    break
  }

  case 'demo': {
    await demoCommand()
    break
  }

  case undefined: {
    await hubCommand()
    break
  }

  default: {
    fail(`tfx doesn't know "${command}". See tfx --help.`)
  }
}
