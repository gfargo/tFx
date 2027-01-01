# tFx 🎛️

[![npm](https://img.shields.io/npm/v/@gfargo/tfx)](https://www.npmjs.com/package/@gfargo/tfx)
[![Node.js 22+](https://img.shields.io/badge/node-%3E%3D22-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Built with Ink](https://img.shields.io/badge/built%20with-Ink-7c3aed)](https://github.com/vadimdemedes/ink)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

One effects hub for your terminal music apps, built with TypeScript, React and [Ink](https://github.com/vadimdemedes/ink).

Run tFx next to tBand, tBass, tDrums, tPiano, tSynth or tSampler, and they share one reverb, one echo and one master chain. Each app sends as much of its sound as you like to each effect, and a look changes the whole room at once, from a small room to dub echoes to a stadium.

![tFx playing a demo band through the Dub look: the Master bus's low EQ turned up, then on to the Lo-fi, Wash and Radio looks](media/tfx-demo.gif)

- **Two shared effects**: Space, a reverb, and Echo, a delay that follows the tempo, each with its own return level
- **A master chain** over everything tFx plays, with a limiter at the end so nothing clips
- **Sends for every app**, set apart, so the drums can stay dry while the keys sit in the reverb
- **Seven looks** to start from or switch between while the band plays, each setting all three buses and every send
- **In time with your apps**: tFx plays the effects back on the same clock as the dry sound, and shows how far behind each app runs
- **MIDI knobs**: put any knob or slider of a MIDI controller on any setting, with one key
- **Its sound on a worker thread**, so redrawing the screen never makes it stutter
- **A demo band** of drums, bass and keys, to hear the looks with nothing else running
- **File rendering**: put a WAV through any look from the command line
- **Plays in time with tBass, tDrums, tPiano, tBand and tSynth** with `--sync`, so the echo lands on the beat
- **The effects live in [tSoundKit](https://github.com/gfargo/tSoundKit)**, so any app can use them without tFx too

> tBand, tBass, tDrums, tPiano, tSampler and tSynth send to tFx on their own: start tFx, then any of them in another terminal, and it joins the Rack. Each sends only while tFx is running, and `--no-fx` turns that off. `tfx --demo` plays a band through it with nothing else running.

## Install

tFx needs Node.js 22 or newer.

```bash
npx @gfargo/tfx --demo
# or
npm install --global @gfargo/tfx
tfx
```

For the best sound, install [SoX](https://sourceforge.net/projects/sox/) (`brew install sox`, `apt install sox` or `winget install sox`). See [Sound](#sound).

When a newer version is out, tFx says so once a day and prints the command that updates it when you quit. It never updates by itself. `TSOUNDKIT_UPDATES=off` turns this off, and `npx @gfargo/tmusic update off` does it for good, in every app.

## The Rack

tFx opens on the Rack. The top table has a row for each app sending to it: how loud it is now and its volume, how much it sends to Space and to Echo, and how far behind the dry sound the effects play. Under it are the three buses, Space, Echo and Master, with their levels and the effects in each. A bus the cursor is on shows its knobs underneath. When more apps send than the window has rows for, the list scrolls with the cursor and the heading says how many more there are (`+3 more`).

![The Rack with three apps sending in the Dub look, with the keys' volume turned down to 88%](media/tfx-rack.svg)

`↑` `↓` pick a row, `Tab` and `Shift+Tab` pick one of its knobs, and `←` `→` turn it (`Shift` turns it further). `[` `]` and `{` `}` do the same, if you prefer them. For an app, the knobs are its volume and its two sends, right in its row: `Tab` moves the highlight between the LEVEL, SPACE and ECHO percentages. For Space and Echo, they're the return level and then every setting of the effects on the bus, the main ones first, such as the reverb's size and decay or the echo's time and feedback. Master's knobs shape the whole mix. A bus shows four knobs at a time; `Tab` goes on to the next page (`1/2` beside the bus's name) and round to the first again.

**An app's volume is the app's own.** It turns down the sound the app plays, not only its effects, and it's the same volume a controller's fader moves: turn either and both show it. The rows are in the order of the apps' faders, so the top one is the first fader from the left. `M` silences the whole app, which says `muted in tFx` in its header until you press `M` again or quit tFx. `S` plays one app by itself: the others are muted, `S` on another app moves the solo there, and `S` again puts every mute back as it was. When tFx quits, an app it turned all the way down goes back to the volume it had. Update the app along with tFx for this. An older one shows no percentage under LEVEL, and `M` then mutes only its sends, so you still hear it dry.

The cursor stays on its row as apps join and leave, so `←` `→` never turn another app's send by surprise. The Master row says `clip` for a moment when the mix hits the limiter.

![The Master bus picked in the Wash look, with its compressor knobs (threshold, ratio, attack and release) under the buses](media/tfx-echo.svg)

The LAG column is empty while the effects play right on the dry sound, and says how many milliseconds behind they run (`+14 ms`) when an app's sound arrives late. tFx waits a little longer for an app that's often late, so its echoes stay together, shortens the wait again once the app keeps up (within seconds while it's silent), and marks it `late` for a few seconds when a block misses.

| Keys                           | What they do                                                      |
| ------------------------------ | ----------------------------------------------------------------- |
| `↑` `↓`                        | Pick an app or a bus                                              |
| `Tab` `Shift+Tab`              | Pick the next / previous knob                                     |
| `←` `→` or `[` `]`             | Turn the knob down / up                                           |
| `Shift+←` `Shift+→` or `{` `}` | Turn it further                                                   |
| `M`                            | Mute an app / bypass a bus                                        |
| `S`                            | Solo an app: the others go quiet until you press it again         |
| `L`                            | Learn: put a MIDI knob on the setting ([MIDI knobs](#midi-knobs)) |
| `,` `.`                        | Previous / next look                                              |
| `1`–`7`                        | Jump to a look                                                    |
| `R`                            | Put the look back as it was (volumes and mutes stay)              |
| `Ctrl+Y`                       | Bring back the changed look a key replaced                        |
| `-` `=` (`Shift`: ±5) / `0`    | Tempo down, up / tap the tempo                                    |
| `Esc`                          | Silence the echoes and reverb tails, or close help                |
| `?` (or `/`)                   | Show or hide the help (`↑` `↓` or `PgUp` `PgDn` turn its pages)   |
| `Ctrl+Z`                       | Suspend to the shell (`fg` brings it back)                        |
| `Ctrl+C`                       | Quit (the sound you left on is saved)                             |

The keys tFx shares with [tBass](https://github.com/gfargo/tBass), [tDrums](https://github.com/gfargo/tDrums), [tPiano](https://github.com/gfargo/tPiano) and [tBand](https://github.com/gfargo/tBand) are in the same places: `Tab` for the next knob, `←` `→` to turn it, `-` `=` and `0` for the tempo, `Ctrl+Y` to bring back, `Esc` to silence, `?` for help, `Ctrl+Z` and `Ctrl+C`. While the help is open, the keys behind it rest. Holding `↑` `↓`, `Tab`, a turn key or a tempo key keeps it going; every other key acts once per press, also in terminals that report key releases (kitty, Ghostty, WezTerm), where letting go of a key does nothing.

Messages show on the line under the looks. A notice, such as what a look key replaced, fades after a few seconds. A problem, such as a player that stopped or a settings file tFx couldn't read, starts with `!` and stays until `Esc`; the help lists the ones still standing.

With no apps sending, the Rack says so, and the buses are there to set up before the band arrives:

![The Rack with no apps sending yet, on the Room look, with the Space bus's knobs open](media/tfx-empty.svg)

Press `?` at any time for every key. tFx needs at least 56×18; anything smaller shows a note asking for more room while the effects keep playing, and only `Ctrl+C`, `Ctrl+Z` and `Esc` act until the window grows.

Only one tFx runs at a time: a second one says `tFx is already running in another terminal` and quits before it takes over the screen, without starting another demo band.

![The tFx help screen](media/tfx-help.svg)

## MIDI knobs

The [MIDI guide](https://music.griffen.codes/docs/tfx/midi) has every control in tables, and [what a Launchkey MK3 does](https://music.griffen.codes/docs/midi/launchkey-mk3). To get your controller's pads and knobs supported, [request it](https://music.griffen.codes/midi#request).

Plug in a MIDI controller, before or after you start tFx, and its knobs and sliders can move tFx's settings. The header names it (`midi: nanoKONTROL2`).

On a controller tFx knows, the knobs and faders work right away, by their place from the left:

| Control        | Moves                                                                      |
| -------------- | -------------------------------------------------------------------------- |
| Knobs 1–4      | Space: return, reverb size, decay and tone                                 |
| Knobs 5–8      | Echo: return, delay time, feedback and tone                                |
| Faders 1, 2, … | Each app's volume, one fader to an app. The app hears it, and tFx shows it |

With `tfx --demo` the faders are the volumes of its three parts. When every app here is too old to share its volume, the faders move their sends instead: the first app's to Space, then to Echo, and so on.

On a Launchkey MK3 the screen shows a knob's setting and where it is as you turn it, whichever app of a jam you're playing.

Those are the Launchkey (Mini too), FLkey, Launch Control XL (not the 3), MPK mini MK3 and Plus, MPD218, LPD8 (the first), MiniLab 3, BeatStep (not the Pro), KeyStep, Komplete Kontrol and Roland A-49, with their factory settings. Only a Launchkey MK3 49 has been tried; the rest follow their makers' documents and other programs' scripts.

Any other controller you teach yourself, and on any controller you can choose your own:

1. Pick a setting with `↑` `↓` and `Tab`: an app's volume or send, a return level or any setting of an effect.
2. Press `L`, then move a knob or slider.

From then on that knob moves that setting, wherever the cursor is, and `Knob 1`, or `CC 21` (the number it sends) on a controller tFx doesn't know, shows beside it under its bus. The help lists every knob on a setting. A knob moves one setting and a setting has one knob, so putting a knob somewhere else takes it off the first. Your choices win over what a knob starts on. To clear one, pick its setting and press `L`, then `Backspace`; the setting then stays without a knob, also after a restart. `Esc` or `L` again leaves things as they are.

A knob's whole travel covers the setting's own range: frequencies and times go evenly in octaves, a choice such as the echo's time steps through its choices, and a button turns an on/off setting such as ping-pong on while you hold it.

**A knob never makes the sound jump.** When a knob isn't where its setting is, because a look, a key or the last session put the setting somewhere else, turning it does nothing until it reaches the setting, and the message line says which way to turn. Then it takes over. The same goes for a knob you may have turned while tFx was suspended or the controller unplugged. A setting with only two choices, such as ping-pong, follows at once.

A knob keeps its setting from look to look. In a look without that effect, or while that app isn't sending, it does nothing and tFx says so. Notes, the sustain pedal and the pitch wheel do nothing in tFx. Endless knobs work when the controller sends their position (0 to 127, often called absolute mode), not when it sends only turns.

tFx listens to every MIDI device unless you choose: `--midi nanokontrol` listens only to devices with that in their name, and `--midi off` to none. Add parts of the device, joined by `+`, to hear only those: `--midi auto:knobs`, or `--midi launchkey:knobs+faders`. The parts are `knobs`, `faders`, `buttons`, `keys` (with the wheels) and `pads`; tFx has no use for notes. On a controller tFx doesn't know, every control counts as a knob. If another app hears the same knobs, both move, so give each its own parts. Keep the choice as `midi` in the [settings file](#settings), where tFx also keeps the knobs you've learned or cleared, as `midiKnobs`. If a device by that name isn't there, tFx says which ones are, and connects once it's plugged in.

MIDI comes from [`@julusian/midi`](https://github.com/Julusian/node-midi), a native module that npm installs where it can. Where it can't, tFx runs without MIDI. On Linux it needs ALSA's sequencer (`/dev/snd/seq`; `sudo modprobe snd-seq` if it's missing).

## Looks

A look sets Space, Echo and Master and every app's sends in one go. Changing a send or a bus marks the look with a star (`Dub*`) in the LOOK line, and `R` puts the look back. A volume or a mute isn't a change to the look: `R` leaves both, so a mute you set stays from look to look, until you press `M` again or tFx or the app quits, and a knob already at its end changes nothing. An app that joins takes the look's sends, and one that leaves and comes back gets its own sends back.

A look key or `R` switches at once, even with your changes on the look you leave. The message line says what it replaced (`Wash replaced your changed Dub; Ctrl+Y brings it back`), and `Ctrl+Y` brings your changed look back.

| Look    | What it sounds like                |
| ------- | ---------------------------------- |
| Dry     | No effects                         |
| Room    | A small room around everything     |
| Dub     | Dark echoes that bounce and drift  |
| Lo-fi   | Crunchy, warm and a little worn    |
| Wash    | Long shimmering tails              |
| Radio   | Thin and boxy, like an old speaker |
| Stadium | Big, bright and punchy             |

`tfx looks` lists them with their sends:

![The output of tfx looks](media/tfx-looks.svg)

The first time, tFx opens on Dry, so joining a jam changes nothing until you pick a look or turn up a send. After that it starts on the look you left it on, with your changes. `--look wash` starts on another. `tfx --demo` and `tfx render` start on Dub until you've changed something, as they're there to hear the effects.

## How it works

tFx runs in Sends mode. Each app keeps playing its own dry sound through its own player, as it does today, and sends a copy to tFx over a local socket. tFx runs Space and Echo on those copies, adds Master and plays only the effects. Your notes never wait on tFx, so playing by hand feels exactly as it does without it.

Every block an app sends carries the time it will be heard, on a clock all the apps share. tFx places the effects at that same moment in its own output, so the reverb lands with the note it belongs to. The mixing runs on a worker thread, away from the screen, and tFx waits a few milliseconds for each app so a late block still lands in place.

Before building this, a test measured whether sending all the sound through one hub, not only the effects, could stay fast enough to play through. It can, with the hub on a worker thread. The results are in [docs/latency.md](docs/latency.md), and that mode is on the [roadmap](#roadmap).

## The demo band

```bash
tfx --demo                 # tFx with a demo band playing through it
tfx demo --tempo 96        # just the band, for a tFx already running in another terminal
```

The band is drums, bass and keys, each sending to tFx as its own app, so you can set their sends apart. With `--demo` it starts at tFx's tempo and stops when tFx does, however tFx ends (a quit, a signal, a closed terminal or a crash). `Ctrl+Z` pauses it with tFx, and `fg` starts both again. If the band stops on its own, the Rack says so and the message line says why.

The band joins the shared beat like any other app (see `--sync`) and follows the tempo when it changes, in tFx or in another app. `tfx --demo` starts tFx's own link too, so the band and the echo share the beat; `tfx demo` on its own joins it for a tFx running in another terminal.

## Rendering files

```bash
tfx render loop.wav                    # through the look you left on, or Dub: writes loop-dub.wav
tfx render loop.wav --look dub         # through Dub
tfx render loop.wav wet.wav --tempo 90 # name the file, and set the tempo the echo follows
```

`render` puts a WAV through Space, Echo and Master as the look sets them, with the look's sends, and writes a stereo WAV at 44.1 kHz. It plays on past the end of the file until the tails die away, up to eight seconds. It won't replace a file that's already there unless you add `--force`.

`render` is not the same as playing live. Live, each app plays its own dry sound and tFx plays only the effects, so Master runs on the effects alone. In `render` there's no app playing the dry sound, so the file is mixed in: Master runs over the whole mix, the dry file plus the Space and Echo returns, and then the limiter. The same look can therefore sound a little more glued together in a render than live.

## Options

```text
--look, -l     Look to start on: Dry, Room, Dub, Lo-fi, Wash, Radio, Stadium
--tempo, -t    Tempo in BPM, for the echo
--output       Sound output to use: pacat, aplay, sox, ffplay, ..., or none
--stream       Custom command that plays raw audio from stdin
--latency      Output latency in seconds
--sync         Follow the tempo of tBass, tDrums, tPiano or tBand running with --sync
--midi         MIDI controllers to listen to: auto (default), off or part of a name;
               add parts to hear only those, as in auto:knobs
--demo         Start the demo band too
--force        With render: replace the file if it already exists
```

A flag tFx doesn't have, or one given twice, stops it with one line saying so and exit code 2, so a typo in a script doesn't go unnoticed. `--help` prints the help wherever it is on the line.

The sound you leave tFx on is saved to `state.json` in your config folder (`~/.config/tfx` on Linux, `~/Library/Application Support/tfx` on macOS, `%APPDATA%\tfx` on Windows).

### Settings

To skip typing the same flags every time, put them in `settings.json` in the same folder:

```json
{
  "output": "sox",
  "latency": 0.062
}
```

| Key            | Same as     | Value                                                                                             |
| -------------- | ----------- | ------------------------------------------------------------------------------------------------- |
| `output`       | `--output`  | A player name, or `none`                                                                          |
| `stream`       | `--stream`  | A command that plays raw audio from stdin                                                         |
| `latency`      | `--latency` | Output latency in seconds                                                                         |
| `playerBuffer` |             | How many times its usual buffer the player keeps: 1 to 4, default 1                               |
| `keys`         |             | Other keys for the shared actions (see below)                                                     |
| `theme`        |             | `auto` (the default), `dark` or `light`                                                           |
| `midi`         | `--midi`    | `auto` (the default), `off` or part of a MIDI device's name, with parts if you like: `auto:knobs` |
| `midiKnobs`    |             | The [MIDI knobs](#midi-knobs) you've learned or cleared; tFx writes it                            |

Every key is optional, and a flag typed on the command line wins over the file. tBass, tDrums, tPiano and tBand read the same keys from their own folders. tFx streams to a player and never plays a file, so the other apps' `player` setting has no effect here, and tFx says so if it finds one.

`"playerBuffer": 2` doubles the player's buffer (and the delay it adds) for fewer dropouts on a slow or busy machine. ffplay has no buffer to set, so it stays as it is.

`keys` moves the actions tFx shares with the other apps to other keys:

```json
{
  "keys": {
    "help": "h",
    "silence": "Ctrl+X",
    "tempoDown": "8",
    "tempoUp": "9"
  }
}
```

The actions are `bringBack` (`Ctrl+Y`), `tempoDown` and `tempoUp` (`-` `=`), `tapTempo` (`0`), `help` (`?` and `/`) and `silence` (`Esc`). A key is `Enter`, `Space`, `Esc`, `Tab`, `Backspace`, `Delete`, an arrow, or a letter, digit or symbol, with `Ctrl+`, `Alt+` or `Shift+` in front; give a list, such as `["h", "?"]`, for more than one. The tempo keys can't be put on a key that needs `Shift`, and they still step by 5 with `Shift` on whatever key they are on. The footer and the help name the keys you chose.

Some keys can't be taken:

- `quit` and `suspend` always stay on `Ctrl+C` and `Ctrl+Z`, and no other action can have those.
- tFx's own keys stay where they are: `↑` `↓`, `Tab` and `Shift+Tab`, `←` `→` with or without `Shift`, `[` `]` `{` `}`, `,` `.`, `1`–`7`, `R`, `M`, `S` and `L`. Keys tFx doesn't use, such as `<` `>`, `8`, `9`, `Shift+1` or `Space`, are free.
- tFx has no `record`, `playStop`, `click` or the other actions for playing and recording.
- Function keys, Home, End and Insert can't be used, and `PgUp` `PgDn` turn the help's pages.

A key that can't be used, or that another action already has, is turned down with a message when tFx starts, and that action stays on its usual key.

### Playing with tBass, tDrums, tPiano, tBand and tSynth

Start tFx with `--sync` beside any app running with `--sync`, and the echo follows the shared tempo:

```bash
tdrums --sync   # in one terminal
tfx --sync      # in another
```

A tempo change in any app reaches tFx, and `-` `=` in tFx change it for everyone. The header says how the link stands, such as `sync: following tdrums`, or `sync: off` when tFx couldn't join. Then a problem on the message line says "Couldn't reach the other apps to sync, so tFx plays on its own", with the reason after it, and the help keeps the whole text.

tFx picks dark or light colors from the terminal's background as it starts; set `theme` in `settings.json` to choose. Set `NO_COLOR` to draw without colors. The cursor is then underlined.

If `state.json` can't be read, or a newer tFx wrote it, tFx keeps a copy next to it, named like `state.broken-20261219-120000.json`, starts from the Dry look and says so on the message line. A file from a newer tFx is left as it is, and tFx doesn't save over it.

## Sound

tFx streams its audio to one long-running player. It looks for one of these on your `PATH`:

- `pacat` (PulseAudio and PipeWire) or `aplay` (ALSA) on Linux
- `play` from SoX, or `ffplay`, anywhere

With none of them, tFx still runs, says how to install SoX when it starts, and the header says `sound: no player`. The header says nothing about the sound while a player works; if the player stops for good, it says `sound: failed`, and `--output none` says `sound: off`. To use another player, pass a command that reads raw 16-bit little-endian audio from stdin:

```bash
tfx --stream "pacat --raw --format=s16le --rate={rate} --channels={channels}"
```

## Roadmap

- **Through mode**, one key away: an app sends all its sound to tFx and tFx plays it, for effects on the dry sound itself. It's offered to apps played from a pattern, and to apps played by hand only where it adds 25 ms or less
- **More views**: a chain editor to add, remove and reorder the effects on each bus

## Development

```bash
yarn install
yarn build        # compile to dist
yarn dev          # recompile on change
yarn test         # build, then run the tests
yarn lint         # prettier and xo
yarn screenshots  # retake the readme's screenshots (needs tmux; ffmpeg for the GIF)
yarn spike        # the latency test in docs/latency.md
```

- `src/link` is how apps talk to tFx. The protocol and the sink an app sends with live in [tSoundKit](https://github.com/gfargo/tSoundKit) (`@gfargo/tsoundkit/fx-link`), so tFx and the apps share one copy; this folder re-exports them. tFx mixes at 44,100 Hz only, so it refuses an app whose hello says another sample rate, with a message naming both rates. The stream byte on each audio block is reserved: tFx ignores it for now, and apps should send 0.
- `src/engine` is the sound: `mixer.ts` places each app's blocks on the shared clock and runs the buses, `worker.ts` runs it off the main thread, and `state.ts` holds the looks and every knob.
- `src/render.ts` puts a file through a look, and `src/demo.ts` is the demo band.
- `src/ui` is the Rack, drawn with Ink. It only renders the engine's state and sends it changes. `midi-knobs.ts` holds what MIDI knobs do to a setting, `midi-defaults.ts` what a known controller's knobs start on, and `use-midi-knobs.ts` learns them.
- The effects, the limiter, WAV files, settings, sync, MIDI devices and the help screen come from [tSoundKit](https://github.com/gfargo/tSoundKit).
- `yarn screenshots` is tSoundKit's `tsoundkit-shots`: it retakes the pictures in `media` from the built app, in tmux, with nothing from your home folder, from the scenes in `scripts/scenes.mjs`. `yarn screenshots tfx-help` retakes just one, and `yarn screenshots --help` says what a scene can set.

## Releasing

Releases are made by [release-please](https://github.com/googleapis/release-please) from [Conventional Commits](https://www.conventionalcommits.org/) on `main`. It keeps a release pull request open that bumps the version and updates `changelog.md`. Merging that pull request tags the release and stages it on npm from GitHub Actions, with provenance. It goes live once a maintainer approves it under Staged Packages on npmjs.com.

## License

MIT © gfargo
