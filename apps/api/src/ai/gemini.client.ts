import type { UsageTracker } from './usage-tracker.js';
import { AiServiceUnavailableError } from './ai-errors.js';
import type { GeminiCallRunner } from './gemini-call-runner.js';
import type { PiiRedactor } from './pii/pii-redactor.js';
import { restoreStreaming } from './pii/pii-stream-restore.js';
import type {
  EmbedRequest,
  EmbedResult,
  GeminiClientOptions,
  Attribution,
  GenAiContents,
  GenAiModels,
  GenerateRequest,
  GenerateResult,
  TranscribeRequest,
} from './gemini.types.js';

export type * from './gemini.types.js';

/** Transcription prompt: verbatim, nothing but the words (no labels/timestamps), empty when nothing is intelligible. */
const transcribePrompt = (language: string) =>
  `Transcribe this audio verbatim. The speaker is using the language ${language}. ` +
  'Output only the transcript text: no timestamps, no speaker labels, no quotation marks, no commentary or translation. ' +
  'If there is no intelligible speech, output nothing at all.';

/** Appended to the system instruction when a prompt carries placeholders, so the answer keeps them restorable. */
const PLACEHOLDER_NOTE =
  'Some personal data in the input was replaced by placeholders such as [PHONE_1A2B3C4D] or [EMAIL_5E6F7A8B]. ' +
  'Treat each as the value it stands for and copy it exactly, brackets included, wherever you mention that value.';

const normalise = (v: number[]) => {
  const norm = Math.hypot(...v);
  return norm > 0 ? v.map((x) => x / norm) : v;
};

/**
 * Shared Gemini access for the pipeline and search. Every call: budget check →
 * key-pool runner (rotation, 429 rest, retries, concurrency) → a usage_records
 * row with real token counts. Prompts, texts and responses are never logged (NFR-04).
 *
 * With a `redactor`, personal data in every prompt and every text to embed is replaced by per-owner
 * placeholders before it leaves (pii/pii-redactor.ts), and generated text gets the originals back —
 * callers store and show real values, Gemini never sees them. Audio (`transcribeAudio`) cannot be redacted.
 */
export class GeminiClient {
  constructor(
    private readonly runner: GeminiCallRunner<GenAiModels> | null,
    private readonly usage: UsageTracker,
    private readonly options: GeminiClientOptions,
    private readonly redactor: PiiRedactor | null = null,
  ) {}

  isConfigured(): boolean {
    return this.runner !== null;
  }

  async generateText(request: GenerateRequest): Promise<GenerateResult> {
    const runner = this.requireRunner();
    await this.usage.assertWithinBudget(request.userId);
    const { contents, systemInstruction, mapping } = this.prepare(request);
    const response = await runner.run(request.signal, (models) =>
      models.generateContent({ model: this.options.textModel, contents, config: this.config(request, systemInstruction) }),
    );
    const text = response.text ?? '';
    const result = {
      text: this.redactor && mapping ? this.redactor.restore(text, mapping) : text,
      inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
      outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
    };
    await this.record(request, this.options.textModel, result.inputTokens, result.outputTokens);
    return result;
  }

  /**
   * `generateText` as a stream: `onText` gets the whole text received so far after every chunk
   * (personal data restored, a placeholder still arriving held back), and the full result resolves at
   * the end. Usage is recorded once the stream has finished.
   */
  async generateTextStream(request: GenerateRequest, onText: (textSoFar: string) => void): Promise<GenerateResult> {
    const runner = this.requireRunner();
    await this.usage.assertWithinBudget(request.userId);
    const { contents, systemInstruction, mapping } = this.prepare(request);
    let raw = '';
    let usage: { promptTokenCount?: number; candidatesTokenCount?: number } | undefined;
    try {
      await runner.run(request.signal, async (models) => {
        raw = '';
        const stream = await models.generateContentStream({ model: this.options.textModel, contents, config: this.config(request, systemInstruction) });
        for await (const chunk of stream) {
          raw += chunk.text ?? '';
          if (chunk.usageMetadata) usage = chunk.usageMetadata;
          onText(this.redactor && mapping ? restoreStreaming(this.redactor, raw, mapping) : raw);
        }
      });
    } catch (error) {
      // Gemini reports usage only with the last chunk. Text was generated (and maybe read) all the same:
      // count it, estimated at ~4 characters per token, so a hang-up is not a way around the budget.
      if (raw) await this.record(request, this.options.textModel, Math.ceil(contents.length / 4), Math.ceil(raw.length / 4)).catch(() => undefined);
      throw error;
    }
    const result = {
      text: this.redactor && mapping ? this.redactor.restore(raw, mapping) : raw,
      inputTokens: usage?.promptTokenCount ?? 0,
      outputTokens: usage?.candidatesTokenCount ?? 0,
    };
    await this.record(request, this.options.textModel, result.inputTokens, result.outputTokens);
    return result;
  }

  /**
   * Speech-to-text for one short chunk (Phase 18 server fallback). The audio goes to Gemini as
   * inlineData and is neither stored nor logged (NFR-04); only token counts reach usage_records.
   */
  async transcribeAudio(request: TranscribeRequest): Promise<GenerateResult> {
    const runner = this.requireRunner();
    await this.usage.assertWithinBudget(request.userId);
    const contents: GenAiContents = [
      {
        role: 'user',
        parts: [{ inlineData: { mimeType: request.mimeType, data: request.audio.toString('base64') } }, { text: transcribePrompt(request.language) }],
      },
    ];
    const response = await runner.run(request.signal, (models) =>
      models.generateContent({ model: this.options.textModel, contents, config: { abortSignal: request.signal } }),
    );
    const result = {
      text: (response.text ?? '').trim(),
      inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
      outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
    };
    await this.record({ ...request, operation: 'stt' }, this.options.textModel, result.inputTokens, result.outputTokens);
    return result;
  }

  /**
   * Embeds a batch. Gemini's embed API reports no token usage, so each text is
   * counted with countTokens first (free) — the real number goes to usage_records
   * and to the chunk's token_count (clarifications 2026-09-26).
   */
  async embed(request: EmbedRequest): Promise<EmbedResult> {
    const runner = this.requireRunner();
    if (request.texts.length === 0) return { vectors: [], tokenCounts: [] };
    await this.usage.assertWithinBudget(request.userId);
    const model = this.options.embeddingModel;
    const texts = this.redactor ? request.texts.map((t) => this.redactor!.redact(t, request.userId).text) : request.texts;

    const [tokenCounts, response] = await Promise.all([
      Promise.all(
        texts.map(async (text) => {
          const counted = await runner.run(request.signal, (m) => m.countTokens({ model, contents: text, config: { abortSignal: request.signal } }));
          if (typeof counted.totalTokens !== 'number') throw new AiServiceUnavailableError('countTokens không trả về số token');
          return counted.totalTokens;
        }),
      ),
      runner.run(request.signal, (m) =>
        m.embedContent({
          model,
          contents: texts,
          config: { outputDimensionality: this.options.dimensions, taskType: request.taskType, abortSignal: request.signal },
        }),
      ),
    ]);

    // The embed call succeeded, so it is billed whether or not its output is usable: account first.
    await this.record(request, model, tokenCounts.reduce((a, b) => a + b, 0), 0);
    const vectors = (response.embeddings ?? []).map((e) => e.values ?? []);
    if (vectors.length !== request.texts.length || vectors.some((v) => v.length !== this.options.dimensions)) {
      throw new AiServiceUnavailableError(`Gemini trả về ${vectors.length} vector cho ${request.texts.length} đoạn, sai kích thước`);
    }
    // A truncated (768 of 3072) Gemini embedding is not unit-length; cosine search expects it to be.
    return { vectors: vectors.map(normalise), tokenCounts };
  }

  /** The prompt as Gemini gets it: personal data replaced (when redacting) and the model told to keep placeholders. */
  private prepare(request: GenerateRequest) {
    const redacted = this.redactor?.redact(request.prompt, request.userId);
    const mapping = redacted && redacted.mapping.size > 0 ? redacted.mapping : null;
    const systemInstruction = mapping ? [request.systemInstruction, PLACEHOLDER_NOTE].filter(Boolean).join('\n') : request.systemInstruction;
    return { contents: redacted?.text ?? request.prompt, systemInstruction, mapping };
  }

  private config(request: GenerateRequest, systemInstruction: string | undefined) {
    return {
      systemInstruction,
      responseMimeType: request.json || request.responseSchema ? 'application/json' : undefined,
      responseSchema: request.responseSchema,
      abortSignal: request.signal,
    };
  }

  private requireRunner(): GeminiCallRunner<GenAiModels> {
    if (!this.runner) throw new AiServiceUnavailableError('Chưa cấu hình GEMINI_API_KEY');
    return this.runner;
  }

  private record(a: Attribution, model: string, inputTokens: number, outputTokens: number): Promise<void> {
    return this.usage.record({ userId: a.userId, meetingId: a.meetingId, operation: a.operation, model, inputTokens, outputTokens });
  }
}
