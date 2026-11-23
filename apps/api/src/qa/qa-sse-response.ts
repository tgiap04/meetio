import { HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { ApiErrorCode, QaStreamEvent, type AskResponse, type QaStreamError, type QaStreamEventName } from '@meetio/shared';
import { aiErrorToHttp } from '../ai/ai-http-error.js';
import type { AskOptions } from './qa.service.js';

const logger = new Logger('QaStream');

/** The error an event carries: the API code and message of an HttpException, never an internal error's text. */
function errorPayload(error: unknown): QaStreamError {
  const mapped = aiErrorToHttp(error);
  if (mapped instanceof HttpException) {
    const body = mapped.getResponse() as { code?: string; message?: string } | string;
    if (typeof body === 'object' && body.code) return { code: body.code, message: body.message ?? '' };
  }
  return { code: ApiErrorCode.INTERNAL_ERROR, message: 'Không trả lời được câu hỏi này' };
}

/**
 * Answers one already-checked question as Server-Sent Events (see `QaStreamEvent`). Headers go out
 * at once so the client sees the stream open; the answer follows as `delta`s; `done` carries the
 * stored pair. A client that hangs up aborts generation (nothing is stored) and gets no more writes.
 * Proxies are asked not to buffer, which would turn the stream back into one late response.
 */
export async function streamAnswer(res: Response, run: (options: AskOptions) => Promise<AskResponse>): Promise<void> {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const hangUp = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) hangUp.abort();
  });
  const send = (event: QaStreamEventName, data: unknown) => {
    if (!hangUp.signal.aborted) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  let attemptShown = 1;
  let sent = 0;
  try {
    const result = await run({
      signal: hangUp.signal,
      onAnswer: (answerSoFar, attempt) => {
        if (attempt !== attemptShown) {
          attemptShown = attempt;
          sent = 0;
          send(QaStreamEvent.RESET, {});
        }
        send(QaStreamEvent.DELTA, { text: answerSoFar.slice(sent) });
        sent = answerSoFar.length;
      },
    });
    send(QaStreamEvent.DONE, result);
  } catch (error) {
    // Name only — an error's message can carry the question or the answer (NFR-04).
    if (!hangUp.signal.aborted) logger.warn(`stream ended with an error (${error instanceof Error ? error.name : 'Error'})`);
    send(QaStreamEvent.ERROR, errorPayload(error));
  } finally {
    if (!res.writableEnded) res.end();
  }
}
