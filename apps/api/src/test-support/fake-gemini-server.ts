import { createServer, type Server } from 'node:http';
import { fakeEmbedding } from './fake-embedding.js';
import { FakeGeminiLive } from './fake-gemini-live.js';

export interface GeminiCall {
  key: string;
  method: 'batchEmbedContents' | 'countTokens' | 'generateContent' | 'other';
  model: string;
}

const textsOf = (body: { contents?: { parts?: { text?: string }[] }[]; requests?: { content?: { parts?: { text?: string }[] } }[] }) =>
  (body.requests?.map((r) => r.content) ?? body.contents ?? []).map((c) => (c?.parts ?? []).map((p) => p.text ?? '').join(' '));

/**
 * Speaks Gemini's REST API (the paths @google/genai calls) over real HTTP, so
 * the compiled API's key pool, SDK and pipeline run end to end with no key and
 * no network. Knows which key made each call, and can answer 429 for chosen
 * keys to exercise rotation.
 */
export class FakeGeminiServer {
  readonly calls: GeminiCall[] = [];
  /** Every request body exactly as received — what Gemini would see (the PII redaction e2e scans it). */
  readonly requestBodies: string[] = [];
  readonly rateLimited = new Set<string>();
  /** When set, every generateContent call fails with HTTP 400 and this message (a provider error echoing data back). */
  failGenerate: string | null = null;
  /** Answer to an extraction prompt; defaults to "nothing found". */
  generate: (prompt: string) => string = () => '{"entities":[],"relations":[]}';
  /** Answer to a summary prompt (told apart by its system instruction); defaults to one point citing the first part. */
  summarize: (prompt: string) => string = (prompt) => {
    const label = /\[([CP]\d+)\]/.exec(prompt)?.[1] ?? 'C1';
    return JSON.stringify({ insufficient: false, summary_points: [{ text: 'Tóm tắt thử', sources: [label] }], decisions: [], action_items: [] });
  };
  /** Answer to a question-answering prompt; defaults to citing the first passage. */
  answer: (prompt: string) => string = (prompt) => {
    const label = /\[(S\d+)\]/.exec(prompt)?.[1];
    return JSON.stringify(
      label
        ? { not_found: false, answer: 'Câu trả lời thử', sources: [label], confidence: 'high' }
        : { not_found: true, answer: '', sources: [], confidence: 'low' },
    );
  };
  /** Answer to a speech-to-text call (a generateContent whose parts carry inlineData); defaults to a fixed transcript. */
  transcribe: (audio: { mimeType: string; data: string }, prompt: string) => string = () => 'xin chào các bạn';
  /** `streamGenerateContent`: the answer goes out in this many pieces, this far apart (SSE, as Gemini streams). */
  streamPieces = 3;
  streamDelayMs = 0;
  /** Every generateContent answer waits this long — holds a pipeline in `processing` for tests that need it there. */
  generateDelayMs = 0;
  /** The Live (WebSocket) side of the fake, for streaming speech-to-text. */
  readonly live = new FakeGeminiLive();
  private server!: Server;
  baseUrl = '';

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const key = String(req.headers['x-goog-api-key'] ?? '');
        const match = /\/models\/([^:]+):(\w+)/.exec(req.url ?? '');
        const model = match?.[1] ?? '';
        const streaming = match?.[2] === 'streamGenerateContent';
        const method = (['batchEmbedContents', 'countTokens', 'generateContent'].includes(match?.[2] ?? '') ? match![2] : 'other') as GeminiCall['method'];
        this.calls.push({ key, method, model });
        this.requestBodies.push(raw);
        const send = (status: number, body: unknown) => {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(JSON.stringify(body));
        };
        if (this.rateLimited.has(key)) {
          send(429, {
            error: {
              code: 429,
              status: 'RESOURCE_EXHAUSTED',
              message: 'Quota exceeded',
              details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '30s' }],
            },
          });
          return;
        }
        const body = raw ? JSON.parse(raw) : {};
        const texts = textsOf(body);
        if (method === 'batchEmbedContents') {
          const dims = body.requests?.[0]?.outputDimensionality ?? 768;
          send(200, { embeddings: texts.map((t: string) => ({ values: fakeEmbedding(t, dims) })) });
        } else if (method === 'countTokens') {
          send(200, { totalTokens: texts.join(' ').split(/\s+/).filter(Boolean).length });
        } else {
          if (this.failGenerate) {
            send(400, { error: { code: 400, message: this.failGenerate, status: 'INVALID_ARGUMENT' } });
            return;
          }
          const system = (body.systemInstruction?.parts ?? []).map((p: { text?: string }) => p.text ?? '').join(' ');
          const prompt = texts.join('\n');
          const inline = (body.contents ?? []).flatMap((c: { parts?: { inlineData?: { mimeType: string; data: string } }[] }) => c.parts ?? []).find((p: { inlineData?: unknown }) => p.inlineData)?.inlineData;
          const text = inline
            ? this.transcribe(inline, prompt)
            : system.includes('executive summary')
            ? this.summarize(prompt)
            : system.includes("answer questions about the user's own meetings")
              ? this.answer(prompt)
              : this.generate(prompt);
          const answer = () =>
            streaming
              ? void this.streamText(res, text)
              : send(200, { candidates: [{ content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 } });
          if (this.generateDelayMs > 0) setTimeout(answer, this.generateDelayMs);
          else answer();
        }
      });
    });
    this.live.attach(this.server);
    await new Promise<void>((resolve) => this.server.listen(0, resolve));
    this.baseUrl = `http://localhost:${(this.server.address() as { port: number }).port}`;
  }

  /** Writes `text` as Gemini's SSE stream: a few partial responses, usage on the last. */
  private async streamText(res: import('node:http').ServerResponse, text: string): Promise<void> {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const size = Math.ceil(text.length / this.streamPieces) || 1;
    for (let at = 0; at < text.length || at === 0; at += size) {
      if (res.destroyed) return;
      const last = at + size >= text.length;
      const chunk = { candidates: [{ content: { role: 'model', parts: [{ text: text.slice(at, at + size) }] } }], ...(last ? { usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 } } : {}) };
      res.write(`data: ${JSON.stringify(chunk)}\r\n\r\n`);
      if (!last && this.streamDelayMs > 0) await new Promise((r) => setTimeout(r, this.streamDelayMs));
      if (last) break;
    }
    res.end();
  }

  stop(): Promise<void> {
    this.live.close();
    return new Promise((resolve) => this.server.close(() => resolve()));
  }
}
