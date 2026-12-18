#!/usr/bin/env node
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { render } from 'ink'
import { LOOKS } from '@gfargo/tsoundkit/fx'
import { commandProblem } from '@gfargo/tsoundkit/players'
import {
  latencyProblem,
  loadSettings,
  settingsPath,
  SHARED_SETTING_CHECKS,
  SHARED_SETTINGS,
} from '@gfargo/tsoundkit/settings'
import meow from 'meow'
import React from 'react'
import { runDemo } from './demo.js'
import { startEngine } from './engine/client.js'
import type { FromEngine } from './engine/engine.js'
import {
  clampTempo,
  findLook,
  type FxState,
  fromLook,
  initialState,
  loadState,
  saveState,
  statePath,
  stripOf,
} from './engine/state.js'
import { FLAGS } from './flags.js'
import { outputNameProblem } from './output.js'
import { renderFile } from './render.js'
import App, { type EngineLink } from './ui/app.js'
import { HELP_SECTIONS } from './ui/help.js'

/* eslint-disable unicorn/no-incorrect-template-string-interpolation -- the help shows literal {rate} placeholders */
const cli = meow(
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
    --demo           Start the demo band too; it joins the shared beat
                     (--sync) and follows the tempo
    --force          With render: replace the file if it already exists

  How it works
    Each app plays its own dry sound and sends a copy to tFx, which plays
    the reverb and echo back in time with it. A look sets the Space reverb,
    the Echo delay, the master chain and every app's sends at once.

  Settings
    Defaults for --output, --stream and --latency can be kept in
    ${settingsPath('tfx')}
    as JSON, e.g. {"output": "sox"}. The sound you leave tFx on is kept in
    ${statePath()}.

  Colors
    Set NO_COLOR to draw without colors. The cursor is then underlined.
${HELP_SECTIONS.map(
  ([title, keys]) =>
    `\n  Keys: ${title.toLowerCase()}\n${keys
      .map(([key, what]) => `    ${key.padEnd(17)}${what}`)
      .join('\n')}`
).join('\n')}
`,
  {
    importMeta: import.meta,
    flags: FLAGS,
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

if (cli.flags.tempo !== undefined && !Number.isFinite(cli.flags.tempo)) {
  fail('--tempo must be a number of beats per minute')
}

const look = cli.flags.look === undefined ? undefined : findLook(cli.flags.look)
if (look === undefined && cli.flags.look !== undefined) {
  fail(
    `There's no look called "${cli.flags.look}". The looks are ${LOOKS.map((each) => each.name).join(', ')}.`
  )
}

const { values: settings, problems: settingsProblems } = loadSettings(
  settingsPath('tfx'),
  SHARED_SETTINGS,
  { checks: SHARED_SETTING_CHECKS }
)
const outputOptions = {
  prefer: cli.flags.output ?? settings.output,
  streamCommand: cli.flags.stream ?? settings.stream,
  latency: cli.flags.latency ?? settings.latency,
}

// The flag each output option comes from, to pass on to the demo band.
const FLAG_FOR = {
  prefer: 'output',
  streamCommand: 'stream',
  latency: 'latency',
} as const

const stateFile = statePath()
const startState = (): FxState => {
  let state = loadState(stateFile, initialState())
  if (look !== undefined) {
    state = fromLook(look, state)
  }

  if (cli.flags.tempo !== undefined) {
    state = { ...state, tempo: clampTempo(cli.flags.tempo) }
  }

  return state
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

  const state = startState()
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

  console.log(`Wrote ${output} through the ${state.look} look`)
}

const demoCommand = async () => {
  const demo = await runDemo({
    ...outputOptions,
    tempo: startState().tempo,
    sync: true,
  })
  if (demo.problems.length > 0 && demo.output.noPlayer) {
    console.error(`Sound: ${demo.problems.join('; ')}`)
  }

  if (demo.syncProblem !== undefined) {
    console.error(demo.syncProblem)
  }

  console.log(
    `The demo band is playing (sound: ${demo.output.name}). It sends to tFx when one is open, and joins the shared beat. Ctrl+C stops it.`
  )
  const stop = () => {
    demo.close()
    setTimeout(() => process.exit(0), 150)
  }

  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  process.once('SIGHUP', stop)
  // The player keeps the process alive until a signal stops it.
}

const hubCommand = async () => {
  const initial = startState()
  const listeners = new Set<(message: FromEngine) => void>()
  // The demo band joins the shared beat, so tFx joins it too.
  const sync = cli.flags.sync || cli.flags.demo
  const engine = startEngine(
    { ...outputOptions, state: initial, sync },
    (message) => {
      for (const listener of listeners) {
        listener(message)
      }
    }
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

  // The demo band runs as its own process, as an app would.
  let band: ChildProcess | undefined
  if (cli.flags.demo) {
    const bin = fileURLToPath(new URL('bin.js', import.meta.url))
    const passed = Object.entries(outputOptions).flatMap(([name, value]) =>
      value === undefined
        ? []
        : [`--${FLAG_FOR[name as keyof typeof outputOptions]}`, String(value)]
    )
    band = spawn(
      process.execPath,
      [bin, 'demo', '--tempo', String(initial.tempo), ...passed],
      { stdio: 'ignore' }
    )
  }

  let latest = initial
  let saveTimer: NodeJS.Timeout | undefined
  let saveProblem: string | undefined
  const save = () => {
    clearTimeout(saveTimer)
    saveTimer = undefined
    try {
      saveState(stateFile, latest)
      saveProblem = undefined
    } catch (error) {
      saveProblem = `Couldn't save to ${stateFile}: ${(error as Error).message}`
    }
  }

  const onState = (state: FxState) => {
    latest = state
    clearTimeout(saveTimer)
    saveTimer = setTimeout(save, 1000)
  }

  // Ink asks the terminal about key-release support as soon as it starts;
  // switching to raw mode early keeps the answer off the screen.
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true)
  }

  const app = render(
    <App
      initial={initial}
      engine={link}
      notice={
        settingsProblems.length > 0
          ? `Settings: ${settingsProblems.join('; ')}`
          : undefined
      }
      sync={sync}
      demo={cli.flags.demo}
      onState={onState}
    />,
    {
      alternateScreen: true,
      exitOnCtrlC: false,
      incrementalRendering: true,
    }
  )

  const shutDown = async (): Promise<boolean> => {
    band?.kill('SIGTERM')
    if (saveTimer !== undefined) {
      save()
    }

    await engine.close()

    if (saveProblem !== undefined) {
      try {
        console.error(saveProblem)
      } catch {
        // The terminal may already be gone.
      }

      return false
    }

    return true
  }

  for (const [signal, code] of [
    ['SIGHUP', 129],
    ['SIGTERM', 143],
  ] as const) {
    process.once(signal, () => {
      app.unmount()
      void shutDown().then((saved) => {
        process.exit(saved ? code : 1)
      })
    })
  }

  await app.waitUntilExit()
  process.exit((await shutDown()) ? 0 : 1)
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
