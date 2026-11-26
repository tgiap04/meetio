/**
 * Before/after for the streaming uplink buffer: the SAME 60 minutes of PCM, in 20 ms microphone buffers, through
 * the uplink as it was at commit 851ada3 (array of chunks, concat + slice on every drain) and the current one
 * (preallocated PCM ring buffer). Measures wall time, garbage collections and GC pause time.
 *
 *   node --expose-gc --import tsx scripts/demo/uplink-benchmark.mts <old-uplink.ts> <new-uplink.ts> <out.json>
 *
 * Runs on the Mac (Node/V8), not on the phone (Hermes): the absolute numbers differ there, the direction does not.
 */
import { PerformanceObserver } from 'node:perf_hooks';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

type Uplink = { push(s: Int16Array): void; setOnline(o: boolean): void; flush(): void; takeDroppedMs(): number };
type CreateUplink = (send: (f: ArrayBuffer) => void, frameMs: number, maxBacklogMs: number) => Uplink;

const [oldPath, newPath, out] = process.argv.slice(2);
if (!oldPath || !newPath || !out) throw new Error('usage: uplink-benchmark.mts <old> <new> <out.json>');

const MINUTES = 60;
const BUFFER_MS = 20;
const buffers = (MINUTES * 60_000) / BUFFER_MS;
const mic = Int16Array.from({ length: 16 * BUFFER_MS }, (_, i) => Math.round(Math.sin(i / 7) * 8000));

async function measure(create: CreateUplink, flaky: boolean) {
  let gcCount = 0;
  let gcMs = 0;
  const obs = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      gcCount += 1;
      gcMs += e.duration;
    }
  });
  (globalThis as { gc?: () => void }).gc?.();
  obs.observe({ entryTypes: ['gc'] });
  let sentBytes = 0;
  const uplink = create((frame) => void (sentBytes += frame.byteLength), 150, 4000);
  const t0 = performance.now();
  for (let i = 0; i < buffers; i++) {
    // Flaky network: every 30 s of audio, 10 s offline — the backlog fills, overflows and is replayed.
    if (flaky) {
      const atMs = i * BUFFER_MS;
      const offline = atMs % 30_000 >= 20_000;
      if (offline && atMs % 30_000 === 20_000) uplink.setOnline(false);
      if (!offline && atMs % 30_000 === 0 && i > 0) uplink.setOnline(true);
    }
    uplink.push(mic.slice()); // a fresh buffer per callback, as the microphone delivers them
  }
  uplink.setOnline(true);
  uplink.flush();
  const ms = performance.now() - t0;
  await new Promise((r) => setTimeout(r, 50)); // let the observer deliver the last GC entries
  obs.disconnect();
  return { ms: Math.round(ms), gcCount, gcPauseMs: Math.round(gcMs), sentMB: Math.round((sentBytes / 1e6) * 10) / 10, droppedMs: uplink.takeDroppedMs() };
}

const load = async (p: string): Promise<CreateUplink> => (await import(pathToFileURL(resolve(p)).href)).createUplink;
const before = await load(oldPath);
const after = await load(newPath);
const ROUNDS = 5;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
type Run = Awaited<ReturnType<typeof measure>>;
const summary = (runs: Run[]) => ({
  ms: median(runs.map((r) => r.ms)),
  msRange: [Math.min(...runs.map((r) => r.ms)), Math.max(...runs.map((r) => r.ms))],
  gcCount: median(runs.map((r) => r.gcCount)),
  sentMB: runs[0].sentMB,
  droppedMs: runs[0].droppedMs,
});
const result: Record<string, unknown> = { minutes: MINUTES, bufferMs: BUFFER_MS, rounds: ROUNDS, runtime: `node ${process.version}` };
for (const flaky of [false, true]) {
  await measure(before, flaky); // warm-up both, so neither side runs on a colder JIT
  await measure(after, flaky);
  const runs: { before: Run[]; after: Run[] } = { before: [], after: [] };
  for (let round = 0; round < ROUNDS; round++) {
    // Swap the order every round: whoever runs second never always benefits from the other's GC.
    for (const side of round % 2 ? (['after', 'before'] as const) : (['before', 'after'] as const)) runs[side].push(await measure(side === 'before' ? before : after, flaky));
  }
  // Same input → the two implementations must send the same bytes and drop the same audio, every round.
  const sameOutput = runs.before.every((b, i) => b.sentMB === runs.after[i].sentMB && b.droppedMs === runs.after[i].droppedMs);
  result[flaky ? 'flaky' : 'stable'] = { before: summary(runs.before), after: summary(runs.after), sameOutput };
}
writeFileSync(out, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
