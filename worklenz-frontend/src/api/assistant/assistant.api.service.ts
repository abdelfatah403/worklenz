import apiClient, { clearCsrfToken, ensureCsrfToken } from '@api/api-client';
import config from '@/config/env';
import { API_BASE_URL } from '@/shared/constants';
import { IServerResponse } from '@/types/common.types';

export type AssistantMode = 'home' | 'reports';

export type AssistantBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean };

export interface IAssistantMessage {
  role: 'user' | 'assistant';
  content: string | AssistantBlock[];
}

export interface IAssistantPendingWrite {
  id: string;
  name: string;
  title: string;
  input: Record<string, unknown>;
}

export interface IAssistantPending {
  results: AssistantBlock[];
  writes: IAssistantPendingWrite[];
}

export interface IAssistantStatus {
  enabled: boolean;
  reason: string | null;
  model: string | null;
}

export type AssistantEvent =
  | { type: 'status'; text: string }
  | { type: 'done'; messages: IAssistantMessage[]; reply: string; pending: IAssistantPending | null }
  | { type: 'error'; message: string; code?: string };

export interface IAssistantChatRequest {
  mode: AssistantMode;
  messages: IAssistantMessage[];
  pending?: IAssistantPending | null;
  decisions?: Record<string, boolean>;
  today: string;
}

const ROOT = `${API_BASE_URL}/assistant`;

/** Reads a server-sent event stream and hands each event to `onEvent`. */
async function readEvents(response: Response, onEvent: (event: AssistantEvent) => void): Promise<void> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('No response from the assistant.');
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index = buffer.indexOf('\n\n');
    while (index >= 0) {
      const chunk = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      const data = chunk
        .split('\n')
        .filter(line => line.startsWith('data:'))
        .map(line => line.slice(5).trim())
        .join('\n');
      if (data) {
        try {
          onEvent(JSON.parse(data) as AssistantEvent);
        } catch {
          // A broken event is skipped; the final "done" or "error" event decides the outcome.
        }
      }
      index = buffer.indexOf('\n\n');
    }
  }
}

const assistantApiService = {
  getStatus: async (): Promise<IAssistantStatus> => {
    const response = await apiClient.get<IServerResponse<IAssistantStatus>>(`${ROOT}/status`);
    return response.data.body ?? { enabled: false, reason: 'unknown', model: null };
  },

  /**
   * Sends one turn and streams the answer. Uses fetch (not axios) to read the stream; it sends the
   * session cookie and the CSRF token like the API client does, and retries once with a fresh token.
   */
  chat: async (
    request: IAssistantChatRequest,
    onEvent: (event: AssistantEvent) => void,
    signal?: AbortSignal
  ): Promise<void> => {
    const send = async () =>
      fetch(`${config.apiUrl}${ROOT}/chat`, {
        method: 'POST',
        credentials: 'include',
        signal,
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          'X-CSRF-Token': (await ensureCsrfToken()) ?? '',
        },
        body: JSON.stringify(request),
      });
    let response = await send();
    if (response.status === 403 && !response.headers.get('content-type')?.includes('event-stream')) {
      const payload = await response.clone().json().catch(() => null);
      if (!payload?.body?.code) {
        // Most likely an expired CSRF token.
        clearCsrfToken();
        response = await send();
      }
    }
    if (!response.ok || !response.headers.get('content-type')?.includes('event-stream')) {
      const payload = await response.json().catch(() => null);
      onEvent({
        type: 'error',
        message: payload?.message || 'The assistant could not answer right now.',
        // "conversation": the server could not use the conversation it was sent (AssistantChat then starts again)
        ...(payload?.body?.code ? { code: String(payload.body.code) } : {}),
      });
      return;
    }
    await readEvents(response, onEvent);
  },
};

export default assistantApiService;
