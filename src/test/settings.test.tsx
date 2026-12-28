import fs from 'node:fs'
import path from 'node:path'
import anyTest from 'ava'
import { applyKeysSetting } from '@gfargo/tsoundkit/keymap'
import { delay, plain, temporaryFolder } from '@gfargo/tsoundkit/testing'
import { render } from 'ink-testing-library'
import React from 'react'
import { initialState } from '../engine/state.js'
import { FX_KEYS } from '../keys.js'
import { readSettings, saveMidiKnobs } from '../settings.js'
import App, { type EngineLink, footerText } from '../ui/app.js'
import { fixedHelpNotes, helpSections } from '../ui/help.js'
import { actionFor } from '../ui/rack.js'

// The keys setting changes FX_KEYS in place, so one test at a time, each
// putting the keys back after.
const test = anyTest.serial

test.afterEach.always(() => {
  applyKeysSetting(FX_KEYS, undefined)
})

const settingsFile = (settings: unknown): string => {
  const folder = temporaryFolder('tfx-settings-')
  const file = path.join(folder, 'settings.json')
  fs.writeFileSync(file, JSON.stringify(settings))
  return file
}

const quietEngine: EngineLink = {
  send() {
    // Nothing to play to.
  },
  subscribe() {
    return () => {
      // Nothing to stop.
    }
  },
}

const appRow = (keys: string) =>
  helpSections()
    .find(([title]) => title === 'App')?.[1]
    .find(([each]) => each === keys)

test('a player in the settings has no effect in tFx, and says so', (t) => {
  const { settings, problems } = readSettings(
    settingsFile({ player: 'afplay', output: 'sox' })
  )
  t.is(settings.output, 'sox')
  t.false(Object.hasOwn(settings, 'player'))
  t.is(problems.length, 1)
  t.regex(problems[0]!, /"player".*has no effect in tFx/v)
})

test('playerBuffer is read, and one out of range is turned down', (t) => {
  t.is(readSettings(settingsFile({ playerBuffer: 2 })).settings.playerBuffer, 2)
  const { settings, problems } = readSettings(settingsFile({ playerBuffer: 9 }))
  t.is(settings.playerBuffer, undefined)
  t.regex(problems.join('\n'), /playerBuffer/v)
})

test('a bound key shows in the footer and the help, and does the action', (t) => {
  const { problems } = readSettings(
    settingsFile({ keys: { help: 'h', bringBack: 'Ctrl+B', tempoUp: 'k' } })
  )
  t.deepEqual(problems, [])
  t.regex(footerText(78), /Ctrl\+C quit {2}H help$/v)
  t.truthy(appRow('H'))
  t.is(appRow('?, /'), undefined)
  t.true(fixedHelpNotes().some((note) => note.includes('Ctrl+B brings back')))
  t.true(fixedHelpNotes().some((note) => note.includes('- K here')))
  t.deepEqual(actionFor('h', {}), { type: 'help' })
  t.is(actionFor('?', {}), undefined)
  t.deepEqual(actionFor('b', { ctrl: true }), { type: 'bringBack' })
  t.is(actionFor('y', { ctrl: true }), undefined)
  // The tempo keys step by 5 with Shift wherever they are.
  t.deepEqual(actionFor('k', {}), { type: 'tempo', step: 1 })
  t.deepEqual(actionFor('K', { shift: true }), { type: 'tempo', step: 5 })
  t.is(actionFor('=', {}), undefined)
})

test('the screen shows a bound key, and the key opens the help', async (t) => {
  readSettings(settingsFile({ keys: { help: 'h' } }))
  const app = render(<App initial={initialState()} engine={quietEngine} />)
  await delay(100)
  t.regex(plain(app.lastFrame()), /H help/v)
  app.stdin.write('h')
  await delay(100)
  t.regex(plain(app.lastFrame()), /Keys|Rack/v)
  t.regex(plain(app.lastFrame()), /pick an app or a bus/v)
  app.unmount()
})

test('a key that clashes is refused with a start-up problem', async (t) => {
  const file = settingsFile({ keys: { help: 'm' } })
  const { problems } = readSettings(file)
  t.is(problems.length, 1)
  t.regex(
    problems[0]!,
    /^"keys" in .*settings\.json: help can't be on M: M already does ".*" in tFx, so help stays on \?/v
  )
  t.regex(footerText(78), /\? help$/v)
  t.deepEqual(actionFor('m', {}), { type: 'toggle' })

  const app = render(
    <App
      initial={initialState()}
      engine={quietEngine}
      problems={[`Settings: ${problems.join('; ')}`]}
    />
  )
  await delay(100)
  t.regex(plain(app.lastFrame()), /! Settings: "keys" in /v)
  // In full in the help's notes, on its last page.
  app.stdin.write('?')
  await delay(100)
  app.stdin.write('\u{1B}[B')
  await delay(100)
  t.regex(
    plain(app.lastFrame()).replaceAll(/\s+/gv, ' '),
    /help can't be on M/v
  )
  app.unmount()
})

test('none of tFx’s own keys can be taken', (t) => {
  for (const key of [
    'Up',
    'Down',
    'Left',
    'Right',
    'Shift+Right',
    'Tab',
    'Shift+Tab',
    '[',
    ']',
    '{',
    '}',
    ',',
    '.',
    'r',
    'Shift+R',
    'M',
    'l',
    '1',
    '7',
  ]) {
    const { problems } = readSettings(settingsFile({ keys: { help: key } }))
    t.is(problems.length, 1, `help on ${key}`)
    t.regex(
      problems[0]!,
      /already does ".*" in tFx, so help stays on/v,
      `help on ${key}`
    )
  }
})

test('keys tFx leaves free can be bound', (t) => {
  for (const key of ['h', '8', '9', 'Shift+1', '<', 'Space', 'Enter']) {
    const { problems } = readSettings(settingsFile({ keys: { tapTempo: key } }))
    t.deepEqual(problems, [], `tapTempo on ${key}`)
  }
})

test('quit and suspend stay put, and tFx has no record', (t) => {
  const { problems } = readSettings(
    settingsFile({ keys: { quit: 'q', suspend: 's', record: 'Enter' } })
  )
  t.is(problems.length, 3)
  t.regex(problems.join('\n'), /quit always stays on Ctrl\+C/v)
  t.regex(problems.join('\n'), /suspend always stays on Ctrl\+Z/v)
  t.regex(problems.join('\n'), /tFx has no record/v)
  t.deepEqual(actionFor('c', { ctrl: true }), { type: 'quit' })
})

test('midi names a device, and a blank one is turned down', (t) => {
  t.is(readSettings(settingsFile({})).settings.midi, undefined)
  t.is(readSettings(settingsFile({ midi: 'keystep' })).settings.midi, 'keystep')
  const { problems } = readSettings(settingsFile({ midi: ' ' }))
  t.regex(problems.join('\n'), /"midi" .*must be auto, off or part/v)
})

test('learned knobs are kept in the file beside the other settings', (t) => {
  const file = settingsFile({ output: 'sox', other: 1 })
  const knobs = {
    'space.return': { device: 'Pads', channel: 1, controller: 21 },
    'echo.return': 'none',
  } as const
  t.is(saveMidiKnobs(knobs, file), undefined)
  t.deepEqual(readSettings(file).knobs, knobs)
  saveMidiKnobs({}, file)
  t.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {
    output: 'sox',
    other: 1,
  })
})
