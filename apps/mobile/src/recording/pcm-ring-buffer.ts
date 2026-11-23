/**
 * Fixed-size FIFO of PCM16 samples over one storage array allocated up front. Writing and reading
 * only move two indexes and copy samples — no per-buffer arrays, no concatenation, no garbage on the
 * hot path of a live recording (the microphone delivers ~10–50 buffers a second for hours).
 * When full, the oldest samples are overwritten and counted, so the caller can report the gap.
 */
export interface PcmRingBuffer {
  /** Samples currently held. */
  readonly length: number;
  /** Appends `samples`; returns how many of the oldest samples were dropped to make room. */
  write(samples: Int16Array): number;
  /** Removes and returns up to `count` of the oldest samples, as a new array that owns its memory. */
  read(count: number): Int16Array;
  /** Copies up to `count` of the newest samples without consuming them. */
  peekLast(count: number): Int16Array;
  clear(): void;
}

export function createPcmRingBuffer(capacity: number): PcmRingBuffer {
  if (!Number.isInteger(capacity) || capacity < 1) throw new RangeError(`Ring capacity must be a positive integer, got ${capacity}`);
  const store = new Int16Array(capacity);
  let head = 0; // index of the oldest sample
  let size = 0;

  /** Copies `count` samples starting `offset` after the head into a fresh array (handles the wrap). */
  function copyOut(offset: number, count: number): Int16Array {
    const out = new Int16Array(count);
    const start = (head + offset) % capacity;
    const firstPart = Math.min(count, capacity - start);
    out.set(store.subarray(start, start + firstPart), 0);
    if (firstPart < count) out.set(store.subarray(0, count - firstPart), firstPart);
    return out;
  }

  return {
    get length() {
      return size;
    },

    write(samples) {
      if (samples.length === 0) return 0;
      // Only the newest `capacity` samples of an oversized write can survive.
      const src = samples.length > capacity ? samples.subarray(samples.length - capacity) : samples;
      const skipped = samples.length - src.length;
      const overflow = Math.max(0, size + src.length - capacity);
      const dropped = Math.min(size, overflow) + skipped;
      head = (head + Math.min(size, overflow)) % capacity;
      size -= Math.min(size, overflow);

      const tail = (head + size) % capacity;
      const firstPart = Math.min(src.length, capacity - tail);
      store.set(src.subarray(0, firstPart), tail);
      if (firstPart < src.length) store.set(src.subarray(firstPart), 0);
      size += src.length;
      return dropped;
    },

    read(count) {
      const n = Math.max(0, Math.min(count, size));
      const out = copyOut(0, n);
      head = (head + n) % capacity;
      size -= n;
      return out;
    },

    peekLast(count) {
      const n = Math.max(0, Math.min(count, size));
      return copyOut(size - n, n);
    },

    clear() {
      head = 0;
      size = 0;
    },
  };
}
