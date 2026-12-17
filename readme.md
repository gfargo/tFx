# tFX

One effects app for the t-apps: a shared reverb and echo that every running app can send to, a master chain over the whole jam, and looks to switch between. The effects themselves live in [`@gfargo/tsoundkit/fx`](https://github.com/gfargo/tSoundKit), so any app can use them without tFX.

This repository holds phase 0 so far: a test of whether sending every app's sound through one hub process is fast enough to play through.

## Phase 0: does going through the hub add too much delay?

In Through mode each app sends its sound to tFX instead of its own player, and tFX mixes and plays it. That can only feel right if it adds at most 25 ms for apps played by hand (tPiano, tSynth, tSampler). The spike in `spike/` measures it.

`spike/run.mjs` starts a hub and three apps as separate processes, sending 4, 1 and 1 stems as tBand, tBass and tDrums would, over a Unix socket with timestamped blocks. Each app renders real `PolySynth` chords and the hub runs two reverbs and tSoundKit's limiter. It runs each condition twice: once at a generous lead to measure how late blocks get, then again at the leads that measurement asks for, to count any block that still misses.

### Results

Three runs of 20 seconds each condition, on a 4-core Intel Xeon at 2.1 GHz, Linux, Node 22. Ranges are the lowest and highest of the three runs.

| Condition                      | Direct lead | Through lead  | Added       |
| ------------------------------ | ----------- | ------------- | ----------- |
| Idle                           | 8 to 11 ms  | 17 to 20 ms   | 8 to 12 ms  |
| Busy                           | 14 to 17 ms | 25 to 28 ms   | 11 ms       |
| Busy, screen redraws           | 25 to 37 ms | 41 to 53 ms   | 16 to 19 ms |
| Busy, long stalls              | 73 to 82 ms | 123 to 140 ms | 47 to 65 ms |
| Busy, redraws, hub on a worker | 23 to 26 ms | 33 to 35 ms   | 9 to 11 ms  |
| Busy, stalls, hub on a worker  | 71 to 76 ms | 80 to 90 ms   | 9 to 15 ms  |
| Busy, redraws, all on workers  | 14 to 20 ms | 24 to 30 ms   | 10 to 11 ms |
| Busy, stalls, all on workers   | 13 to 35 ms | 29 to 44 ms   | 9 to 16 ms  |

- **Direct lead** is how far ahead an app has to render when it plays to its own player, as today.
- **Through lead** is the same for the whole route: the app's share, the trip to the hub and the hub's own share.
- **Added** is the difference, the extra delay Through mode costs.
- "Busy" means real synth and reverb rendering. "Redraws" adds main-thread stalls of 3 to 10 ms every 100 ms or so, like an Ink redraw; "long stalls" adds 25 to 45 ms stalls about once a second.

What it says:

- The socket itself is nearly free: a block takes 0.1 ms to arrive, and under 1 ms for 99 in 100 when rendering is off the main thread.
- When tFX renders its audio on a worker thread, Through adds 9 to 16 ms in every condition, inside the 25 ms limit.
- When tFX renders on the same thread as its screen, its own redraws stack on top of the apps' and Through adds 16 to 65 ms. So tFX has to render on a worker.
- The apps' own main-thread stalls cost direct mode just as much: with long stalls, an app playing straight to its player already needs 70 to 80 ms of lead, so today's 40 ms would underrun there too. Moving the apps' rendering to workers fixes both.
- Five of the 24 check runs had a few late blocks, 1 to 24 out of about 10,900, where a stall in the check run went past the worst one the measuring run saw. A few milliseconds of spare lead covers that.

### Run it yourself

The numbers above are from Linux. macOS schedules threads and sockets differently, so it's worth running there before the hub is built:

```sh
npm install
npm run spike            # about 6 minutes, prints the table
npm run spike:quick      # 8 seconds a condition instead of 20
node spike/run.mjs --json results-1.json
node spike/summary.mjs results-*.json   # several runs side by side
```

`--only redraws` runs only the conditions whose name contains that text.

## License

MIT
