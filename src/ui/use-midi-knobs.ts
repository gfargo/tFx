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
import {
  assign,
  type Control,
  type ControlMove,
  ControlMoves,
  controlText,
  findKnob,
  type Grip,
  type MidiKnobs,
  moveKnob,
  sameControl,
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

type MidiKnobsOptions = {
  readonly midi: Pick<MidiInput, 'listen' | 'devices'> | undefined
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
  The apps sending now, by name.
  */
  readonly appsNow: () => readonly string[]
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
  appsNow,
}: MidiKnobsOptions) => {
  const [devices, setDevices] = useState(() => midi?.devices ?? [])
  const [assigned, setAssigned] = useState(initial)
  const assignedRef = useRef(assigned)
  // The setting L is waiting to put a knob on, by its id.
  const [learning, setLearning] = useState<string | undefined>(undefined)
  const learningRef = useRef(learning)
  const gripsRef = useRef(new Map<string, Grip>())

  const learn = (id: string | undefined) => {
    learningRef.current = id
    setLearning(id)
  }

  const reassign = (knobs: MidiKnobs) => {
    assignedRef.current = knobs
    setAssigned(knobs)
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
    if (knob === undefined) {
      gripsRef.current.delete(id)
      board.notice(`${start}${name} isn't there to turn now`)
      return
    }

    const before = gripsRef.current.get(id)
    const moved = moveKnob(state, knob, values, before)
    if (moved.grip !== undefined) {
      gripsRef.current.set(id, moved.grip)
    }

    if (moved.state !== state) {
      setRack((current) => ({ ...current, state: moved.state }))
    }

    const { text } = knobReading(moved.state, knob)
    if (moved.waiting) {
      const way = wayToTurn(state, knob, values.at(-1) ?? 0)
      board.notice(
        `${start}${name} is at ${text}: turn ${controlText(control)} ${way} to reach it`,
        { short: `${name} ${text}: turn ${controlText(control)} ${way}` }
      )
    } else if (learned !== undefined) {
      board.notice(learned)
    } else if (settingUnderCursor() !== id) {
      board.notice(`${name}: ${text}`)
    } else if (before !== undefined && before.set === undefined) {
      // In place of the message that asked for it to be turned.
      board.notice(`${controlText(control)} moves ${name}`)
    }
  }

  // The knobs go on working behind the help and in a window too small.
  const hearControls = useEffectEvent((moves: Iterable<ControlMove>) => {
    for (const move of moves) {
      const { control } = move
      const id = learningRef.current
      if (id !== undefined) {
        const had = Object.keys(assignedRef.current).find(
          (each) =>
            each !== id && sameControl(assignedRef.current[each]!, control)
        )
        learn(undefined)
        gripsRef.current.delete(id)
        if (had !== undefined) {
          gripsRef.current.delete(had)
        }

        reassign(assign(assignedRef.current, id, control))
        followControl(
          id,
          move,
          `${controlText(control)} moves ${settingName(id) ?? id}${had === undefined ? '' : `, not ${settingName(had) ?? had}`}`
        )
        continue
      }

      const ids = Object.keys(assignedRef.current).filter((each) =>
        sameControl(assignedRef.current[each]!, control)
      )
      for (const each of ids) {
        followControl(each, move)
      }

      if (ids.length === 0) {
        board.notice(
          `${controlText(control)} isn't on a setting: pick one, press L and move it`,
          { once: 'unassigned' }
        )
      }
    }
  })
  useEffect(() => {
    if (midi === undefined) {
      return
    }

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
    return () => {
      stop()
      moves.close()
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
    if (midi === undefined && assignedRef.current[id] === undefined) {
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
      const control = assignedRef.current[id]
      if (control !== undefined) {
        gripsRef.current.delete(id)
        reassign(unassign(assignedRef.current, id))
        board.notice(
          `${controlText(control)} no longer moves ${settingName(id) ?? id}`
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
