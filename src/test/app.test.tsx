import { type SoundState } from '@gfargo/tsoundkit/header'
import anyTest, { type ExecutionContext } from 'ava'
import { syncMessages } from '@gfargo/tsoundkit/sync'
import { render } from 'ink-testing-library'
import React from 'react'
import type { Snapshot, ToEngine } from '../engine/engine.js'
import { type FxState, initialState, stripOf } from '../engine/state.js'
import App, {
  type AppEvent,
  type EngineLink,
  footerText,
  looksLine,
  rackLayout,
} from '../ui/app.js'
import { renderSized } from './sized.js'

// One screen at a time: the frames are timed, and many at once run slow.
const test = anyTest.serial

/**
The frame's text without its colours and styles.
*/
const plain = (text = '') =>
  text
    .split(String.fromCodePoint(27))
    .map((part, index) =>
      index === 0 ? part : part.slice(part.indexOf('m') + 1)
    )
    .join('')

const delay = async (ms = 100) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const fakeEngine = () => {
  const sent: ToEngine[] = []
  const listeners = new Set<(message: AppEvent) => void>()
  const link: EngineLink = {
    send(message) {
      sent.push(message)
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
  const tell = (message: AppEvent) => {
    for (const listener of listeners) {
      listener(message)
    }
  }

  return { link, sent, tell }
}

test('with no apps the rack says how to hear something', async (t) => {
  const { link } = fakeEngine()
  const app = render(<App initial={initialState('Dub')} engine={link} />)
  await delay()
  const frame = plain(app.lastFrame())
  t.regex(frame, /tFx/v)
  t.regex(frame, /Dub/v)
  t.regex(frame, /No apps are sending yet/v)
  t.regex(frame, /tfx --demo/v)
  t.regex(frame, /Space/v)
  app.unmount()
})

test('apps that join show as rows, and keys turn their sends', async (t) => {
  const { link, sent, tell } = fakeEngine()
  const saved: FxState[] = []
  const app = render(
    <App
      initial={initialState('Dub')}
      engine={link}
      onState={(state) => {
        saved.push(state)
      }}
    />
  )
  await delay()
  tell({
    type: 'ready',
    output: 'sox',
    sound: { player: 'sox' },
    problems: [],
    address: 'x',
  })
  tell({ type: 'join', strip: 'drums', app: 'tdrums' })
  tell({ type: 'join', strip: 'bass', app: 'tbass' })
  await delay()
  let frame = plain(app.lastFrame())
  t.regex(frame, /drums/v)
  t.regex(frame, /bass/v)
  // A player that works isn't worth a word in the header.
  t.notRegex(frame, /sound:/v)
  // An app's sends are in its own row, with no panel under the buses.
  t.notRegex(frame, /drums sends/v)
  app.stdin.write(']')
  await delay()
  frame = plain(app.lastFrame())
  t.regex(frame, /Dub\*/v)
  t.notRegex(frame, /edited/v)
  const last = sent.findLast((message) => message.type === 'state')
  t.truthy(last)
  t.true(saved.length > 0)
  app.unmount()
})

test('Tab picks a knob and ← → turn it', async (t) => {
  const { link } = fakeEngine()
  const app = render(<App initial={initialState('Dub')} engine={link} />)
  await delay()
  app.stdin.write('\t')
  await delay()
  app.stdin.write('\u{1B}[C')
  await delay()
  t.regex(plain(app.lastFrame()), /Dub\*/v)
  app.unmount()
})

test('on an app, Tab picks its Echo send in the row and → turns it', async (t) => {
  const { link, tell } = fakeEngine()
  const saved: FxState[] = []
  const app = render(
    <App
      initial={initialState('Dub')}
      engine={link}
      onState={(state) => {
        saved.push(state)
      }}
    />
  )
  await delay()
  tell({ type: 'join', strip: 'drums', app: 'tdrums' })
  await delay()
  // The cursor stays on Space as the app joins; ↑ goes up to it.
  app.stdin.write('\u{1B}[A')
  await delay()
  app.stdin.write('\t')
  await delay()
  app.stdin.write('\u{1B}[C')
  await delay()
  const last = saved.at(-1)!
  const start = initialState('Dub')
  t.is(stripOf(last, 'drums').sendA, stripOf(start, 'drums').sendA)
  t.true(stripOf(last, 'drums').sendB > stripOf(start, 'drums').sendB)
  app.unmount()
})

test('the cursor stays on its app as another leaves', async (t) => {
  const { link, tell } = fakeEngine()
  const saved: FxState[] = []
  const app = render(
    <App
      initial={initialState('Dub')}
      engine={link}
      onState={(state) => {
        saved.push(state)
      }}
    />
  )
  await delay()
  tell({ type: 'join', strip: 'drums', app: 'tdrums' })
  tell({ type: 'join', strip: 'bass', app: 'tbass' })
  await delay()
  // From Space up to bass.
  app.stdin.write('\u{1B}[A')
  await delay()
  tell({ type: 'leave', strip: 'drums' })
  tell({ type: 'join', strip: 'keys', app: 'tpiano' })
  await delay()
  app.stdin.write(']')
  await delay()
  const last = saved.at(-1)!
  const start = initialState('Dub')
  t.true(stripOf(last, 'bass').sendA > stripOf(start, 'bass').sendA)
  t.is(stripOf(last, 'keys').sendA, stripOf(start, 'keys').sendA)
  app.unmount()
})

test('a look key that replaces your changes says so, and Ctrl+Y brings them back', async (t) => {
  const { link } = fakeEngine()
  const app = render(<App initial={initialState('Dub')} engine={link} />)
  await delay()
  app.stdin.write('\t')
  await delay()
  app.stdin.write(']')
  await delay()
  app.stdin.write('5')
  await delay()
  let frame = plain(app.lastFrame())
  t.regex(frame, /Wash replaced your changed Dub; Ctrl\+Y brings it back/v)
  t.notRegex(frame, /Wash\*/v)
  app.stdin.write('\u{19}')
  await delay()
  frame = plain(app.lastFrame())
  t.regex(frame, /Dub\*/v)
  t.regex(frame, /Brought back your changed Dub/v)
  app.unmount()
})

test('a mute isn’t an edit to the look', async (t) => {
  const { link, tell } = fakeEngine()
  const app = render(<App initial={initialState('Dub')} engine={link} />)
  await delay()
  tell({ type: 'join', strip: 'drums', app: 'tdrums' })
  await delay()
  app.stdin.write('\u{1B}[A')
  await delay()
  app.stdin.write('m')
  await delay()
  const frame = plain(app.lastFrame())
  t.regex(frame, /muted/v)
  t.notRegex(frame, /Dub\*/v)
  app.unmount()
})

test('the help lists the new keys and says R keeps mutes', async (t) => {
  const { link } = fakeEngine()
  const app = render(<App initial={initialState()} engine={link} />)
  await delay()
  app.stdin.write('?')
  await delay()
  const frame = plain(app.lastFrame())
  t.regex(frame, /Shift\+Tab/v)
  t.regex(frame, /muted apps/v)
  t.notRegex(frame, /Space +mute/v)
  app.unmount()
})

test('a look key changes the look', async (t) => {
  const { link } = fakeEngine()
  const app = render(<App initial={initialState('Dub')} engine={link} />)
  await delay()
  app.stdin.write('5')
  await delay()
  t.regex(plain(app.lastFrame()), /Wash/v)
  app.stdin.write(',')
  await delay()
  t.regex(plain(app.lastFrame()), /Lo-fi/v)
  app.unmount()
})

test('the help lists the keys and closes again', async (t) => {
  const { link } = fakeEngine()
  const app = render(<App initial={initialState()} engine={link} />)
  await delay()
  app.stdin.write('?')
  await delay()
  t.regex(plain(app.lastFrame()), /jump to a look/v)
  app.stdin.write('?')
  await delay()
  t.notRegex(plain(app.lastFrame()), /jump to a look/v)
  app.unmount()
})

test('a hub that couldn’t start says why', async (t) => {
  const { link, tell } = fakeEngine()
  const app = render(<App initial={initialState()} engine={link} />)
  await delay()
  tell({ type: 'failed', reason: 'tFx is already running' })
  await delay()
  t.regex(plain(app.lastFrame()), /already running/v)
  app.unmount()
})

const strip = (name: string, delayMs = 0) => ({
  name,
  app: name,
  peak: 0.3,
  delayMs,
  late: 0,
  blocks: 10,
})

const sixteen = Array.from({ length: 16 }, (_, index) => `app${index + 1}`)

for (const [columns, rows] of [
  [56, 18],
  [60, 24],
  [80, 24],
] as const) {
  test(`16 apps and a bus picked fit in ${columns}x${rows}`, async (t) => {
    const { link, tell } = fakeEngine()
    const screen = renderSized(
      <App initial={initialState('Dub')} engine={link} />,
      columns,
      rows
    )
    await delay()
    tell({
      type: 'failed',
      reason:
        'tFx is already running in another terminal. Quit that one first, or use it.',
    })
    for (const name of sixteen) {
      tell({ type: 'join', strip: name, app: name })
    }

    await delay()
    // The cursor stayed on Space as the apps joined; down to Echo.
    await screen.type('\u{1B}[B')
    let lines = screen.lines()
    t.true(lines.length <= rows, screen.frame())
    t.regex(lines[0]!, /tFx/v)
    t.true(
      lines.every((line) => [...line].length <= columns),
      screen.frame()
    )
    t.regex(screen.frame(), /Echo bus/v)
    t.regex(screen.frame(), /\+\d+ more/v)
    t.regex(lines.at(-1)!, /\? help/v)
    // Back up to the first app: still fits, and that app shows.
    await screen.type(...Array.from({ length: 20 }, () => '\u{1B}[A'))
    lines = screen.lines()
    t.true(lines.length <= rows, screen.frame())
    t.regex(screen.frame(), /▸ app1 /v)
    screen.unmount()
  })
}

test('the rows are shared out so nothing runs off the screen', (t) => {
  for (const height of [18, 19, 20, 24, 40]) {
    for (const apps of [0, 1, 3, 16]) {
      for (const busKnobs of [0, 3, 9]) {
        const layout = rackLayout({
          height,
          apps,
          cursorApp: busKnobs === 0 && apps > 0 ? apps - 1 : -1,
          busKnobs,
          extraLines: height === 18 ? 1 : 0,
        })
        const used =
          11 +
          (height === 18 ? 1 : 0) +
          Math.max(layout.appRows, layout.emptyLines) +
          (layout.panelKnobs > 0 ? layout.panelKnobs + 2 : 0) +
          (layout.description ? 1 : 0)
        t.true(
          used <= height,
          JSON.stringify({ height, apps, busKnobs, layout })
        )
        t.true(layout.appRows <= apps)
      }
    }
  }
})

test('a window too small says so, and the keys behind it rest', async (t) => {
  const { link } = fakeEngine()
  const saved: FxState[] = []
  const screen = renderSized(
    <App
      initial={initialState('Dub')}
      engine={link}
      onState={(state) => {
        saved.push(state)
      }}
    />,
    40,
    10
  )
  await delay()
  t.regex(screen.frame(), /tFx needs a bigger window/v)
  t.regex(screen.frame(), /The effects keep playing/v)
  await screen.type('5')
  t.is(saved.length, 0)
  screen.unmount()
})

test('the footer keeps "? help" and says how to quit', (t) => {
  t.regex(footerText(78), /Ctrl\+C quit {2}\? help$/v)
  for (const width of [54, 58, 30, 8]) {
    t.true(footerText(width).endsWith('? help'))
    t.true(footerText(width).length <= Math.max(width, 6))
  }
})

test('a narrow look line keeps the numbers and the current name', (t) => {
  const parts = looksLine({ current: 'Dub', edited: true, width: 58 })
  t.deepEqual(
    parts.map((part) => part.text),
    ['1', '2', ' 3 Dub* ', '4', '5', '6', '7']
  )
  const wide = looksLine({ current: 'Dub', edited: false, width: 120 })
  t.is(wide[0]!.text, '1 Dry')
})

test('the shared beat says when tFx couldn’t join it', async (t) => {
  const { link, tell } = fakeEngine()
  const app = render(<App sync initial={initialState()} engine={link} />)
  await delay()
  t.regex(plain(app.lastFrame()), /sync: joining/v)
  tell({ type: 'sync', link: 'off' })
  tell({
    type: 'problem',
    id: 'sync',
    text: `${syncMessages.unreachable('tFx')} (nope)`,
    short: syncMessages.unreachable('tFx'),
  })
  await delay()
  const frame = plain(app.lastFrame())
  t.regex(frame, /sync: off/v)
  t.regex(
    frame,
    /! Couldn't reach the other apps to sync, so tFx plays on its own \(nope\)/v
  )
  app.unmount()
})

test('a player that gives up shows in the header, and its problem stays until Esc', async (t) => {
  const { link, tell } = fakeEngine()
  const app = render(<App initial={initialState()} engine={link} />)
  await delay()
  tell({
    type: 'ready',
    output: 'sox',
    sound: { player: 'sox' },
    problems: [],
    address: 'x',
  })
  tell({ type: 'problem', id: 'player', text: 'sox stopped; no other player' })
  tell({
    type: 'player',
    output: 'off',
    sound: { player: 'sox', failed: true },
  })
  await delay()
  let frame = plain(app.lastFrame())
  t.regex(frame, /sound: sox failed/v)
  t.regex(frame, /! sox stopped/v)
  app.stdin.write('\u{1B}[B')
  await delay(200)
  t.regex(
    plain(app.lastFrame()),
    /! sox stopped/v,
    'a key doesn’t wipe a problem'
  )
  app.stdin.write('\u{1B}')
  await delay(200)
  frame = plain(app.lastFrame())
  t.notRegex(frame, /! sox stopped/v)
  t.regex(frame, /sound: sox failed/v)
  app.unmount()
})

const soundHeader = async (
  t: ExecutionContext,
  sound: SoundState,
  expected: RegExp,
  other: RegExp
) => {
  const { link, tell } = fakeEngine()
  const app = render(<App initial={initialState()} engine={link} />)
  await delay()
  tell({ type: 'ready', output: 'off', sound, problems: [], address: 'x' })
  await delay()
  const frame = plain(app.lastFrame())
  t.regex(frame, expected)
  t.notRegex(frame, other)
  app.unmount()
}

test('the header says sound: off for --output none', async (t) => {
  await soundHeader(t, { off: true }, /sound: off/v, /sound: no player/v)
})

test('the header says sound: no player when none was found', async (t) => {
  await soundHeader(t, { noPlayer: true }, /sound: no player/v, /sound: off/v)
})

test('a player that works says nothing in the header', async (t) => {
  const { link, tell } = fakeEngine()
  const app = render(<App initial={initialState()} engine={link} />)
  await delay()
  tell({
    type: 'ready',
    output: 'sox',
    sound: { player: 'sox' },
    problems: [],
    address: 'x',
  })
  await delay()
  t.notRegex(plain(app.lastFrame()), /sound:/v)
  app.unmount()
})

test('start-up problems show and are kept in the help', async (t) => {
  const { link } = fakeEngine()
  const app = render(
    <App
      initial={initialState()}
      engine={link}
      problems={[
        'state.json isn’t a tFx state file; kept as state.broken-20261219-120000.json.',
      ]}
    />
  )
  await delay()
  t.regex(plain(app.lastFrame()), /! state\.json/v)
  app.stdin.write('?')
  await delay()
  // The notes are on the help's last page; ↓ turns to it.
  app.stdin.write('\u{1B}[B')
  await delay()
  t.regex(plain(app.lastFrame()), /state\.broken-/v)
  app.unmount()
})

test('a demo band that stops says so', async (t) => {
  const { link, tell } = fakeEngine()
  const app = render(<App demo initial={initialState()} engine={link} />)
  await delay()
  t.regex(plain(app.lastFrame()), /demo band is joining/v)
  tell({ type: 'demoStopped', reason: 'The demo band stopped (exit 1): boom' })
  await delay()
  const frame = plain(app.lastFrame())
  t.regex(frame, /demo band stopped/v)
  t.regex(frame, /! The demo band stopped \(exit 1\): boom/v)
  t.notRegex(frame, /joining/v)
  app.unmount()
})

test('effects in time show nothing in LAG; late ones show how late', async (t) => {
  const { link, tell } = fakeEngine()
  const app = render(<App initial={initialState()} engine={link} />)
  await delay()
  tell({ type: 'join', strip: 'drums', app: 'tdrums' })
  tell({ type: 'join', strip: 'bass', app: 'tbass' })
  const snapshot: Snapshot = {
    strips: [strip('drums', 0), strip('bass', 12.4)],
    meters: { space: 0.2, echo: 0.2, master: 1.2 },
  }
  tell({ type: 'snapshot', snapshot })
  await delay()
  const frame = plain(app.lastFrame())
  t.notRegex(frame, /in time/v)
  t.regex(frame, /\+12 ms/v)
  t.regex(frame, /Master .*clip/v)
  app.unmount()
})

test('a bus’s settings go on to a second page of knobs', async (t) => {
  const { link } = fakeEngine()
  const app = render(<App initial={initialState('Wash')} engine={link} />)
  await delay()
  t.regex(plain(app.lastFrame()), /Space bus {2}1\/\d/v)
  for (let index = 0; index < 4; index++) {
    app.stdin.write('\t')
    // eslint-disable-next-line no-await-in-loop -- one key at a time
    await delay(30)
  }

  await delay()
  t.regex(plain(app.lastFrame()), /Space bus {2}2\/\d/v)
  app.unmount()
})

test('with the help open, ↑ ↓ don’t move the Rack behind it', async (t) => {
  const { link } = fakeEngine()
  const saved: FxState[] = []
  const app = render(
    <App
      initial={initialState()}
      engine={link}
      onState={(state) => {
        saved.push(state)
      }}
    />
  )
  await delay()
  app.stdin.write('?')
  await delay()
  app.stdin.write('\u{1B}[B')
  app.stdin.write(']')
  app.stdin.write('5')
  await delay()
  t.is(saved.length, 0)
  app.stdin.write('\u{1B}')
  await delay()
  t.regex(plain(app.lastFrame()), /BUS/v)
  app.unmount()
})
