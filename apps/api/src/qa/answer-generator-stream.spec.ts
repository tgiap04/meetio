import { jest } from '@jest/globals';
import type { GeminiClient, GenerateRequest, GenerateResult } from '../ai/gemini.client.js';
import { AnswerGenerator } from './answer-generator.js';
import { buildContext } from './context-builder.js';

const passages = buildContext([
  { id: 'a', meetingId: 'm', meetingTitle: 'Họp', meetingDate: new Date('2026-09-20'), seq: 1, content: 'Bình phụ trách báo cáo', score: 0.9, via: 'vector' },
]);
const input = { userId: 'u', meetingId: 'm', question: 'Ai phụ trách?', history: [], passages, signal: new AbortController().signal };

/** A Gemini stand-in that streams each scripted reply in two halves. */
function fakeGemini(replies: string[]) {
  let call = 0;
  const generateTextStream = jest.fn(async (_r: GenerateRequest, onText: (t: string) => void): Promise<GenerateResult> => {
    const text = replies[Math.min(call++, replies.length - 1)];
    onText(text.slice(0, Math.floor(text.length / 2)));
    onText(text);
    return { text, inputTokens: 10, outputTokens: 5 };
  });
  const generateText = jest.fn(async () => ({ text: replies[0], inputTokens: 1, outputTokens: 1 }));
  return { gemini: { generateTextStream, generateText } as unknown as GeminiClient, generateTextStream, generateText };
}

const GOOD = JSON.stringify({ not_found: false, answer: 'Bình phụ trách.', sources: ['S1'], confidence: 'high' });

describe('AnswerGenerator streaming', () => {
  it('streams the answer text as it grows, numbered by attempt, and returns the parsed answer', async () => {
    const f = fakeGemini([GOOD]);
    const seen: [string, number][] = [];
    const out = await new AnswerGenerator(f.gemini).answer({ ...input, onAnswer: (text, attempt) => seen.push([text, attempt]) });
    expect(f.generateText).not.toHaveBeenCalled();
    expect(seen.at(-1)).toEqual(['Bình phụ trách.', 1]);
    expect(seen.every(([, attempt]) => attempt === 1)).toBe(true);
    expect(out).toMatchObject({ notFound: false, answer: 'Bình phụ trách.', tokens: 15 });
  });

  it('only reports when the answer text actually grew (no repeats for JSON outside the answer)', async () => {
    const f = fakeGemini([GOOD]);
    const seen: string[] = [];
    await new AnswerGenerator(f.gemini).answer({ ...input, onAnswer: (text) => seen.push(text) });
    expect(new Set(seen).size).toBe(seen.length);
  });

  it('a malformed reply is retried, and the retry is a new attempt the client can start over from', async () => {
    const f = fakeGemini(['{"answer":"lỗi định dạng"', GOOD]);
    const attempts: number[] = [];
    const out = await new AnswerGenerator(f.gemini).answer({ ...input, onAnswer: (_t, attempt) => attempts.push(attempt) });
    expect(attempts[0]).toBe(1);
    expect(attempts.at(-1)).toBe(2);
    expect(out.answer).toBe('Bình phụ trách.');
  });

  it('a stream that starts over inside one attempt (the call was retried mid-stream) is announced as a new run', async () => {
    const generateTextStream = jest.fn(async (_r: GenerateRequest, onText: (t: string) => void): Promise<GenerateResult> => {
      onText('{"not_found":false,"answer":"Bình phụ');
      onText('{"not_found":false,"answer":"Bì'); // the transport retried: the text restarted
      onText(GOOD);
      return { text: GOOD, inputTokens: 1, outputTokens: 1 };
    });
    const seen: [string, number][] = [];
    await new AnswerGenerator({ generateTextStream } as unknown as GeminiClient).answer({ ...input, onAnswer: (t, run) => seen.push([t, run]) });
    expect(seen).toEqual([
      ['Bình phụ', 1],
      ['Bì', 2],
      ['Bình phụ trách.', 2],
    ]);
  });

  it('without onAnswer it asks for the whole reply, as before', async () => {
    const f = fakeGemini([GOOD]);
    await new AnswerGenerator(f.gemini).answer(input);
    expect(f.generateTextStream).not.toHaveBeenCalled();
    expect(f.generateText).toHaveBeenCalledTimes(1);
  });
});
