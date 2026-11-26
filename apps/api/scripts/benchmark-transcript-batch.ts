/**
 * Transcript sync benchmark (report §3.4.4, Table 3.5): the same 120 synthetic segments sent to
 * POST /meetings/:id/segments/bulk either as 120 sequential one-segment requests, or as one request with all
 * 120 — what the sync worker does once more than 50 are pending (up to 1,000 per batch). The one-by-one mode is
 * an experimental control, not an older Meetio. Compiled API, local HTTP, Postgres + Redis from `make up`.
 * One warm-up per mode, then 5 measured runs per mode, alternating which goes first; a fresh meeting per run.
 * The clock runs from the first send to the last parsed acknowledgement; afterwards the meeting is read back
 * to check all 120 segments, seq 1..120, no duplicates, text and timestamps intact.
 *
 *   node --env-file=../../.env --import tsx scripts/benchmark-transcript-batch.ts [result.json]
 */
import { startE2eApp } from '../src/test-support/e2e-app.js';
import { requireInfra, stats, writeResult } from './benchmark-support.js';

requireInfra('benchmark-transcript-batch');
type Mode = 'single' | 'batch';
const SEGMENTS = 120;
const ROUNDS = 5;
const segments = Array.from({ length: SEGMENTS }, (_, i) => ({
  seq: i + 1,
  text: `Đoạn ${i + 1}: nhóm thảo luận ngân sách, tiến độ và việc cần làm của tuần tới.`,
  started_at_ms: i * 5000,
  ended_at_ms: i * 5000 + 4200,
}));

const e2e = await startE2eApp();
try {
  const owner = await e2e.createUser();

  async function run(mode: Mode): Promise<{ ms: number; requests: number; stored: number }> {
    const id = (await e2e.http('POST', '/meetings', owner.token, { source_language: 'vi-VN', audio_source: 'device_mic', recording_quality: 'standard', title: `Đồng bộ ${mode}` })).body.id as string;
    const t0 = performance.now();
    let requests = 0;
    for (const body of mode === 'batch' ? [segments] : segments.map((s) => [s])) {
      const res = await e2e.http('POST', `/meetings/${id}/segments/bulk`, owner.token, { segments: body });
      requests += 1;
      if (res.status >= 300) throw new Error(`${mode}: bulk answered ${res.status}`);
    }
    const ms = performance.now() - t0;
    const read = (await e2e.http('GET', `/meetings/${id}/segments?limit=500`, owner.token)).body.items as { seq: number; text: string; started_at_ms: number; ended_at_ms: number }[];
    const intact = read.length === SEGMENTS && read.every((s, i) => s.seq === i + 1 && s.text === segments[i].text && s.started_at_ms === segments[i].started_at_ms && s.ended_at_ms === segments[i].ended_at_ms);
    if (!intact) throw new Error(`${mode}: read back ${read.length} segments, not the 120 sent in order`);
    return { ms, requests, stored: read.length };
  }

  const ms: Record<Mode, number[]> = { single: [], batch: [] };
  const last: Partial<Record<Mode, { requests: number; stored: number }>> = {};
  for (let round = -1; round < ROUNDS; round++) {
    for (const mode of (round % 2 === 0 ? ['batch', 'single'] : ['single', 'batch']) as Mode[]) {
      const r = await run(mode);
      last[mode] = { requests: r.requests, stored: r.stored };
      if (round >= 0) ms[mode].push(r.ms);
    }
  }
  writeResult(process.argv[2], {
    segments: SEGMENTS,
    rounds: ROUNDS,
    transport: 'HTTP loopback',
    single: { ...last.single, ms: stats(ms.single) },
    batch: { ...last.batch, ms: stats(ms.batch) },
  });
} finally {
  await e2e.close();
  // The harness's pg / Redis clients can keep the event loop alive after close(): end the run explicitly.
  process.exit(process.exitCode ?? 0);
}
