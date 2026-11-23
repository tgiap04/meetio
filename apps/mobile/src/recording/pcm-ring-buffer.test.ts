import { createPcmRingBuffer } from './pcm-ring-buffer';

const seq = (from: number, n: number) => Int16Array.from({ length: n }, (_, i) => from + i);

describe('createPcmRingBuffer', () => {
  it('reads back what was written, oldest first, and consumes it', () => {
    const ring = createPcmRingBuffer(8);
    ring.write(seq(1, 5));
    expect(Array.from(ring.read(3))).toEqual([1, 2, 3]);
    expect(ring.length).toBe(2);
    expect(Array.from(ring.read(2))).toEqual([4, 5]);
    expect(ring.length).toBe(0);
  });

  it('wraps around the end of its storage without losing order', () => {
    const ring = createPcmRingBuffer(5);
    ring.write(seq(1, 4));
    ring.read(3); // head now at 3
    ring.write(seq(5, 4)); // 4, 5, 6, 7, 8 — crosses the end
    expect(Array.from(ring.read(5))).toEqual([4, 5, 6, 7, 8]);
  });

  it('when full, drops the oldest samples and reports how many', () => {
    const ring = createPcmRingBuffer(4);
    expect(ring.write(seq(1, 3))).toBe(0);
    expect(ring.write(seq(4, 3))).toBe(2);
    expect(ring.length).toBe(4);
    expect(Array.from(ring.read(4))).toEqual([3, 4, 5, 6]);
  });

  it('a single write larger than the capacity keeps only its newest samples', () => {
    const ring = createPcmRingBuffer(3);
    ring.write(seq(1, 1));
    expect(ring.write(seq(10, 5))).toBe(3); // the old sample plus the 2 oldest of the write
    expect(Array.from(ring.read(3))).toEqual([12, 13, 14]);
  });

  it('read never returns more than is buffered; empty reads are empty', () => {
    const ring = createPcmRingBuffer(4);
    expect(ring.read(2)).toHaveLength(0);
    ring.write(seq(1, 2));
    expect(Array.from(ring.read(10))).toEqual([1, 2]);
  });

  it('read returns a copy that owns its memory (safe to hand to the socket while the ring is reused)', () => {
    const ring = createPcmRingBuffer(4);
    ring.write(seq(1, 2));
    const frame = ring.read(2);
    ring.write(seq(9, 4));
    expect(Array.from(frame)).toEqual([1, 2]);
    expect(frame.byteOffset).toBe(0);
    expect(frame.buffer.byteLength).toBe(4);
  });

  it('peekLast copies the newest samples without consuming them', () => {
    const ring = createPcmRingBuffer(5);
    ring.write(seq(1, 4));
    ring.read(2);
    ring.write(seq(5, 3)); // holds 3, 4, 5, 6, 7 across the wrap
    expect(Array.from(ring.peekLast(3))).toEqual([5, 6, 7]);
    expect(Array.from(ring.peekLast(99))).toEqual([3, 4, 5, 6, 7]);
    expect(ring.length).toBe(5);
  });

  it('ignores empty writes and can be cleared', () => {
    const ring = createPcmRingBuffer(4);
    expect(ring.write(new Int16Array(0))).toBe(0);
    ring.write(seq(1, 3));
    ring.clear();
    expect(ring.length).toBe(0);
    expect(ring.peekLast(2)).toHaveLength(0);
  });

  it('rejects a capacity that cannot hold a sample', () => {
    expect(() => createPcmRingBuffer(0)).toThrow(RangeError);
  });
});
