/** Request / response shapes of `GeminiClient` and the slice of `@google/genai` it drives. */
/** A Gemini content part: plain text, or inline binary data (audio) as base64. */
export type GenAiPart = { text?: string } | { inlineData: { mimeType: string; data: string } };
export type GenAiContents = string | Array<{ role?: string; parts: GenAiPart[] }>;

export interface GenAiResponse {
  text?: string;
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
}

/** The slice of `@google/genai`'s `ai.models` this client uses — injectable so tests need no network. */
export interface GenAiModels {
  generateContent(params: {
    model: string;
    contents: GenAiContents;
    config?: { systemInstruction?: string; responseMimeType?: string; responseSchema?: Record<string, unknown>; abortSignal?: AbortSignal };
  }): Promise<GenAiResponse>;
  /** Same request, answered as a stream of partial responses (usage arrives with the last one). */
  generateContentStream(params: {
    model: string;
    contents: GenAiContents;
    config?: { systemInstruction?: string; responseMimeType?: string; responseSchema?: Record<string, unknown>; abortSignal?: AbortSignal };
  }): Promise<AsyncIterable<GenAiResponse>>;
  embedContent(params: {
    model: string;
    contents: string[];
    config?: { outputDimensionality?: number; taskType?: string; abortSignal?: AbortSignal };
  }): Promise<{ embeddings?: { values?: number[] }[] }>;
  countTokens(params: { model: string; contents: string; config?: { abortSignal?: AbortSignal } }): Promise<{ totalTokens?: number }>;
}

export interface Attribution {
  userId: string;
  meetingId: string | null;
  /** Free-form label stored in usage_records, e.g. "summarize", "embed", "search". */
  operation: string;
  signal?: AbortSignal;
}

export interface GenerateRequest extends Attribution {
  prompt: string;
  systemInstruction?: string;
  json?: boolean;
  /** Gemini structured output: the response must match this OpenAPI-style schema. Implies `json`. */
  responseSchema?: Record<string, unknown>;
}

export interface GenerateResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

export interface TranscribeRequest extends Omit<Attribution, 'operation'> {
  audio: Buffer;
  mimeType: string;
  /** BCP-47 tag the speaker is using, e.g. "vi-VN". */
  language: string;
}

export type EmbedTaskType = 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY' | 'SEMANTIC_SIMILARITY';

export interface EmbedRequest extends Attribution {
  texts: string[];
  taskType: EmbedTaskType;
}

export interface EmbedResult {
  /** One L2-normalised 768-d vector per input text, same order. */
  vectors: number[][];
  /** Real token count per input text, from countTokens. */
  tokenCounts: number[];
}

export interface GeminiClientOptions {
  textModel: string;
  embeddingModel: string;
  dimensions: number;
}
