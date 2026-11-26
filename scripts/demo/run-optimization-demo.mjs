#!/usr/bin/env node
/**
 * One command for the performance / network / security demo (`make demo`):
 *   1. starts Postgres + Redis (`make up`) unless --fast;
 *   2. runs the automated tests behind each claim (mobile + API unit, and API e2e unless --fast);
 *   3. runs the benchmarks: VAD payload, uplink buffer (code at 851ada3 vs now), Q&A JSON vs SSE, transcript
 *      sync one-by-one vs batch, PII redaction;
 *   4. reads the on-device before/after results (plans/…/evidence/device-results.json);
 *   5. prints three tables and saves them as Markdown. Exit code 1 when any test or benchmark failed.
 *
 *   node scripts/demo/run-optimization-demo.mjs [--fast]
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRows } from './demo-rows.mjs';
import { renderMarkdown, renderTable, tally } from './demo-table.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MOBILE = join(ROOT, 'apps/mobile');
const API = join(ROOT, 'apps/api');
const OUT = mkdtempSync(join(tmpdir(), 'meetio-demo-'));
const FAST = process.argv.includes('--fast');
const DEVICE = join(ROOT, 'plans/261123-1906-performance-network-security-optimization/evidence/device-results.json');
const failures = [];

const TESTS = {
  mobile: {
    render: ['src/components/recording-live/recording-live-screen.test.tsx', 'src/components/recording-live/waveform.test.tsx', 'src/components/recording-live/live-transcript-list.test.tsx'],
    vad: ['src/recording/server-stream-stt-vad-payload.test.ts', 'src/recording/voice-activity-detector.test.ts', 'src/recording/server-stream-stt-engine-vad.test.ts', 'src/recording/pcm-ring-buffer.test.ts'],
    offline: ['src/queue/sync-worker.test.ts', 'src/api/sse-parser.test.ts', 'src/api/qa-stream.test.ts'],
    crypto: ['src/queue/queue-db-encryption.test.ts', 'src/queue/queue-db-key.test.ts', 'src/queue/queue-db-open.test.ts'],
    cacheIsolation: ['src/query/query-cache-persister.test.ts', 'src/query/clear-cache-on-owner-change.test.ts'],
  },
  apiUnit: { pii: ['src/ai/pii/pii-detectors.spec.ts', 'src/ai/pii/pii-redactor.spec.ts', 'src/ai/pii/pii-redactor-from-config.spec.ts', 'src/ai/pii/pii-stream-restore.spec.ts', 'src/ai/gemini.client.spec.ts'] },
  apiE2e: { streamE2e: ['src/qa/__tests__/qa-stream.e2e.spec.ts', 'src/stt/__tests__/stt-stream.e2e.spec.ts'], piiE2e: ['src/privacy/__tests__/privacy.e2e.spec.ts'] },
};

function step(label, fn) {
  process.stdout.write(`  • ${label} … `);
  const t0 = Date.now();
  try {
    const result = fn();
    console.log(`xong (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
    return result;
  } catch (error) {
    console.log(`LỖI — ${error.message.split('\n')[0]}`);
    failures.push(`${label}: ${error.message.split('\n')[0]}`);
    return undefined;
  }
}

/** A child command, bounded in time; stdout and stderr kept apart (stdout can be a file to keep). */
function run(cmd, args, cwd, env = {}) {
  const r = spawnSync(cmd, args, { cwd, env: { ...process.env, ...env }, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 10 * 60_000 });
  const err = r.error?.code === 'ETIMEDOUT' ? 'quá 10 phút' : (r.stderr ?? '').trim().split('\n').pop();
  return { ok: r.status === 0, stdout: r.stdout ?? '', err };
}
const ENV_FILE = existsSync(join(ROOT, '.env')) ? ['--env-file=../../.env'] : [];
const RENDER_ISOLATION = 'render isolation (high-frequency updates never re-render transcript lines)';

/** Runs jest on the grouped files and returns { key: { passed, failed } } from its JSON report. */
function jest(groups, cwd, extraArgs, env) {
  const file = join(OUT, `jest-${Object.keys(groups)[0]}.json`);
  run('npx', ['jest', ...extraArgs, '--json', `--outputFile=${file}`, ...Object.values(groups).flat()], cwd, env);
  if (!existsSync(file)) throw new Error('jest produced no report');
  const report = JSON.parse(readFileSync(file, 'utf8'));
  const counts = {};
  const tally = (key, asserts, brokenSuites = 0) => {
    counts[key] = { passed: asserts.filter((a) => a.status === 'passed').length, failed: asserts.filter((a) => a.status === 'failed').length + brokenSuites };
    // A group that ran nothing proves nothing (e.g. e2e skipped for want of a database): that is a failure too.
    if (counts[key].failed || !counts[key].passed) failures.push(`test ${key}: ${counts[key].passed} đạt, ${counts[key].failed} lỗi`);
  };
  for (const [key, files] of Object.entries(groups)) {
    const results = report.testResults.filter((t) => files.some((f) => t.name.endsWith(f)));
    tally(key, results.flatMap((t) => t.assertionResults), results.filter((t) => t.status === 'failed' && !t.assertionResults.length).length);
  }
  // The render-isolation claim rests on its own tests, not on the whole recording-screen group.
  if (groups.render) tally('renderIsolation', report.testResults.flatMap((t) => t.assertionResults).filter((a) => a.ancestorTitles.includes(RENDER_ISOLATION)));
  return counts;
}

function json(file) {
  if (!existsSync(file)) throw new Error(`missing ${file}`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

console.log(`\nMeetio — demo tối ưu hiệu năng, mạng và bảo mật${FAST ? ' (--fast: bỏ e2e và benchmark API)' : ''}\n`);
const infraOk = FAST ? false : Boolean(step('Bật Postgres + Redis (make up)', () => {
  if (!run('make', ['up'], ROOT).ok) throw new Error('make up hỏng — Docker đã chạy chưa?');
  return true;
}));
const SKIPPED = FAST ? 'bỏ qua (--fast)' : 'không chạy: Postgres/Redis chưa bật';

const tests = {};
/** A jest step; when the run itself breaks, every group in it is marked broken (LỖI), never silently skipped. */
const testStep = (label, groups, ...args) => Object.assign(tests, step(label, () => jest(groups, ...args)) ?? Object.fromEntries(Object.keys(groups).map((k) => [k, { passed: 0, failed: 0, error: 'jest không chạy được' }])));
testStep('Test tự động — mobile (render, VAD, ring buffer, hàng đợi, SQLCipher, cache)', TESTS.mobile, MOBILE, [], { DEMO_METRICS_DIR: OUT });
testStep('Test tự động — API (che PII, GeminiClient)', TESTS.apiUnit, API, [], { NODE_OPTIONS: '--experimental-vm-modules' });
if (infraOk) testStep('Test e2e — API thật + Gemini giả (WebSocket, SSE, PII tới Gemini)', TESTS.apiE2e, API, ['--runInBand', '--forceExit'], { NODE_OPTIONS: '--experimental-vm-modules' });
else for (const key of Object.keys(TESTS.apiE2e)) tests[key] = { skipped: SKIPPED };

const uplink = step('Benchmark bộ đệm âm thanh — mã 851ada3 vs ring buffer', () => {
  const old = join(OUT, 'old-uplink.ts');
  const r = run('git', ['show', '851ada3:apps/mobile/src/recording/server-stream-stt-uplink.ts'], ROOT);
  if (!r.ok) throw new Error('không lấy được mã ở commit 851ada3 (thiếu lịch sử git?)');
  writeFileSync(old, r.stdout);
  const b = run('node', ['--expose-gc', '--import', 'tsx', 'scripts/demo/uplink-benchmark.mts', old, 'apps/mobile/src/recording/server-stream-stt-uplink.ts', join(OUT, 'uplink.json')], ROOT);
  if (!b.ok) throw new Error(b.err);
  return json(join(OUT, 'uplink.json'));
});
const api = (script, file) => {
  const r = run('node', [...ENV_FILE, '--import', 'tsx', `scripts/${script}`, join(OUT, file)], API);
  if (!r.ok) throw new Error(r.err);
  return json(join(OUT, file));
};
/** A benchmark's result, or what stopped it — so its rows can still say LỖI / BỎ QUA instead of vanishing. */
const bench = (label, fn, needsInfra = false) => (needsInfra && !infraOk ? { skipped: SKIPPED } : step(label, fn) ?? { error: 'xem "Bước lỗi" bên dưới' });
const vad = bench('Benchmark VAD — payload PCM bật/tắt', () => json(join(OUT, 'vad-payload.json')));
const uplinkResult = uplink ?? { error: 'xem "Bước lỗi" bên dưới' };
const qa = bench('Benchmark hỏi đáp — JSON vs SSE (API thật, Gemini giả)', () => api('benchmark-qa-delivery.ts', 'qa.json'), true);
const batch = bench('Benchmark đồng bộ — 120 đoạn: từng đoạn vs một lô', () => api('benchmark-transcript-batch.ts', 'batch.json'), true);
const pii = bench('Demo che PII trước khi gửi Gemini', () => api('demo-pii-redaction.ts', 'pii.json'));
const device = step('Đọc số đo trên máy thật (23/11/2026)', () => json(DEVICE));

if (!device) process.exit(1);
const rows = buildRows({ tests, vad, uplink: uplinkResult, qa, batch, pii, device });
const sections = [
  ['1. HIỆU NĂNG — render, bộ nhớ, bộ đệm âm thanh', rows.performance],
  ['2. MẠNG — VAD, WebSocket/SSE, đồng bộ theo lô, hàng đợi ngoại tuyến', rows.network],
  ['3. BẢO MẬT — che PII trước Gemini, mã hóa hàng đợi, cách ly cache', rows.security],
];
for (const [title, r] of sections) console.log(renderTable(title, r));

const totals = Object.entries(tests).filter(([k]) => k !== 'renderIsolation').reduce((t, [, c]) => ({ passed: t.passed + (c.passed ?? 0), failed: t.failed + (c.failed ?? 0) }), { passed: 0, failed: 0 });
console.log(`\n  Máy thật (${device.measuredOn}): ${device.device}\n    Trước: ${device.before}\n    Sau:   ${device.after}`);
console.log(`  Test tự động: ${totals.passed} đạt, ${totals.failed} lỗi. Bước lỗi: ${failures.length}.`);
for (const [title, r] of sections) {
  const t = tally(r);
  console.log(`  ${title.split(' — ')[0]}: ${t.tot} tốt/đạt · ${t.ngang} ngang · ${t.kem} kém · ${t.loi} lỗi${t.skip ? ` · ${t.skip} bỏ qua` : ''}`);
}
const mdDir = join(ROOT, '.tobi/outputs/demo');
mkdirSync(mdDir, { recursive: true });
if (!existsSync(join(ROOT, '.tobi/outputs/.gitignore'))) writeFileSync(join(ROOT, '.tobi/outputs/.gitignore'), '*\n');
const md = join(mdDir, 'optimization-demo-latest.md');
writeFileSync(md, [`# Meetio — demo tối ưu (${new Date().toLocaleString('vi-VN')})`, '', ...sections.map(([t, r]) => renderMarkdown(t, r))].join('\n'));
console.log(`  Bảng Markdown: ${md}\n  Số liệu thô: ${OUT}`);
if (failures.length) console.log(`\n  Bước lỗi:\n${failures.map((f) => `   - ${f}`).join('\n')}`);
process.exit(failures.length ? 1 : 0);
