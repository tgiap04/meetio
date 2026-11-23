import type {
  AskGlobalRequest,
  AskMeetingRequest,
  AskResponse,
  QaHistoryResponse,
} from '@meetio/shared';
import { apiClient, refreshAccessToken } from './axios-client';
import { askQuestionStream, type QaStreamDeps } from './qa-stream';
import { useSessionStore } from '../store/session.store';

/**
 * GraphRAG Q&A endpoints (US-35→37, US-39) per
 * `packages/shared/src/qa/qa.types.ts` and docs/api-spec.md §6. Types come
 * straight from `@meetio/shared` — nothing here redeclares the wire shape.
 */

export interface QaHistoryQuery {
  before?: string;
  limit?: number;
}

/** `POST /meetings/:id/qa` — a question about one meeting (US-35/36). */
export async function askMeetingQuestion(meetingId: string, body: AskMeetingRequest): Promise<AskResponse> {
  const { data } = await apiClient.post<AskResponse>(`/meetings/${meetingId}/qa`, body);
  return data;
}

/** `GET /meetings/:id/qa?before=&limit=` — oldest first, `next_before` loads older. */
export async function getMeetingQaHistory(meetingId: string, query: QaHistoryQuery = {}): Promise<QaHistoryResponse> {
  const { data } = await apiClient.get<QaHistoryResponse>(`/meetings/${meetingId}/qa`, { params: query });
  return data;
}

export async function deleteMeetingQaHistory(meetingId: string): Promise<void> {
  await apiClient.delete(`/meetings/${meetingId}/qa`);
}

/** `POST /qa` — a question across the caller's meetings, with optional
 *  time-range and entity filters applying to this question only (US-37/39). */
export async function askGlobalQuestion(body: AskGlobalRequest): Promise<AskResponse> {
  const { data } = await apiClient.post<AskResponse>('/qa', body);
  return data;
}

export async function getGlobalQaHistory(query: QaHistoryQuery = {}): Promise<QaHistoryResponse> {
  const { data } = await apiClient.get<QaHistoryResponse>('/qa', { params: query });
  return data;
}

export async function deleteGlobalQaHistory(): Promise<void> {
  await apiClient.delete('/qa');
}

/** The streaming endpoints read with `expo/fetch` (axios cannot read a response as it arrives). Loaded on first use. */
function streamDeps(): QaStreamDeps {
  return {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    fetch: (url, init) => (require('expo/fetch') as typeof import('expo/fetch')).fetch(url, init) as unknown as ReturnType<QaStreamDeps['fetch']>,
    baseUrl: process.env.EXPO_PUBLIC_API_URL ?? '',
    token: () => useSessionStore.getState().accessToken,
    refresh: refreshAccessToken,
  };
}

/** `POST /meetings/:id/qa/stream` — the same question, the answer shown as it is written (SSE). */
export function askMeetingQuestionStream(meetingId: string, body: AskMeetingRequest, onText: (answerSoFar: string) => void): Promise<AskResponse> {
  return askQuestionStream(`/meetings/${meetingId}/qa/stream`, body, onText, streamDeps());
}

/** `POST /qa/stream` — across the caller's meetings, streamed. */
export function askGlobalQuestionStream(body: AskGlobalRequest, onText: (answerSoFar: string) => void): Promise<AskResponse> {
  return askQuestionStream('/qa/stream', body, onText, streamDeps());
}
