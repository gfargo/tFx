import { type SoundState } from '@gfargo/tsoundkit/header'
import anyTest, { type ExecutionContext } from 'ava'
import { syncMessages } from '@gfargo/tsoundkit/sync'
import { delay, kittyKey, plain } from '@gfargo/tsoundkit/testing'
import { renderSized } from '@gfargo/tsoundkit/testing/ink'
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

// One screen at a time: the frames are timed, and many at once run slow.
const test = anyTest.serial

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
  await delay(100)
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
  await delay(100)
  tell({
    type: 'ready',
    output: 'sox',
    sound: { player: 'sox' },
    problems: [],
    address: 'x',
  })
  tell({ type: 'join', strip: 'drums', app: 'tdrums' })
  tell({ type: 'join', strip: 'bass', app: 'tbass' })
  await delay(100)
  let frame = plain(app.lastFrame())
  t.regex(frame, /drums/v)
  t.regex(frame, /bass/v)
  // A player that works isn't worth a word in the header.
  t.notRegex(frame, /sound:/v)
  // An app's sends are in its own row, with no panel under the buses.
  t.notRegex(frame, /drums sends/v)
  app.stdin.write(']')
  await delay(100)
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
  await delay(100)
  app.stdin.write('\t')
  await delay(100)
  app.stdin.write('\u{1B}[C')
  await delay(100)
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
  await delay(100)
  tell({ type: 'join', strip: 'drums', app: 'tdrums' })
  await delay(100)
  // The cursor stays on Space as the app joins; ↑ goes up to it.
  app.stdin.write('\u{1B}[A')
  await delay(100)
  app.stdin.write('\t')
  await delay(100)
  app.stdin.write('\u{1B}[C')
  await delay(100)
  const last = saved.at(-1)!
  const start = initialState('Dub')
  t.is(stripOf(last, 'drums').sendA, stripOf(start, 'drums').sendA)
  t.true(stripOf(last, 'drums').sendB > stripOf(start, 'drums').sendB)
  app.unmount()
})

test('an app that says its volume can be turned and muted from its row', async (t) => {
  const { link, sent, tell } = fakeEngine()
  const app = render(<App initial={initialState('Dub')} engine={link} />)
  const levels = () => sent.filter((message) => message.type === 'level')
  await delay(100)
  tell({ type: 'join', strip: 'tdrums', app: 'tdrums' })
  tell({ type: 'join', strip: 'old', app: 'old' })
  tell({
    type: 'level',
    strip: 'tdrums',
    level: { volume: 0.64, muted: false },
  })
  await delay(100)
  t.regex(plain(app.lastFrame()), /tdrums .*64%/v)
  t.notRegex(plain(app.lastFrame()), /Dub\*/v)
  t.deepEqual(levels(), [])
  app.stdin.write('\u{1B}[A')
  app.stdin.write('\u{1B}[A')
  app.stdin.write('\u{1B}[A')
  app.stdin.write('\u{1B}[A')
  app.stdin.write('\u{1B}[A')
  await delay(100)
  app.stdin.write('[')
  app.stdin.write('m')
  await delay(100)
  const frame = plain(app.lastFrame())
  t.regex(frame, /▸ tdrums .*62%.*muted/v)
  // Neither is a change to the look.
  t.notRegex(frame, /Dub\*/v)
  t.deepEqual(levels(), [
    { type: 'level', strip: 'tdrums', level: { volume: 0.62, id: 1 } },
    { type: 'level', strip: 'tdrums', level: { muted: true } },
  ])
  // Its fader moved before it heard that: the answer to it is on its way.
  tell({ type: 'level', strip: 'tdrums', level: { volume: 0.9, heard: 0 } })
  await delay(100)
  t.regex(plain(app.lastFrame()), /tdrums .*62%/v)
  tell({ type: 'level', strip: 'tdrums', level: { volume: 0.62, heard: 1 } })
  tell({ type: 'level', strip: 'tdrums', level: { volume: 0.7, heard: 1 } })
  await delay(100)
  t.regex(plain(app.lastFrame()), /tdrums .*70%/v)
  tell({ type: 'level', strip: 'tdrums', level: { volume: 0.62 } })
  await delay(100)
  // Another look keeps both, and tells the app nothing.
  app.stdin.write('.')
  await delay(100)
  t.regex(plain(app.lastFrame()), /tdrums .*62%.*muted/v)
  t.is(levels().length, 2)
  app.unmount()
})

test('S plays one app by itself, a newcomer waits, and it ends with its app', async (t) => {
  const { link, sent, tell } = fakeEngine()
  const kept: Array<Record<string, boolean>> = []
  const app = render(
    <App
      initial={initialState('Dub')}
      engine={link}
      onState={({ strips }) => {
        kept.push(
          Object.fromEntries(
            Object.entries(strips).map(([name, { muted }]) => [name, muted])
          )
        )
      }}
    />
  )
  const mutes = () =>
    sent.flatMap((message) =>
      message.type === 'level' && message.level.muted !== undefined
        ? `${message.strip} ${message.level.muted}`
        : []
    )
  const join = (strip: string) => {
    tell({ type: 'join', strip, app: strip })
    tell({ type: 'level', strip, level: { volume: 0.5, muted: false } })
  }

  await delay(100)
  app.stdin.write('s')
  await delay(100)
  t.regex(plain(app.lastFrame()), /No apps to solo yet/v)
  join('tdrums')
  join('tbass')
  await delay(100)
  app.stdin.write('s')
  await delay(100)
  t.regex(plain(app.lastFrame()), /pick one with ↑ first/v)
  for (let press = 0; press < 5; press++) {
    app.stdin.write('\u{1B}[A')
  }

  await delay(100)
  app.stdin.write('s')
  await delay(100)
  t.regex(plain(app.lastFrame()), /tdrums .*solo/v)
  t.regex(plain(app.lastFrame()), /tbass .*muted/v)
  t.deepEqual(mutes(), ['tbass true'])
  // Moving the cursor sends nothing and keeps nothing.
  const [messages, states] = [sent.length, kept.length]
  app.stdin.write('\u{1B}[B')
  app.stdin.write('\u{1B}[A')
  await delay(100)
  t.deepEqual([sent.length, kept.length], [messages, states])
  join('tpiano')
  await delay(100)
  t.deepEqual(mutes(), ['tbass true', 'tpiano true'])
  tell({ type: 'leave', strip: 'tdrums' })
  await delay(100)
  t.deepEqual(mutes().slice(2).toSorted(), ['tbass false', 'tpiano false'])
  t.notRegex(plain(app.lastFrame()), /solo$|muted/mv)
  // The mutes of a solo are never kept for the next time.
  t.true(kept.every((each) => Object.values(each).every((muted) => !muted)))
  app.unmount()
})

test('the rows follow the faders, and the cursor stays on its app', async (t) => {
  const { link, tell } = fakeEngine()
  const app = render(<App initial={initialState('Dub')} engine={link} />)
  await delay(100)
  for (const strip of ['tpiano', 'tdrums']) {
    tell({ type: 'join', strip, app: strip })
  }

  await delay(100)
  for (let press = 0; press < 5; press++) {
    app.stdin.write('\u{1B}[A')
  }

  await delay(100)
  t.regex(plain(app.lastFrame()), /▸ tpiano[\s\S]*tdrums/v)
  tell({ type: 'level', strip: 'tpiano', level: { volume: 1, fader: 2 } })
  tell({ type: 'level', strip: 'tdrums', level: { volume: 1, fader: 1 } })
  await delay(100)
  t.regex(plain(app.lastFrame()), /tdrums[\s\S]*▸ tpiano/v)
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
  await delay(100)
  tell({ type: 'join', strip: 'drums', app: 'tdrums' })
  tell({ type: 'join', strip: 'bass', app: 'tbass' })
  await delay(100)
  // From Space up to bass.
  app.stdin.write('\u{1B}[A')
  await delay(100)
  tell({ type: 'leave', strip: 'drums' })
  tell({ type: 'join', strip: 'keys', app: 'tpiano' })
  await delay(100)
  app.stdin.write(']')
  await delay(100)
  const last = saved.at(-1)!
  const start = initialState('Dub')
  t.true(stripOf(last, 'bass').sendA > stripOf(start, 'bass').sendA)
  t.is(stripOf(last, 'keys').sendA, stripOf(start, 'keys').sendA)
  app.unmount()
})

test('a look key that replaces your changes says so, and Ctrl+Y brings them back', async (t) => {
  const { link } = fakeEngine()
  const app = render(<App initial={initialState('Dub')} engine={link} />)
  await delay(100)
  app.stdin.write('\t')
  await delay(100)
  app.stdin.write(']')
  await delay(100)
  app.stdin.write('5')
  await delay(100)
  let frame = plain(app.lastFrame())
  t.regex(frame, /Wash replaced your changed Dub; Ctrl\+Y brings it back/v)
  t.notRegex(frame, /Wash\*/v)
  app.stdin.write('\u{19}')
  await delay(100)
  frame = plain(app.lastFrame())
  t.regex(frame, /Dub\*/v)
  t.regex(frame, /Brought back your changed Dub/v)
  app.unmount()
})

test('a mute isn’t an edit to the look', async (t) => {
  const { link, tell } = fakeEngine()
  const app = render(<App initial={initialState('Dub')} engine={link} />)
  await delay(100)
  tell({ type: 'join', strip: 'drums', app: 'tdrums' })
  await delay(100)
  app.stdin.write('\u{1B}[A')
  await delay(100)
  app.stdin.write('m')
  await delay(100)
  const frame = plain(app.lastFrame())
  t.regex(frame, /muted/v)
  t.notRegex(frame, /Dub\*/v)
  app.unmount()
})

test('the help lists the new keys and says R keeps volumes and mutes', async (t) => {
  const { link } = fakeEngine()
  const app = render(<App initial={initialState()} engine={link} />)
  await delay(100)
  app.stdin.write('?')
  await delay(100)
  const frame = plain(app.lastFrame())
  t.regex(frame, /Shift\+Tab/v)
  t.regex(frame, /mutes\s+stay/v)
  t.notRegex(frame, /Space +mute/v)
  app.unmount()
})

test('a look key changes the look', async (t) => {
  const { link } = fakeEngine()
  const app = render(<App initial={initialState('Dub')} engine={link} />)
  await delay(100)
  app.stdin.write('5')
  await delay(100)
  t.regex(plain(app.lastFrame()), /Wash/v)
  app.stdin.write(',')
  await delay(100)
  t.regex(plain(app.lastFrame()), /Lo-fi/v)
  app.unmount()
})

test('the help lists the keys and closes again', async (t) => {
  const { link } = fakeEngine()
  const app = render(<App initial={initialState()} engine={link} />)
  await delay(100)
  app.stdin.write('?')
  await delay(100)
  t.regex(plain(app.lastFrame()), /jump to a look/v)
  app.stdin.write('?')
  await delay(100)
  t.notRegex(plain(app.lastFrame()), /jump to a look/v)
  app.unmount()
})

test('a hub that couldn’t start says why', async (t) => {
  const { link, tell } = fakeEngine()
  const app = render(<App initial={initialState()} engine={link} />)
  await delay(100)
  tell({ type: 'failed', reason: 'tFx is already running' })
  await delay(100)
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
    await delay(100)
    tell({
      type: 'failed',
      reason:
        'tFx is already running in another terminal. Quit that one first, or use it.',
    })
    for (const name of sixteen) {
      tell({ type: 'join', strip: name, app: name })
    }

    await delay(100)
    // The cursor stayed on Space as the apps joined; down to Echo.
    await screen.press('\u{1B}[B')
    let lines = screen.lines()
    t.true(lines.length <= rows, screen.frame())
    t.regex(lines[0]!, /tFx/v)
    t.true(
      lines.every((line) => [...line].length <= columns),
      screen.frame()
    )
    t.regex(screen.frame(), /Echo bus/v)
    t.regex(screen.frame(), columns === 56 ? /LAG \+14/v : /\+\d+ more/v)
    t.regex(lines.at(-1)!, /\? help/v)
    // Back up to the first app: still fits, and that app shows.
    await screen.press(...Array.from({ length: 20 }, () => '\u{1B}[A'))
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

test('every app of a small jam has its row before more knobs show', (t) => {
  t.like(rackLayout({ height: 18, apps: 3, cursorApp: -1, busKnobs: 9 }), {
    appRows: 3,
    panelKnobs: 2,
  })
  t.like(rackLayout({ height: 24, apps: 3, cursorApp: -1, busKnobs: 9 }), {
    appRows: 3,
    panelKnobs: 4,
    description: true,
  })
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
  await delay(100)
  t.regex(screen.frame(), /tFx needs a bigger window/v)
  t.regex(screen.frame(), /The effects keep playing/v)
  await screen.press('5')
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
  await delay(100)
  t.regex(plain(app.lastFrame()), /sync: joining/v)
  tell({ type: 'sync', link: 'off' })
  tell({
    type: 'problem',
    id: 'sync',
    text: `${syncMessages.unreachable('tFx')} (nope)`,
    short: syncMessages.unreachable('tFx'),
  })
  await delay(100)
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
  await delay(100)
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
  await delay(100)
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
  await delay(100)
  tell({ type: 'ready', output: 'off', sound, problems: [], address: 'x' })
  await delay(100)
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
  await delay(100)
  tell({
    type: 'ready',
    output: 'sox',
    sound: { player: 'sox' },
    problems: [],
    address: 'x',
  })
  await delay(100)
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
  await delay(100)
  t.regex(plain(app.lastFrame()), /! state\.json/v)
  app.stdin.write('?')
  await delay(100)
  // The notes are on the help's last page; ↓ turns to it.
  app.stdin.write('\u{1B}[B')
  await delay(100)
  t.regex(plain(app.lastFrame()), /state\.broken-/v)
  app.unmount()
})

test('a demo band that stops says so', async (t) => {
  const { link, tell } = fakeEngine()
  const app = render(<App demo initial={initialState()} engine={link} />)
  await delay(100)
  t.regex(plain(app.lastFrame()), /demo band is joining/v)
  tell({ type: 'demoStopped', reason: 'The demo band stopped (exit 1): boom' })
  await delay(100)
  const frame = plain(app.lastFrame())
  t.regex(frame, /demo band stopped/v)
  t.regex(frame, /! The demo band stopped \(exit 1\): boom/v)
  t.notRegex(frame, /joining/v)
  app.unmount()
})

test('effects in time show nothing in LAG; late ones show how late', async (t) => {
  const { link, tell } = fakeEngine()
  const app = render(<App initial={initialState()} engine={link} />)
  await delay(100)
  tell({ type: 'join', strip: 'drums', app: 'tdrums' })
  tell({ type: 'join', strip: 'bass', app: 'tbass' })
  const snapshot: Snapshot = {
    strips: [strip('drums', 0), strip('bass', 12.4)],
    meters: { space: 0.2, echo: 0.2, master: 1.2 },
  }
  tell({ type: 'snapshot', snapshot })
  await delay(100)
  const frame = plain(app.lastFrame())
  t.notRegex(frame, /in time/v)
  t.regex(frame, /\+12 ms/v)
  t.regex(frame, /Master .*clip/v)
  app.unmount()
})

test('a bus’s settings go on to a second page of knobs', async (t) => {
  const { link } = fakeEngine()
  const app = render(<App initial={initialState('Wash')} engine={link} />)
  await delay(100)
  t.regex(plain(app.lastFrame()), /Space bus {2}1\/\d/v)
  for (let index = 0; index < 4; index++) {
    app.stdin.write('\t')
    // eslint-disable-next-line no-await-in-loop -- one key at a time
    await delay(30)
  }

  await delay(100)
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
  await delay(100)
  app.stdin.write('?')
  await delay(100)
  app.stdin.write('\u{1B}[B')
  app.stdin.write(']')
  app.stdin.write('5')
  await delay(100)
  t.is(saved.length, 0)
  app.stdin.write('\u{1B}')
  await delay(100)
  t.regex(plain(app.lastFrame()), /BUS/v)
  app.unmount()
})

test('kitty keys act once per press: a release or a held key doesn’t undo it', async (t) => {
  const { link, tell } = fakeEngine()
  const app = render(<App initial={initialState('Dub')} engine={link} />)
  await delay(100)
  tell({ type: 'join', strip: 'drums', app: 'tdrums' })
  await delay(100)
  app.stdin.write(kittyKey('Up'))
  app.stdin.write(kittyKey('Up', 'release'))
  await delay(100)
  app.stdin.write(kittyKey('m'))
  app.stdin.write(kittyKey('m', 'repeat'))
  app.stdin.write(kittyKey('m', 'repeat'))
  app.stdin.write(kittyKey('m', 'release'))
  await delay(100)
  t.regex(plain(app.lastFrame()), /muted/v)
  app.stdin.write(kittyKey('/', 'press', { shift: true }))
  app.stdin.write(kittyKey('/', 'release', { shift: true }))
  await delay(100)
  t.regex(plain(app.lastFrame()), /jump to a look/v)
  app.stdin.write(kittyKey('Escape'))
  app.stdin.write(kittyKey('Escape', 'release'))
  await delay(100)
  t.notRegex(plain(app.lastFrame()), /jump to a look/v)
  app.unmount()
})

test('a held arrow keeps turning the knob in kitty terminals', async (t) => {
  const { link } = fakeEngine()
  const app = render(<App initial={initialState('Dub')} engine={link} />)
  await delay(100)
  app.stdin.write('\t')
  await delay(100)
  const before = plain(app.lastFrame())
  app.stdin.write(kittyKey('Right'))
  await delay(50)
  const once = plain(app.lastFrame())
  app.stdin.write(kittyKey('Right', 'repeat'))
  app.stdin.write(kittyKey('Right', 'repeat'))
  await delay(50)
  const held = plain(app.lastFrame())
  app.stdin.write(kittyKey('Right', 'release'))
  await delay(50)
  t.not(once, before)
  t.not(held, once)
  t.is(plain(app.lastFrame()), held)
  app.unmount()
})

/**
Whether the app has exited after Ctrl+C's release, and after its press.
*/
const quitsOnCtrlC = async (help: boolean) => {
  const { link } = fakeEngine()
  let exited = false
  // Ink unmounts the whole screen when the app exits.
  function Watch() {
    React.useEffect(
      () => () => {
        exited = true
      },
      []
    )
    return null
  }

  const app = render(
    <>
      <Watch />
      <App initial={initialState('Dub')} engine={link} />
    </>
  )
  await delay(100)
  if (help) {
    app.stdin.write('?')
    await delay(100)
  }

  const helpShown = plain(app.lastFrame()).includes('jump to a look')
  app.stdin.write(kittyKey('c', 'release', { ctrl: true }))
  await delay(50)
  const afterRelease = exited
  app.stdin.write(kittyKey('c', 'press', { ctrl: true }))
  await delay(50)
  const afterPress = exited
  app.unmount()
  return { helpShown, afterRelease, afterPress }
}

test('Ctrl+C quits from the rack, and its release does nothing', async (t) => {
  t.deepEqual(await quitsOnCtrlC(false), {
    helpShown: false,
    afterRelease: false,
    afterPress: true,
  })
})

test('Ctrl+C quits from the help', async (t) => {
  t.deepEqual(await quitsOnCtrlC(true), {
    helpShown: true,
    afterRelease: false,
    afterPress: true,
  })
})
