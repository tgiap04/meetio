import { ReadableStream } from 'stream/web';
import { TextDecoder as NodeTextDecoder, TextEncoder } from 'util';
import { ApiStreamError } from './api-stream-error';
import { askQuestionStream, type QaStreamDeps, type StreamResponse } from './qa-stream';

if (!globalThis.TextDecoder) Object.assign(globalThis, { TextDecoder: NodeTextDecoder });

const DONE = { question: { id: 'q' }, answer: { id: 'a', content: 'Ngân sách tăng 10%.' } };
const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

function streamOf(chunks: string[]): StreamResponse {
  const bytes = new TextEncoder();
  return {
    status: 200,
    ok: true,
    headers: { get: (n) => (n.toLowerCase() === 'content-type' ? 'text/event-stream; charset=utf-8' : null) },
    body: new ReadableStream<Uint8Array>({
      start(c) {
        chunks.forEach((chunk) => c.enqueue(bytes.encode(chunk)));
        c.close();
      },
    }) as unknown as StreamResponse['body'],
    text: async () => chunks.join(''),
  };
}
const jsonOf = (status: number, body: unknown): StreamResponse => ({
  status,
  ok: false,
  headers: { get: (n) => (n.toLowerCase() === 'content-type' ? 'application/json' : null) },
  body: null,
  text: async () => JSON.stringify(body),
});

function deps(responses: StreamResponse[]) {
  const calls: { url: string; auth: string; body: string }[] = [];
  let token = 't1';
  const d: QaStreamDeps = {
    baseUrl: 'https://api.test/api',
    token: () => token,
    refresh: jest.fn(async () => void (token = 't2')),
    fetch: jest.fn(async (url, init) => {
      calls.push({ url, auth: init.headers.Authorization, body: init.body });
      return responses.shift()!;
    }),
  };
  return { d, calls };
}

describe('askQuestionStream', () => {
  it('posts the question with the access token, shows the answer as it grows, and resolves with the stored pair', async () => {
    const { d, calls } = deps([streamOf([sse('delta', { text: 'Ngân sách ' }), sse('delta', { text: 'tăng 10%.' }), sse('done', DONE)])]);
    const shown: string[] = [];
    await expect(askQuestionStream('/meetings/m1/qa/stream', { question: 'q?' }, (t) => shown.push(t), d)).resolves.toEqual(DONE);
    expect(calls).toEqual([{ url: 'https://api.test/api/meetings/m1/qa/stream', auth: 'Bearer t1', body: '{"question":"q?"}' }]);
    expect(shown).toEqual(['Ngân sách ', 'Ngân sách tăng 10%.']);
  });

  it('a reset (the model\'s reply is retried) starts the shown text over', async () => {
    const { d } = deps([streamOf([sse('delta', { text: 'sai' }), sse('reset', {}), sse('delta', { text: 'đúng' }), sse('done', DONE)])]);
    const shown: string[] = [];
    await askQuestionStream('/qa/stream', { question: 'q' }, (t) => shown.push(t), d);
    expect(shown).toEqual(['sai', '', 'đúng']);
  });

  it('an error event rejects with the API code and message', async () => {
    const { d } = deps([streamOf([sse('delta', { text: 'a' }), sse('error', { code: 'QUOTA_EXCEEDED', message: 'Hết hạn mức' })])]);
    await expect(askQuestionStream('/qa/stream', {}, () => undefined, d)).rejects.toMatchObject({ code: 'QUOTA_EXCEEDED', message: 'Hết hạn mức' });
  });

  it('a refusal before streaming (plain HTTP error envelope) rejects with its code, message and status', async () => {
    const { d } = deps([jsonOf(409, { error: { code: 'MEETING_NOT_READY', message: 'Cuộc họp chưa xử lý xong', details: {} } })]);
    const error = await askQuestionStream('/meetings/m/qa/stream', {}, () => undefined, d).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiStreamError);
    expect(error).toMatchObject({ code: 'MEETING_NOT_READY', message: 'Cuộc họp chưa xử lý xong', status: 409 });
  });

  it('an expired access token is refreshed once and the question asked again — never more', async () => {
    const ok = deps([jsonOf(401, { error: { code: 'TOKEN_EXPIRED', message: '' } }), streamOf([sse('done', DONE)])]);
    await expect(askQuestionStream('/qa/stream', {}, () => undefined, ok.d)).resolves.toEqual(DONE);
    expect(ok.calls.map((c) => c.auth)).toEqual(['Bearer t1', 'Bearer t2']);

    const twice = deps([jsonOf(401, {}), jsonOf(401, { error: { code: 'TOKEN_EXPIRED', message: 'hết hạn' } })]);
    await expect(askQuestionStream('/qa/stream', {}, () => undefined, twice.d)).rejects.toMatchObject({ status: 401 });
    expect(twice.d.refresh).toHaveBeenCalledTimes(1);
  });

  it('a stream that ends without "done" is a failure, not an empty answer', async () => {
    const { d } = deps([streamOf([sse('delta', { text: 'nửa câu' })])]);
    await expect(askQuestionStream('/qa/stream', {}, () => undefined, d)).rejects.toBeInstanceOf(ApiStreamError);
  });

  it('where the response cannot be read as a stream, the whole body is read at the end — same result, no second request', async () => {
    const whole = { ...streamOf([sse('delta', { text: 'cả câu' }), sse('done', DONE)]), body: null };
    const { d, calls } = deps([whole]);
    await expect(askQuestionStream('/qa/stream', {}, () => undefined, d)).resolves.toEqual(DONE);
    expect(calls).toHaveLength(1);
  });
});
