import { keyMap } from '@gfargo/tsoundkit/keymap'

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
TFx's own keys, as the shared key check reads them.
*/
export const OWN_KEYS = {
  looks: {
    keys: ['1', '2', '3', '4', '5', '6', '7'].map((char) => ({ char })),
    label: 'Jump to a look',
  },
  stepLook: {
    keys: [{ char: ',' }, { char: '.' }],
    label: 'Previous / next look',
  },
  resetLook: {
    keys: [{ char: 'r' }, { char: 'R' }],
    label: 'Put the look back',
  },
  mute: {
    keys: [{ char: 'm' }, { char: 'M' }],
    label: "Mute an app's sends / bypass a bus",
  },
}
