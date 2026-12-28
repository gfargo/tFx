/**
 The readme's screenshots, taken by tsoundkit-shots (yarn screenshots).
 Each scene: name (name.svg, or name.gif filmed frame by frame), size
 [columns, rows], args, keys ('a', 'S-a', '+a'/'-a' held with kitty, 250 ms,
 'frame:N'), and wait, start, kitty, files, sound, trim, title. See
 tSoundKit's readme for the whole list.
 */
export const APP = 'tfx'

// Let it play for `frames` frames.
const film = (frames, hold = 160) =>
  Array.from({ length: frames }, () => [hold, `frame:${hold}`]).flat()

// Turn the knob under the cursor, a step a frame.
const turn = (key, frames) =>
  Array.from({ length: frames }, () => [key, 60, 'frame:140']).flat()

// The demo band runs alongside, so the rack has three apps sending: drums,
// bass and keys. It takes a moment to join.
// --midi off keeps a controller that's plugged in out of the header.
export const SCENES = [
  {
    name: 'tfx-demo.gif',
    size: [80, 22],
    args: ['--midi', 'off', '--demo', '--look', 'dub', '--tempo', '112'],
    start: 2500,
    keys: [
      'frame:900',
      ...film(8),
      // Down to the Echo bus and give it more feedback.
      'Down',
      'Down',
      'Down',
      'Down',
      'Right',
      'Right',
      'frame:500',
      ...turn(']', 8),
      ...film(6),
      // Through a few looks.
      '.',
      'frame:1200',
      ...film(4),
      '.',
      'frame:1200',
      ...film(4),
      '.',
      'frame:1200',
      ...film(6),
    ],
  },
  {
    name: 'tfx-rack',
    size: [80, 22],
    args: ['--midi', 'off', '--demo', '--look', 'dub', '--tempo', '112'],
    start: 2500,
    keys: ['Up', 'Right', ']', ']', ']', ']', ']', 1500],
  },
  {
    name: 'tfx-echo',
    size: [80, 22],
    args: ['--midi', 'off', '--demo', '--look', 'wash', '--tempo', '112'],
    start: 2500,
    keys: ['Down', 'Down', 'Down', 'Down', 1500],
  },
  {
    name: 'tfx-empty',
    size: [80, 22],
    args: ['--midi', 'off', '--look', 'room'],
    keys: [600],
  },
  {
    name: 'tfx-help',
    size: [100, 30],
    args: ['--midi', 'off'],
    keys: ['?'],
    wait: 300,
  },
  {
    name: 'tfx-looks',
    size: [100, 9],
    args: ['looks'],
    keys: [],
    sound: false,
    trim: true,
    title: 'tfx looks',
  },
]
