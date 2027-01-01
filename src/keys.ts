import { type ActionKeys, keyMap } from '@gfargo/tsoundkit/keymap'

/**
The keys tFx shares with the other apps, from tSoundKit's shared map, with
the shared actions tFx has no use for left out: it plays no notes, records
nothing and has no click. Ctrl+Y brings back a look a key replaced.
*/
export const FX_KEYS = keyMap({
  record: undefined,
  playStop: undefined,
  takeBackNote: undefined,
  takeBackLayer: undefined,
  clear: undefined,
  click: undefined,
  quantize: undefined,
  snapLoop: undefined,
  exportMidi: undefined,
  sampleSets: undefined,
  bringBack: {
    keys: [{ char: 'y', ctrl: true }],
    label: 'Bring back the changed look a key replaced',
  },
  silence: {
    keys: [{ name: 'escape' }],
    label: 'Silence the echoes and reverb tails, or close help',
  },
})

/**
TFx's own keys, as the shared key check reads them, and as the `keys`
setting has to leave them: a shared action can't be moved onto any of them.
Shift is left out where the key does the same, or more, with it: Shift+←
→ and `{ }` turn a knob further, Shift+Tab goes back, and R, M and L work
in either case. Shift+1 to 7, `<` and `>` do nothing here, so they are free.
*/
export const OWN_KEYS = {
  rows: {
    keys: [{ name: 'up' }, { name: 'down' }],
    label: 'Pick an app or a bus',
  },
  knobs: {
    keys: [{ name: 'tab' }],
    label: 'Next / previous knob',
  },
  turn: {
    keys: [{ name: 'left' }, { name: 'right' }, { char: '[' }, { char: ']' }],
    label: 'Turn the knob',
  },
  looks: {
    keys: ['1', '2', '3', '4', '5', '6', '7'].map((char) => ({
      char,
      shift: false,
    })),
    label: 'Jump to a look',
  },
  stepLook: {
    keys: [
      { char: ',', shift: false },
      { char: '.', shift: false },
    ],
    label: 'Previous / next look',
  },
  resetLook: {
    keys: [{ char: 'r' }, { char: 'R' }],
    label: 'Put the look back',
  },
  mute: {
    keys: [{ char: 'm' }, { char: 'M' }],
    label: 'Mute an app / bypass a bus',
  },
  solo: {
    keys: [{ char: 's' }, { char: 'S' }],
    label: 'Solo an app',
  },
  learn: {
    keys: [{ char: 'l' }, { char: 'L' }],
    label: 'Learn: put a MIDI knob on the setting',
  },
} satisfies Record<string, ActionKeys>
