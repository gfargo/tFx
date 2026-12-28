import process from 'node:process'
import anyTest from 'ava'
import type { MidiInputListener } from '@gfargo/tsoundkit/midi-input'
import { eventually, plain } from '@gfargo/tsoundkit/testing'
import { renderSized } from '@gfargo/tsoundkit/testing/ink'
import React from 'react'
import type { ToEngine } from '../engine/engine.js'
import { type FxState, initialState, stripOf } from '../engine/state.js'
import App, { type AppEvent, type AppProps } from '../ui/app.js'
import type { MidiKnobs } from '../ui/midi-knobs.js'

// One screen at a time, as in app.test.tsx.
const test = anyTest.serial

const DOWN = '\u{1B}[B'
const BACKSPACE = '\u{7F}'
const pads = (controller: number) => ({
  device: 'Pads',
  channel: 1,
  controller,
})

/**
TFx with a MIDI controller the test turns.
*/
const start = async (
  props: Partial<AppProps> = {},
  { columns = 90, rows = 30, midi = true, device = 'Pads' } = {}
) => {
  const devices = [device]
  let listener: MidiInputListener | undefined
  let tell: ((event: AppEvent) => void) | undefined
  const sent: ToEngine[] = []
  const saved: FxState[] = []
  const learned: MidiKnobs[] = []
  const app = renderSized(
    <App
      engine={{
        send(message) {
          sent.push(message)
        },
        subscribe(next) {
          tell = next
          return () => {
            tell = undefined
          }
        },
      }}
      initial={initialState('Dub')}
      midi={
        midi
          ? {
              devices,
              listen(next) {
                listener = next
                return () => {
                  listener = undefined
                }
              },
            }
          : undefined
      }
      onMidiKnobs={(knobs) => {
        learned.push(knobs)
      }}
      onState={(state) => {
        saved.push(state)
      }}
      {...props}
    />,
    columns,
    rows
  )
  const frame = () => plain(app.lastFrame()).replaceAll(/\s+/gv, ' ')
  const shows = async (text: string) => eventually(() => frame().includes(text))
  await eventually(
    () => tell !== undefined && (!midi || listener !== undefined)
  )
  return {
    ...app,
    sent,
    saved,
    learned,
    frame,
    shows,
    listening: () => listener !== undefined,
    tell(event: AppEvent) {
      tell?.(event)
    },
    turn(controller: number, value: number) {
      listener?.event?.({
        type: 'control',
        device,
        channel: 0,
        controller,
        value,
      })
    },
    play() {
      listener?.event?.({
        type: 'noteOn',
        device: 'Pads',
        channel: 0,
        key: 'a',
        note: 60,
        velocity: 90,
      })
      listener?.event?.({ type: 'pedal', down: true })
      listener?.event?.({
        type: 'pitchBend',
        device: 'Pads',
        channel: 0,
        value: 1,
      })
    },
    plug(connected: string[], gone: string[]) {
      devices.splice(0, devices.length, ...connected)
      listener?.devices?.({ connected, gone })
    },
  }
}

test('L then a knob puts it on the setting, and it moves it', async (t) => {
  const app = await start()
  t.true(await app.shows('midi: Pads'))
  app.stdin.write('l')
  t.true(await app.shows('Move a knob to put it on Space return'))
  // The return is at 80%; the knob is far below it.
  app.turn(21, 10)
  t.true(await app.shows('CC 21 moves Space return. Space return is at 80%'))
  t.true(app.frame().includes('turn CC 21 up to reach it'))
  t.deepEqual(app.learned, [{ 'space.return': pads(21) }])
  t.true(app.frame().includes('80% CC 21'))
  t.is(app.saved.length, 0)
  app.turn(21, 102)
  app.turn(21, 64)
  t.true(await eventually(() => app.saved.at(-1)?.returns.space === 0.5))
  t.true(await app.shows('Dub*'))
  t.true(await app.shows('CC 21 moves Space return'))
  t.false(app.frame().includes('to reach it'))
  app.unmount()
  t.false(app.listening())
})

test('a knob learned before works at once, wherever the cursor is', async (t) => {
  const app = await start({ midiKnobs: { 'echo.return': pads(7) } })
  app.turn(7, 102)
  app.turn(7, 0)
  t.true(await app.shows('Echo return: 0%'))
  t.true(await eventually(() => app.saved.at(-1)?.returns.echo === 0))
  app.unmount()
})

test('a knob turned fast is saved and sent a few times, not each time', async (t) => {
  const app = await start({ midiKnobs: { 'space.return': pads(7) } })
  const before = app.sent.length
  for (let value = 102; value >= 0; value--) {
    app.turn(7, value)
  }

  t.true(await eventually(() => app.saved.at(-1)?.returns.space === 0))
  t.true(app.saved.length <= 3)
  t.true(app.sent.length - before <= 3)
  app.unmount()
})

test('a knob on an app’s send waits for the app', async (t) => {
  const app = await start({ midiKnobs: { 'send.drums.echo': pads(3) } })
  app.turn(3, 100)
  t.true(await app.shows("drums to Echo isn't there to turn now"))
  t.is(app.saved.length, 0)
  app.tell({ type: 'join', strip: 'drums', app: 'tdrums' })
  t.true(await app.shows('1 app'))
  app.turn(3, 44)
  app.turn(3, 127)
  t.true(
    await eventually(() => {
      const last = app.saved.at(-1)
      return last !== undefined && stripOf(last, 'drums').sendB === 1
    })
  )
  app.unmount()
})

test('Backspace clears a knob, and Esc only stops waiting', async (t) => {
  const app = await start({ midiKnobs: { 'space.return': pads(7) } })
  app.stdin.write('l')
  t.true(await app.shows('Backspace clears CC 7'))
  app.stdin.write('\u{1B}')
  t.true(await eventually(() => !app.frame().includes('Backspace clears')))
  t.false(app.sent.some((message) => message.type === 'panic'))
  t.deepEqual(app.learned, [])
  app.stdin.write('l')
  t.true(await app.shows('Backspace clears CC 7'))
  app.stdin.write(BACKSPACE)
  t.true(await app.shows('CC 7 no longer moves Space return'))
  t.deepEqual(app.learned, [{ 'space.return': 'none' }])
  app.unmount()
})

test('another key stops waiting and does what it does', async (t) => {
  const app = await start()
  app.stdin.write('l')
  t.true(await app.shows('Move a knob'))
  app.stdin.write(DOWN)
  t.true(await app.shows('Echo bus'))
  t.false(app.frame().includes('Move a knob'))
  app.turn(5, 60)
  t.true(await app.shows("CC 5 isn't on a setting"))
  t.deepEqual(app.learned, [])
  app.unmount()
})

test('a knob put on another setting leaves the first', async (t) => {
  const app = await start({ midiKnobs: { 'space.return': pads(7) } })
  app.stdin.write(DOWN)
  t.true(await app.shows('Echo bus'))
  app.stdin.write('l')
  t.true(await app.shows('put it on Echo return'))
  app.turn(7, 102)
  t.true(await app.shows('CC 7 moves Echo return, not Space return'))
  t.deepEqual(app.learned, [{ 'echo.return': pads(7) }])
  app.unmount()
})

test('notes, the pedal and the pitch wheel do nothing', async (t) => {
  const app = await start()
  app.stdin.write('l')
  t.true(await app.shows('Move a knob'))
  const before = app.sent.length
  app.play()
  // A knob after them is the first thing learned.
  app.turn(9, 102)
  t.true(await app.shows('CC 9 moves Space return'))
  t.is(app.sent.length, before)
  app.unmount()
})

test('a controller plugged in or out is named', async (t) => {
  const app = await start({
    problems: [{ text: 'No MIDI device matches "keys" yet', id: 'midi' }],
  })
  t.true(await app.shows('! No MIDI device matches'))
  app.plug([], ['Pads'])
  t.true(await app.shows('Pads unplugged'))
  t.false(app.frame().includes('midi: Pads'))
  app.stdin.write('l')
  t.true(await app.shows('Plug in a MIDI controller and move a knob'))
  app.stdin.write('l')
  app.plug(['Keys'], [])
  t.true(await app.shows('Keys connected'))
  t.true(app.frame().includes('midi: Keys'))
  t.false(app.frame().includes('No MIDI device'))
  app.unmount()
})

test('without MIDI, L says why, and can still clear a knob', async (t) => {
  const app = await start(
    { noMidi: 'MIDI is off', midiKnobs: { 'echo.return': pads(7) } },
    { midi: false }
  )
  t.false(app.frame().includes('midi'))
  app.stdin.write('l')
  t.true(await app.shows('MIDI is off'))
  app.stdin.write(DOWN)
  t.true(await app.shows('Echo bus'))
  app.stdin.write('l')
  t.true(await app.shows('Backspace clears CC 7'))
  app.stdin.write(BACKSPACE)
  t.true(await eventually(() => app.learned.length === 1))
  app.unmount()
})

test('the help lists the knobs', async (t) => {
  const app = await start(
    { midiKnobs: { 'space.return': pads(7) } },
    { columns: 120, rows: 60 }
  )
  app.stdin.write('?')
  t.true(await app.shows('MIDI knobs: CC 7 Space return'))
  app.unmount()
})

const LAUNCHKEY = 'Launchkey MK3 49'

test('a known device’s knobs and faders work before any is learned', async (t) => {
  const app = await start({}, { device: LAUNCHKEY })
  t.true(await app.shows('80% Knob 1'))
  app.turn(21, 10)
  t.true(await app.shows('Space return is at 80%: turn Knob 1 up'))
  t.is(app.saved.length, 0)
  app.turn(21, 102)
  app.turn(21, 64)
  t.true(await eventually(() => app.saved.at(-1)?.returns.space === 0.5))
  // The faders wait for the apps, and take them from the top.
  app.turn(72, 0)
  t.true(await app.shows("Fader 2 isn't on a setting"))
  app.tell({ type: 'join', strip: 'drums', app: 'tdrums' })
  t.true(await app.shows('1 app'))
  app.turn(72, 127)
  t.true(await app.shows('drums to Echo: 100%'))
  t.deepEqual(app.learned, [])
  app.unmount()
})

test('a knob learned wins over the one that starts there', async (t) => {
  const app = await start({}, { device: LAUNCHKEY })
  app.stdin.write('l')
  t.true(await app.shows('Backspace clears Knob 1'))
  app.turn(25, 102)
  t.true(await app.shows('Knob 5 moves Space return, not Echo return'))
  const knob5 = { device: LAUNCHKEY, channel: 1, controller: 25 }
  t.deepEqual(app.learned, [{ 'space.return': knob5 }])
  // Cleared, it goes back to where it starts, and Knob 1 doesn't come back.
  app.stdin.write('l')
  t.true(await app.shows('Backspace clears Knob 5'))
  app.stdin.write(BACKSPACE)
  t.true(await app.shows('no longer moves Space return, and is back on Echo'))
  t.deepEqual(app.learned.at(-1), { 'space.return': 'none' })
  app.turn(21, 102)
  t.true(await app.shows("Knob 1 isn't on a setting"))
  app.unmount()
})

test('a starting knob cleared before stays cleared', async (t) => {
  const app = await start(
    { midiKnobs: { 'space.return': 'none' } },
    { device: LAUNCHKEY }
  )
  t.false(app.frame().includes('Knob 1'))
  app.turn(21, 102)
  app.turn(21, 10)
  t.true(await app.shows("Knob 1 isn't on a setting"))
  t.is(app.saved.length, 0)
  app.unmount()
})

test('a knob turned while tFx was suspended or it was unplugged doesn’t jump', async (t) => {
  const app = await start({ midiKnobs: { 'space.return': pads(7) } })
  const isAt = async (level: number) =>
    eventually(() => app.saved.at(-1)?.returns.space === level)
  app.turn(7, 102)
  app.turn(7, 64)
  t.true(await isAt(0.5))
  // As `fg` does. What the knob did meanwhile isn't heard.
  process.emit('SIGCONT')
  app.turn(7, 120)
  t.true(await app.shows('Space return is at 50%: turn CC 7 down'))
  t.true(await isAt(0.5))
  app.turn(7, 63)
  app.turn(7, 32)
  t.true(await isAt(0.25))

  app.plug([], ['Pads'])
  app.plug(['Pads'], [])
  app.turn(7, 120)
  t.true(await app.shows('Space return is at 25%: turn CC 7 down'))
  t.true(await isAt(0.25))
  const listeners = process.listenerCount('SIGCONT')
  app.unmount()
  t.true(process.listenerCount('SIGCONT') < listeners)
})
