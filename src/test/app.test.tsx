import test from 'ava'
import { render } from 'ink-testing-library'
import React from 'react'
import type { FromEngine, ToEngine } from '../engine/engine.js'
import { type FxState, initialState } from '../engine/state.js'
import App, { type EngineLink } from '../ui/app.js'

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
  const listeners = new Set<(message: FromEngine) => void>()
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
  const tell = (message: FromEngine) => {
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
    noPlayer: false,
    problems: [],
    address: 'x',
  })
  tell({ type: 'join', strip: 'drums', app: 'tdrums' })
  tell({ type: 'join', strip: 'bass', app: 'tbass' })
  await delay()
  let frame = plain(app.lastFrame())
  t.regex(frame, /drums/v)
  t.regex(frame, /bass/v)
  t.regex(frame, /sound: sox/v)
  t.regex(frame, /drums sends/v)
  app.stdin.write(']')
  await delay()
  frame = plain(app.lastFrame())
  t.regex(frame, /Dub \(edited\)/v)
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
  t.regex(plain(app.lastFrame()), /Dub \(edited\)/v)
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
