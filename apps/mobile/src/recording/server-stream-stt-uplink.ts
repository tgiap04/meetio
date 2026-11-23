import { createPcmRingBuffer } from './pcm-ring-buffer';

/** Real-time PCM16 16 kHz mono. */
const SAMPLES_PER_MS = 16;

export interface Uplink {
  /** Adds converted samples; full frames go out at once when online. */
  push(samples: Int16Array): void;
  /** Online: send what is buffered (also a partial frame at the end of the recording). Offline: keep buffering. */
  setOnline(online: boolean): void;
  /** Sends the buffered remainder, whatever its size. */
  flush(): void;
  /** Audio dropped since the last call because the backlog overflowed, in ms. */
  takeDroppedMs(): number;
}

/**
 * Batches the microphone's small buffers into `frameMs` frames, and while the link is down keeps
 * up to `maxBacklogMs` of audio to replay on reconnect (the server accepts a few seconds of burst).
 * Anything older is dropped and counted, so the transcript can show the gap.
 *
 * The audio waits in one ring buffer allocated up front (4 s = 64k samples = 128 KB by default), so
 * a multi-hour recording allocates only the frames it sends — each frame is a fresh buffer because
 * socket.io may still be holding the previous one in its write queue.
 */
export function createUplink(send: (frame: ArrayBuffer) => void, frameMs: number, maxBacklogMs: number): Uplink {
  if (maxBacklogMs < frameMs) throw new RangeError(`Backlog (${maxBacklogMs} ms) must hold at least one frame (${frameMs} ms)`);
  const frameSamples = frameMs * SAMPLES_PER_MS;
  const ring = createPcmRingBuffer(maxBacklogMs * SAMPLES_PER_MS);
  let online = true;
  let droppedSamples = 0;

  const drain = (all: boolean) => {
    while (ring.length >= frameSamples) send(ring.read(frameSamples).buffer as ArrayBuffer);
    if (all && ring.length > 0) send(ring.read(ring.length).buffer as ArrayBuffer);
  };

  return {
    push(samples) {
      if (samples.length === 0) return;
      droppedSamples += ring.write(samples);
      if (online) drain(false);
    },
    setOnline(next) {
      online = next;
      if (online) drain(false);
    },
    flush() {
      if (online) drain(true);
    },
    takeDroppedMs() {
      const ms = Math.round(droppedSamples / SAMPLES_PER_MS);
      droppedSamples = 0;
      return ms;
    },
  };
}
