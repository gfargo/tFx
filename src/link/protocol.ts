/**
How apps and tFx talk. The protocol lives in tSoundKit, so tFx and every
app that sends to it share one copy: see `@gfargo/tsoundkit/fx-link`.
*/
export {
  type AudioBlock,
  encodeAudio,
  encodeMessage,
  FrameReader,
  FX_CHANNELS,
  FX_PROTOCOL,
  fxAddress,
  type Hello,
  type HubState,
  MAX_BLOCK_FRAMES,
  type Message,
  parseHello,
  sharedClock,
  sharedClockOffset,
} from '@gfargo/tsoundkit/fx-link'
