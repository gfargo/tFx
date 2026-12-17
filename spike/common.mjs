// Shared bits for the phase 0 latency spike: the clock, the block format
// and a small stats helper. Throwaway code; it answers one question.

/** Milliseconds on the system's monotonic clock, shared by every process. */
export const now = () => Number(process.hrtime.bigint()) / 1e6

export const SAMPLE_RATE = 44_100
export const PUMP_MS = 5
export const HEADER_BYTES = 40
export const MAGIC = 0x74_66_78_30 // "tfx0"

/**
Encode one block: app id, sequence, frame count, the time its first frame
should be heard (ms, monotonic) and when it was sent, then the samples as
interleaved 32-bit float stereo.
*/
export const encodeBlock = (app, seq, stampMs, audio) => {
  const frames = audio.length / 2
  const buffer = Buffer.allocUnsafe(HEADER_BYTES + audio.byteLength)
  buffer.writeUInt32LE(MAGIC, 0)
  buffer.writeUInt32LE(app, 4)
  buffer.writeUInt32LE(seq, 8)
  buffer.writeUInt32LE(frames, 12)
  buffer.writeDoubleLE(stampMs, 16)
  buffer.writeDoubleLE(0, 24)
  buffer.writeUInt32LE(audio.byteLength, 32)
  buffer.writeUInt32LE(0, 36)
  Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength).copy(
    buffer,
    HEADER_BYTES
  )
  return buffer
}

/** Stamp the send time as late as possible, just before the write. */
export const stampSent = (buffer) => {
  buffer.writeDoubleLE(now(), 24)
  return buffer
}

/** Split a byte stream into blocks. */
export class BlockReader {
  constructor(onBlock) {
    this.onBlock = onBlock
    this.pending = Buffer.alloc(0)
  }

  push(chunk) {
    this.pending =
      this.pending.length === 0 ? chunk : Buffer.concat([this.pending, chunk])
    while (this.pending.length >= HEADER_BYTES) {
      const bytes = this.pending.readUInt32LE(32)
      if (this.pending.length < HEADER_BYTES + bytes) {
        return
      }

      const arrivedMs = now()
      const block = {
        app: this.pending.readUInt32LE(4),
        seq: this.pending.readUInt32LE(8),
        frames: this.pending.readUInt32LE(12),
        stampMs: this.pending.readDoubleLE(16),
        sentMs: this.pending.readDoubleLE(24),
        arrivedMs,
        audio: new Float32Array(
          this.pending.buffer.slice(
            this.pending.byteOffset + HEADER_BYTES,
            this.pending.byteOffset + HEADER_BYTES + bytes
          )
        ),
      }
      this.pending = this.pending.subarray(HEADER_BYTES + bytes)
      this.onBlock(block)
    }
  }
}

export const percentile = (values, p) => {
  if (values.length === 0) {
    return Number.NaN
  }

  const sorted = values.toSorted((a, b) => a - b)
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)
  )
  return sorted[index]
}

/**
Block the thread for `ms`, as a slow Ink redraw or a garbage collection
pause would.
*/
export const busyWait = (ms) => {
  const until = now() + ms
  while (now() < until) {
    // Spin.
  }
}

/**
Stalls like a busy terminal UI: `light` is a short redraw every ~100 ms,
`heavy` adds a long stall about once a second.
*/
export const stallPlan = (kind) => {
  switch (kind) {
    case 'light': {
      return { everyMs: 100, minMs: 3, maxMs: 10 }
    }

    case 'heavy': {
      return { everyMs: 1000, minMs: 25, maxMs: 45 }
    }

    default: {
      return undefined
    }
  }
}

export const startStalls = (kind, random = Math.random) => {
  const plan = stallPlan(kind)
  if (!plan) {
    return () => {}
  }

  let timer
  const schedule = () => {
    timer = setTimeout(
      () => {
        busyWait(plan.minMs + random() * (plan.maxMs - plan.minMs))
        schedule()
      },
      plan.everyMs * (0.5 + random())
    )
  }

  schedule()
  return () => clearTimeout(timer)
}
