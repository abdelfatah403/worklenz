import { AssistantBlock, IAssistantMessage, IAssistantPending } from '@/api/assistant/assistant.api.service';

/** The hidden question behind the daily summary on Home. Shown as a label, never as text. */
export const DAILY_SUMMARY_MARKER = '[[daily-summary]]';

export const dailySummaryPrompt = (): string =>
  `${DAILY_SUMMARY_MARKER} Summarise my day. Look at my tasks, notifications and to-dos, then answer with one ` +
  'fenced block in the "brief" format: {"overdue": [...], "today": [...], "waiting": [...], "note": "..."}, where each ' +
  'item is {"title", "project", "due", "detail", "url"} (leave out what you do not know). "overdue": my late tasks, ' +
  'most late first. "today": due today. "waiting": notifications or to-dos that need me. "note": one short sentence ' +
  'in Egyptian Arabic with the single most important thing to do first. Nothing else outside the block. Open the ' +
  'block with ```brief exactly, and keep it valid JSON (double quotes, no comma before a closing bracket).';

/** One line of the chat as the person sees it. */
export type ChatLine =
  | { kind: 'user'; text: string; summary: boolean }
  | { kind: 'assistant'; text: string };

/** What the person sees from the conversation: their questions and the assistant's text, no tool data. */
export function chatLines(messages: IAssistantMessage[]): ChatLine[] {
  const lines: ChatLine[] = [];
  for (const message of messages) {
    if (message.role === 'user') {
      if (typeof message.content !== 'string') continue; // tool results
      lines.push({
        kind: 'user',
        text: message.content,
        summary: message.content.startsWith(DAILY_SUMMARY_MARKER),
      });
      continue;
    }
    const blocks: AssistantBlock[] =
      typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content;
    const text = blocks
      .filter((block): block is Extract<AssistantBlock, { type: 'text' }> => block.type === 'text')
      .map(block => block.text)
      .join('\n\n')
      .trim();
    if (text && text !== '…') lines.push({ kind: 'assistant', text });
  }
  return lines;
}

/** The last question the person typed (or the daily summary request), to start a broken conversation again. */
export function lastQuestion(messages: IAssistantMessage[]): string | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role === 'user' && typeof message.content === 'string' && message.content.trim()) return message.content;
  }
  return null;
}

export interface IStoredConversation {
  messages: IAssistantMessage[];
  pending: IAssistantPending | null;
}

/** Today's date in the person's time zone (YYYY-MM-DD). */
export const localToday = (date = new Date()): string => {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
};

/** A conversation is kept in this browser for the day, per person and page. */
export const storageKey = (mode: string, userId: string, day: string) => `worklenz-assistant:${mode}:${userId}:${day}`;

export function loadConversation(key: string): IStoredConversation | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as IStoredConversation;
    return Array.isArray(parsed.messages) ? { messages: parsed.messages, pending: parsed.pending ?? null } : null;
  } catch {
    return null;
  }
}

export function saveConversation(key: string, value: IStoredConversation | null): void {
  try {
    if (!value || !value.messages.length) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    // Older days are dropped.
    const prefix = key.slice(0, key.lastIndexOf(':') + 1);
    for (let index = localStorage.length - 1; index >= 0; index -= 1) {
      const other = localStorage.key(index);
      if (other && other !== key && other.startsWith(prefix)) localStorage.removeItem(other);
    }
  } catch {
    // Storage may be full or blocked: the chat still works for this page view.
  }
}
