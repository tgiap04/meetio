import { jest } from '@jest/globals';
import { hasInfra, startE2eApp, type E2eApp } from '../../test-support/e2e-app.js';

const maybeDescribe = hasInfra ? describe : describe.skip;
const NEW_MEETING = { source_language: 'vi-VN', audio_source: 'device_mic', recording_quality: 'standard' };

interface SseEvent {
  event: string;
  data: any;
}

maybeDescribe('question answering as a stream (e2e, compiled server + fake Gemini streaming over SSE)', () => {
  jest.setTimeout(120_000);
  let e2e: E2eApp;
  let owner: { id: string; token: string };
  let meetingId: string;

  const waitFor = async <T>(read: () => Promise<T>, done: (v: T) => boolean): Promise<T> => {
    const deadline = Date.now() + 30_000;
    for (;;) {
      const v = await read();
      if (done(v)) return v;
      if (Date.now() > deadline) throw new Error(`timeout: ${JSON.stringify(v)}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  };

  /** POSTs and reads the SSE body; `stopAfter` hangs up after that many events. */
  async function ask(path: string, token: string, body: unknown, stopAfter = Infinity) {
    const abort = new AbortController();
    const res = await fetch(`${e2e.baseUrl}/api${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: abort.signal,
    });
    const events: SseEvent[] = [];
    if (!res.headers.get('content-type')?.startsWith('text/event-stream')) return { res, events, json: await res.json() };
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let cut: number;
        while ((cut = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 2);
          const event = /^event: (.*)$/m.exec(block)?.[1] ?? 'message';
          events.push({ event, data: JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? 'null') });
          if (events.length >= stopAfter) {
            abort.abort();
            return { res, events, json: null };
          }
        }
      }
    } catch (error) {
      if (!abort.signal.aborted) throw error;
    }
    return { res, events, json: null };
  }

  beforeAll(async () => {
    e2e = await startE2eApp({ QA_MIN_SIMILARITY: '0.3' });
    owner = await e2e.createUser();
    meetingId = (await e2e.http('POST', '/meetings', owner.token, { ...NEW_MEETING, title: 'Họp ngân sách' })).body.id;
    const lines = ['ngân sách quý bốn tăng mười phần trăm cho marketing', 'nhóm thiết kế xin nghỉ lễ tuần sau'];
    await e2e.http('POST', `/meetings/${meetingId}/segments/bulk`, owner.token, {
      segments: lines.map((text, i) => ({ seq: i + 1, text, started_at_ms: i * 5000, ended_at_ms: i * 5000 + 4000 })),
    });
    await e2e.http('POST', `/meetings/${meetingId}/end`, owner.token, { last_seq: lines.length });
    await waitFor(async () => (await e2e.http('GET', `/meetings/${meetingId}`, owner.token)).body, (m) => m.status === 'ready');
    e2e.gemini.answer = (prompt) => {
      const label = /\[(S\d+)\]/.exec(prompt)?.[1];
      return JSON.stringify({ not_found: false, answer: 'Ngân sách quý bốn tăng mười phần trăm, dành cho marketing.', sources: label ? [label] : [], confidence: 'high' });
    };
  });
  afterAll(async () => e2e?.close());

  it('streams the answer in pieces that add up to the stored answer, then sends the same pair the plain endpoint returns', async () => {
    const { res, events } = await ask(`/meetings/${meetingId}/qa/stream`, owner.token, { question: 'ngân sách quý bốn tăng bao nhiêu' });
    expect(res.status).toBe(200);
    const deltas = events.filter((e) => e.event === 'delta');
    expect(deltas.length).toBeGreaterThan(1);
    const done = events.at(-1)!;
    expect(done.event).toBe('done');
    expect(deltas.map((d) => d.data.text).join('')).toBe(done.data.answer.content);
    expect(done.data.answer).toMatchObject({ role: 'assistant', not_found: false, citations: [expect.objectContaining({ meeting_id: meetingId })] });
    const history = (await e2e.http('GET', `/meetings/${meetingId}/qa`, owner.token)).body.items.map((m: { id: string }) => m.id);
    expect(history.slice(-2)).toEqual([done.data.question.id, done.data.answer.id]);
    expect(e2e.logs()).not.toContain(done.data.answer.content);
  });

  it('refuses as plain HTTP before streaming: another user\'s meeting, a meeting not ready, an unknown entity', async () => {
    const stranger = await e2e.createUser();
    const foreign = await ask(`/meetings/${meetingId}/qa/stream`, stranger.token, { question: 'ngân sách' });
    expect(foreign.res.status).toBe(404);
    expect(foreign.json.error.code).toBe('MEETING_NOT_FOUND');
    const live = (await e2e.http('POST', '/meetings', owner.token, { ...NEW_MEETING, title: 'Đang ghi' })).body.id;
    const notReady = await ask(`/meetings/${live}/qa/stream`, owner.token, { question: 'có gì' });
    expect(notReady.res.status).toBe(409);
    const entity = await ask('/qa/stream', owner.token, { question: 'ngân sách', entity_id: '00000000-0000-4000-8000-00000000dead' });
    expect(entity.res.status).toBe(404);
    expect((await fetch(`${e2e.baseUrl}/api/qa/stream`, { method: 'POST' })).status).toBe(401);
  });

  it('streams across all meetings too', async () => {
    const { events } = await ask('/qa/stream', owner.token, { question: 'ngân sách quý bốn tăng bao nhiêu' });
    expect(events.at(-1)).toMatchObject({ event: 'done', data: { answer: { not_found: false } } });
  });

  it('the stream routes share the 30-per-hour question limit with the plain ones — not a second allowance', async () => {
    const asker = await e2e.createUser();
    for (let i = 0; i < 15; i++) expect((await e2e.http('POST', '/qa', asker.token, { question: `câu hỏi ${i}` })).status).toBe(200);
    for (let i = 0; i < 15; i++) expect((await ask('/qa/stream', asker.token, { question: `câu hỏi luồng ${i}` })).res.status).toBe(200);
    expect((await ask('/qa/stream', asker.token, { question: 'câu thứ 31' })).res.status).toBe(429);
    expect((await e2e.http('POST', '/qa', asker.token, { question: 'câu thứ 32' })).status).toBe(429);
  });

  it('a client that hangs up mid-answer stops it: nothing is stored', async () => {
    e2e.gemini.streamPieces = 6;
    e2e.gemini.streamDelayMs = 300;
    try {
      const before = (await e2e.http('GET', `/meetings/${meetingId}/qa`, owner.token)).body.items.length;
      const { events } = await ask(`/meetings/${meetingId}/qa/stream`, owner.token, { question: 'ngân sách quý bốn tăng bao nhiêu' }, 1);
      expect(events[0].event).toBe('delta');
      await new Promise((r) => setTimeout(r, 2500)); // longer than the rest of the stream would take
      expect((await e2e.http('GET', `/meetings/${meetingId}/qa`, owner.token)).body.items).toHaveLength(before);
    } finally {
      e2e.gemini.streamPieces = 3;
      e2e.gemini.streamDelayMs = 0;
    }
  });
});
