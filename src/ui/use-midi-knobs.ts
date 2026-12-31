import process from 'node:process'
import type { Key } from 'ink'
import {
  type RefObject,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react'
import type { MessageBoard, ShownMessage } from '@gfargo/tsoundkit/messages'
import type { MidiInput } from '@gfargo/tsoundkit/midi-input'
import { controlText, isFader, knobsNow, settingOf } from './midi-defaults.js'
import {
  assign,
  type Control,
  type ControlMove,
  ControlMoves,
  controlKey,
  findKnob,
  type Grip,
  type MidiKnobs,
  moveKnob,
  settingId,
  settingName,
  unassign,
  wayToTurn,
} from './midi-knobs.js'
import {
  type Action,
  cursorIndex,
  knobReading,
  rackRows,
  type RackState,
  rowKnobs,
} from './rack.js'

const NO_KNOBS: MidiKnobs = {}

/**
What the message line asks for while L waits for a knob to be moved.
*/
export const learnPrompt = (
  id: string,
  control: Control | undefined,
  controllers: 'there' | 'none' | 'off'
): ShownMessage => {
  const name = settingName(id) ?? id
  if (controllers === 'off' && control !== undefined) {
    return {
      kind: 'notice',
      text: `No MIDI here. Backspace clears ${controlText(control)} from ${name}, Esc cancels`,
      short: `Backspace clears ${controlText(control)} from ${name}`,
    }
  }

  const clear =
    control === undefined ? '' : `Backspace clears ${controlText(control)}, `
  const what =
    controllers === 'there' ? 'Move' : 'Plug in a MIDI controller and move'
  return {
    kind: 'notice',
    text: `${what} a knob to put it on ${name} (${clear}Esc cancels)`,
    short: `Move a knob for ${name}${control === undefined ? '' : ' (Backspace clears)'}`,
  }
}

/**
What tFx needs of the MIDI devices.
*/
export type Controllers = Pick<MidiInput, 'listen' | 'devices'> &
  Partial<Pick<MidiInput, 'listensTo' | 'show' | 'turned'>>

type MidiKnobsOptions = {
  readonly midi: Controllers | undefined
  /**
  Why there's no `midi`, for L to say.
  */
  readonly noMidi: string | undefined
  readonly initial: MidiKnobs | undefined
  readonly onChange: ((knobs: MidiKnobs) => void) | undefined
  readonly board: MessageBoard
  /**
  The Rack as of the last key or move.
  */
  readonly rackRef: Readonly<RefObject<RackState>>
  readonly setRack: (change: (current: RackState) => RackState) => void
  /**
  The apps sending, by name, in the Rack's order, now.
  */
  readonly appsNow: () => readonly string[]
  /**
  The settings the faders start on (`faderSettings`): as drawn, and now.
  */
  readonly faders: readonly string[]
  readonly fadersNow: () => readonly string[]
}

/**
The Rack's MIDI knobs: hears the controllers, moves the settings their knobs
are on, and learns a knob for the setting under the cursor.
*/
export const useMidiKnobs = ({
  midi,
  noMidi = "MIDI can't be used here",
  initial = NO_KNOBS,
  onChange,
  board,
  rackRef,
  setRack,
  faders,
  appsNow,
  fadersNow,
}: MidiKnobsOptions) => {
  const [devices, setDevices] = useState(() => midi?.devices ?? [])
  // What the user chose, which is what is saved.
  const [own, setOwn] = useState(initial)
  const ownRef = useRef(own)
  // The setting L is waiting to put a knob on, by its id.
  const [learning, setLearning] = useState<string | undefined>(undefined)
  const learningRef = useRef(learning)
  // By the control, which stays where it is whatever it moves.
  const gripsRef = useRef(new Map<string, Grip>())

  // The knobs on settings: the user's, and those the devices start with.
  const assigned = knobsNow(own, devices, {
    faders,
    listensTo: midi?.listensTo,
  })
  const controlOn = (id: string): Control | undefined =>
    knobsNow(ownRef.current, midi?.devices ?? [], {
      faders: fadersNow(),
      listensTo: midi?.listensTo,
    })[id]

  const learn = (id: string | undefined) => {
    learningRef.current = id
    setLearning(id)
  }

  const reassign = (knobs: MidiKnobs) => {
    ownRef.current = knobs
    setOwn(knobs)
    onChange?.(knobs)
  }

  /**
  The id of the setting the cursor is on, or undefined on a bus with none.
  */
  const settingUnderCursor = (): string | undefined => {
    const { state, knob } = rackRef.current
    const rows = rackRows(appsNow())
    const row = rows[cursorIndex(rackRef.current, rows)]
    const picked = row && rowKnobs(state, row)[knob]
    return picked && settingId(state, picked)
  }

  /**
  Move the setting `id` with its control, and say how it stands where the
  screen doesn't: `learned` starts the message, for a knob just put on it.
  */
  const followControl = (
    id: string,
    { control, values }: ControlMove,
    learned?: string
  ) => {
    const name = settingName(id) ?? id
    const start = learned === undefined ? '' : `${learned}. `
    const { state } = rackRef.current
    const knob = findKnob(state, id, appsNow())
    const key = controlKey(control)
    const last = values.at(-1) ?? 0
    if (knob === undefined) {
      gripsRef.current.set(key, { at: last })
      board.notice(`${start}${name} isn't there to turn now`)
      return
    }

    const before = gripsRef.current.get(key)
    const moved = moveKnob(state, knob, values, before)
    if (moved.grip !== undefined) {
      gripsRef.current.set(key, moved.grip)
    }

    if (moved.state !== state) {
      setRack((current) => ({ ...current, state: moved.state }))
    }

    const { text } = knobReading(moved.state, knob)
    midi?.turned?.(control.device, name, moved.waiting ? `at ${text}` : text)
    if (moved.waiting) {
      const way = wayToTurn(state, knob, last)
      board.notice(
        `${start}${name} is at ${text}: turn ${controlText(control)} ${way} to reach it`,
        { short: `${name} ${text}: turn ${controlText(control)} ${way}` }
      )
    } else if (learned !== undefined) {
      board.notice(learned)
    } else if (settingUnderCursor() !== id) {
      board.notice(`${name}: ${text}`)
    } else if (before !== undefined && before.on === undefined) {
      // In place of the message that asked for it to be turned.
      board.notice(`${controlText(control)} moves ${name}`)
    }
  }

  // The knobs go on working behind the help and in a window too small.
  const hearControls = useEffectEvent((moves: Iterable<ControlMove>) => {
    for (const move of moves) {
      const { control } = move
      const had = settingOf(ownRef.current, control, fadersNow())
      const id = learningRef.current
      if (id !== undefined) {
        learn(undefined)
        reassign(assign(ownRef.current, id, control))
        followControl(
          id,
          move,
          `${controlText(control)} moves ${settingName(id) ?? id}${had === undefined || had === id ? '' : `, not ${settingName(had) ?? had}`}`
        )
      } else if (had === undefined) {
        gripsRef.current.set(controlKey(control), {
          at: move.values.at(-1) ?? 0,
        })
        // A fader is an app's volume, which that app says itself.
        if (
          !isFader(control) ||
          fadersNow().length > 0 ||
          appsNow().length === 0
        ) {
          board.notice(
            `${controlText(control)} isn't on a setting: pick one, press L and move it`,
            { once: 'unassigned' }
          )
        }
      } else {
        followControl(had, move)
      }
    }
  })
  useEffect(() => {
    if (midi === undefined) {
      return
    }

    // Its name on a controller's screen, which then has the knobs' too.
    midi.show?.({ screen: ['tFx', ''] })
    const moves = new ControlMoves((batch) => {
      hearControls(batch)
    })
    const stop = midi.listen({
      // Notes, the pedal and the pitch wheel have nothing to do here.
      event(event) {
        if (event.type !== 'control') {
          return
        }

        const { device, channel, controller, value } = event
        moves.add({ device, channel: channel + 1, controller }, value)
      },
      devices({ connected, gone }) {
        if (connected.length > 0) {
          // One plugged in again may have been turned meanwhile.
          gripsRef.current.clear()
        }

        setDevices([...midi.devices])
        board.resolve('midi')
        board.notice(
          [
            connected.length > 0 && `${connected.join(', ')} connected`,
            gone.length > 0 && `${gone.join(', ')} unplugged`,
          ]
            .filter((text) => text !== false)
            .join('; ')
        )
      },
      problem(text) {
        board.problem(text, { id: 'midi' })
      },
    })
    // A knob turned while tFx was suspended isn't heard, so it has to reach
    // its setting again. Moves from before that are too old to go by.
    const onResume = () => {
      moves.clear()
      gripsRef.current.clear()
    }

    process.on('SIGCONT', onResume)
    return () => {
      process.off('SIGCONT', onResume)
      stop()
      moves.clear()
    }
  }, [midi, board])

  /**
  L: wait for a knob to put on the setting under the cursor.
  */
  const startLearning = () => {
    const id = settingUnderCursor()
    if (id === undefined) {
      board.notice('No setting here to put a knob on')
      return
    }

    // Without MIDI a knob can still be cleared.
    if (midi === undefined && controlOn(id) === undefined) {
      board.notice(noMidi)
      return
    }

    learn(id)
  }

  /**
  A key while L waits. Backspace clears the setting's knob, and L or Esc only
  stops waiting; any other key does too, then does what it always does.
  Returns whether the key was used up.
  */
  const learnKey = (key: Key, action: Action | undefined): boolean => {
    const id = learningRef.current
    // Holding L, or letting go of it, isn't an answer.
    if (id === undefined || key.eventType === 'release') {
      return false
    }

    if (action === undefined && key.eventType === 'repeat') {
      return true
    }

    learn(undefined)
    if (key.backspace || key.delete) {
      const control = controlOn(id)
      if (control !== undefined) {
        reassign(unassign(ownRef.current, id))
        // One put here from the setting it starts on goes back to it.
        const back = settingOf(ownRef.current, control, fadersNow())
        board.notice(
          `${controlText(control)} no longer moves ${settingName(id) ?? id}${back === undefined ? '' : `, and is back on ${settingName(back) ?? back}`}`
        )
      }

      return true
    }

    return action?.type === 'learn' || action?.type === 'panic'
  }

  return {
    devices,
    assigned,
    /**
    What L is asking for, in place of the message line.
    */
    prompt:
      learning === undefined
        ? undefined
        : learnPrompt(
            learning,
            assigned[learning],
            midi === undefined ? 'off' : devices.length > 0 ? 'there' : 'none'
          ),
    startLearning,
    learnKey,
  }
}
