import { QaStreamEvent, type AskResponse, type QaStreamDelta, type QaStreamError } from '@meetio/shared';
import { ApiStreamError } from './api-stream-error';
import { createSseParser } from './sse-parser';

/** The slice of a fetch Response the client reads (`expo/fetch` in the app, a fake in tests). */
export interface StreamResponse {
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  body: ReadableStream<Uint8Array> | null;
  text(): Promise<string>;
}

export interface QaStreamDeps {
  fetch(url: string, init: { method: 'POST'; headers: Record<string, string>; body: string; signal?: AbortSignal }): Promise<StreamResponse>;
  baseUrl: string;
  token(): string | null;
  /** Refreshes the access token (the same single-flight refresh axios uses). */
  refresh(): Promise<unknown>;
}

const STREAM_BROKEN = 'NETWORK';

async function refusal(res: StreamResponse): Promise<ApiStreamError> {
  try {
    const body = JSON.parse(await res.text()) as { error?: { code?: string; message?: string } };
    return new ApiStreamError(body.error?.code ?? STREAM_BROKEN, body.error?.message ?? '', res.status);
  } catch {
    return new ApiStreamError(STREAM_BROKEN, '', res.status);
  }
}

/**
 * Asks a question on a streaming Q&A endpoint (`QaStreamEvent`): `onText` gets the answer as it is
 * written, and the promise resolves with the stored pair — what the plain endpoint returns. An expired
 * token is refreshed once. Where the platform cannot read a response as a stream, the body is read
 * whole at the end: the same answer, just without the typing effect, and never a second request.
 */
export async function askQuestionStream(
  path: string,
  body: unknown,
  onText: (answerSoFar: string) => void,
  deps: QaStreamDeps,
  signal?: AbortSignal,
): Promise<AskResponse> {
  const post = () =>
    deps.fetch(`${deps.baseUrl}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${deps.token() ?? ''}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(body),
      signal,
    });

  let res = await post();
  if (res.status === 401) {
    await deps.refresh();
    res = await post();
  }
  if (!res.ok || !res.headers.get('content-type')?.startsWith('text/event-stream')) throw await refusal(res);

  let answer = '';
  let result: AskResponse | null = null;
  let failure: ApiStreamError | null = null;
  const parser = createSseParser(({ event, data }) => {
    if (event === QaStreamEvent.DELTA) onText((answer += (JSON.parse(data) as QaStreamDelta).text));
    else if (event === QaStreamEvent.RESET) onText((answer = ''));
    else if (event === QaStreamEvent.DONE) result = JSON.parse(data) as AskResponse;
    else if (event === QaStreamEvent.ERROR) {
      const e = JSON.parse(data) as QaStreamError;
      failure = new ApiStreamError(e.code, e.message);
    }
  });

  if (res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      parser.feed(decoder.decode(value, { stream: true }));
    }
    parser.feed(decoder.decode());
  } else {
    parser.feed(await res.text());
  }

  if (failure) throw failure;
  if (!result) throw new ApiStreamError(STREAM_BROKEN, '');
  return result;
}
