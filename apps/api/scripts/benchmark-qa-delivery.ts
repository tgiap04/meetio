/**
 * Q&A delivery benchmark (report §3.4.3, Table 3.4): the same question about the same meeting, answered as one
 * JSON response (POST /meetings/:id/qa) and as Server-Sent Events (POST /meetings/:id/qa/stream), against the
 * compiled API with a fake Gemini, over local HTTP. Two scenarios:
 *  - no injected delay;
 *  - the model writes in bursts: first output after 50 ms, the answer in 6 parts 200 ms apart (SSE), or the
 *    whole JSON after the same 1,050 ms — so both modes finish generating at the same nominal time.
 * One warm-up per mode, then 5 measured requests per mode, alternating which goes first. The thread is cleared
 * before every request, outside the timed window. The joined SSE deltas must equal the JSON answer.
 * Body bytes are counted at the client (SSE events included, HTTP headers not).
 * Not a phone, not Wi-Fi/4G, not real Gemini: it isolates what the delivery format changes.
 *
 *   node --env-file=../../.env --import tsx scripts/benchmark-qa-delivery.ts [result.json]
 */
import { startE2eApp } from '../src/test-support/e2e-app.js';
import { requireInfra, stats, writeResult } from './benchmark-support.js';

requireInfra('benchmark-qa-delivery');
type Mode = 'json' | 'sse';
const ROUNDS = 5;
const QUESTION = 'Nhóm marketing đề xuất tăng ngân sách bao nhiêu?';
const ANSWER = 'Nhóm marketing đề xuất tăng ngân sách quý bốn thêm mười phần trăm cho chiến dịch tháng mười hai, và anh Bình sẽ gửi báo cáo chi phí trước thứ Sáu.';
const SCENARIOS: { name: string; fake: Record<Mode, { generateDelayMs: number; streamDelayMs: number }> }[] = [
  { name: 'Không chèn trễ', fake: { json: { generateDelayMs: 0, streamDelayMs: 0 }, sse: { generateDelayMs: 0, streamDelayMs: 0 } } },
  { name: 'Giả lập sinh theo đợt', fake: { json: { generateDelayMs: 1050, streamDelayMs: 0 }, sse: { generateDelayMs: 50, streamDelayMs: 200 } } },
];

const e2e = await startE2eApp({ QA_MIN_SIMILARITY: '0.1' });
try {
  const owner = await e2e.createUser();
  const id = (await e2e.http('POST', '/meetings', owner.token, { source_language: 'vi-VN', audio_source: 'device_mic', recording_quality: 'standard', title: 'Họp ngân sách' })).body.id as string;
  const lines = ['nhóm marketing đề xuất tăng ngân sách quý bốn thêm mười phần trăm', 'anh Bình gửi báo cáo chi phí máy chủ trước thứ sáu'];
  await e2e.http('POST', `/meetings/${id}/segments/bulk`, owner.token, { segments: lines.map((text, i) => ({ seq: i + 1, text, started_at_ms: i * 5000, ended_at_ms: i * 5000 + 4000 })) });
  await e2e.http('POST', `/meetings/${id}/end`, owner.token, { last_seq: 2 });
  for (const t = Date.now(); (await e2e.http('GET', `/meetings/${id}`, owner.token)).body.status !== 'ready'; ) {
    if (Date.now() - t > 60_000) throw new Error('meeting never became ready');
    await new Promise((r) => setTimeout(r, 100));
  }
  e2e.gemini.answer = (prompt) => JSON.stringify({ not_found: false, answer: ANSWER, sources: [/\[(S\d+)\]/.exec(prompt)?.[1] ?? 'S1'], confidence: 'high' });
  e2e.gemini.streamPieces = 6;

  async function ask(mode: Mode): Promise<{ first: number; done: number; bytes: number; text: string }> {
    await e2e.http('DELETE', `/meetings/${id}/qa`, owner.token);
    const t0 = performance.now();
    const res = await fetch(`${e2e.baseUrl}/api/meetings/${id}/qa${mode === 'sse' ? '/stream' : ''}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${owner.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ question: QUESTION }),
    });
    if (res.status !== 200) throw new Error(`${mode} answered ${res.status}`);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    let pending = '';
    let first = 0;
    let joined = '';
    let final = '';
    let whole = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      const text = decoder.decode(value, { stream: true });
      if (mode === 'json') {
        whole += text;
        continue;
      }
      pending += text;
      const blocks = pending.split('\n\n');
      pending = blocks.pop() ?? '';
      for (const block of blocks) {
        const event = /^event: (.*)$/m.exec(block)?.[1];
        const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? 'null');
        if (event === 'delta' && data.text && !first) first = performance.now() - t0;
        if (event === 'delta') joined += data.text;
        if (event === 'reset') joined = '';
        if (event === 'done') final = data.answer.content;
      }
    }
    const done = performance.now() - t0;
    if (mode === 'json') return { first: done, done, bytes, text: JSON.parse(whole).answer.content };
    if (joined !== final) throw new Error('SSE deltas do not add up to the stored answer');
    return { first: first || done, done, bytes, text: final };
  }

  const result: Record<string, unknown> = { rounds: ROUNDS, question: QUESTION, transport: 'HTTP loopback, fake Gemini' };
  for (const s of SCENARIOS) {
    const first: Record<Mode, number[]> = { json: [], sse: [] };
    const done: Record<Mode, number[]> = { json: [], sse: [] };
    const bytes: Record<Mode, number> = { json: 0, sse: 0 };
    const texts: Record<Mode, string> = { json: '', sse: '' };
    for (let round = -1; round < ROUNDS; round++) {
      for (const mode of (round % 2 === 0 ? ['sse', 'json'] : ['json', 'sse']) as Mode[]) {
        Object.assign(e2e.gemini, s.fake[mode]);
        const r = await ask(mode);
        texts[mode] = r.text;
        bytes[mode] = r.bytes;
        if (round < 0) continue; // warm-up
        first[mode].push(r.first);
        done[mode].push(r.done);
      }
    }
    if (texts.json !== texts.sse) throw new Error('SSE and JSON answers differ');
    result[s.name] = {
      json: { firstContentMs: stats(first.json), doneMs: stats(done.json), bodyBytes: bytes.json },
      sse: { firstContentMs: stats(first.sse), doneMs: stats(done.sse), bodyBytes: bytes.sse },
    };
  }
  Object.assign(e2e.gemini, { generateDelayMs: 0, streamDelayMs: 0, streamPieces: 3 });
  writeResult(process.argv[2], result);
} finally {
  await e2e.close();
  // The harness's pg / Redis clients can keep the event loop alive after close(): end the run explicitly.
  process.exit(process.exitCode ?? 0);
}
