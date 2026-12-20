import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import ReactMarkdown, { Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Button, Tooltip, Typography, message, theme } from '@/shared/antd-imports';
import {
  CheckCircleFilled,
  CheckOutlined,
  CloseOutlined,
  CopyOutlined,
  DownOutlined,
  PlusOutlined,
  ReloadOutlined,
  RobotOutlined,
  SendOutlined,
  StarOutlined,
  UpOutlined,
} from '@ant-design/icons';

import assistantApiService, {
  AssistantEvent,
  AssistantMode,
  IAssistantMessage,
  IAssistantPending,
} from '@/api/assistant/assistant.api.service';
import { useAuthService } from '@/hooks/useAuth';
import {
  chatLines,
  dailySummaryPrompt,
  loadConversation,
  localToday,
  saveConversation,
  storageKey,
  lastQuestion,
} from './assistant-conversation';
import { BriefCard, ChartBlock, KpiRow, TableBlock } from './AssistantBlocks';
import { looksLikeBrief, readBrief, readChart, readKpis } from './assistant-blocks';
import './assistant-chat.css';

interface AssistantChatProps {
  mode: AssistantMode;
  title: string;
  subtitle: string;
  placeholder: string;
  /** Shown when the chat is empty: a question to send, and what it gives. */
  suggestions: Array<{ text: string; hint: string }>;
  /** Shown above the suggestions when the chat is empty. */
  welcome: string;
  /** Home: write a short summary of the day by itself, once a day. */
  autoSummary?: boolean;
  /** The panel can be folded to its header; the choice is remembered in this browser. */
  collapsible?: boolean;
  /** Its height can be dragged from the bottom edge; remembered in this browser. */
  resizable?: boolean;
  /** Extra controls at the end of the header (Home: the widget's "..." menu, to move or remove it). */
  headerExtra?: React.ReactNode;
}

const MIN_HEIGHT = 220;
const MAX_HEIGHT = 1400;
const clampHeight = (value: number) =>
  Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, value)));

/** The structured blocks of an answer (```brief```, ```kpis```, ```chart```), or ordinary code. */
const CodeBlock = ({ className, children }: { className?: string; children?: React.ReactNode }) => {
  const language = /language-(\w+)/.exec(className ?? '')?.[1];
  const source = String(children ?? '').trim();
  if (language === 'brief' || ((!language || language === 'json') && looksLikeBrief(source))) {
    const brief = readBrief(source);
    if (brief) return <BriefCard brief={brief} />;
  }
  if (language === 'kpis') {
    const kpis = readKpis(source);
    if (kpis) return <KpiRow kpis={kpis} />;
  }
  if (language === 'chart') {
    const chart = readChart(source);
    if (chart) return <ChartBlock spec={chart} />;
  }
  if (!language && !source.includes('\n')) return <code>{children}</code>;
  return (
    <pre className="assistant-chat__pre">
      <code>{children}</code>
    </pre>
  );
};

/** Each Markdown block takes the direction of its own text (Arabic right to left, English left to right). */
const MARKDOWN_COMPONENTS: Components = {
  p: ({ children }) => <p dir="auto">{children}</p>,
  h1: ({ children }) => <h4 dir="auto">{children}</h4>,
  h2: ({ children }) => <h4 dir="auto">{children}</h4>,
  h3: ({ children }) => <h5 dir="auto">{children}</h5>,
  pre: ({ children }) => <>{children}</>,
  code: ({ className, children }) => <CodeBlock className={className}>{children}</CodeBlock>,
  table: ({ children }) => <TableBlock>{children}</TableBlock>,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ),
};

/** "end_date" → "End date". Ids are shown apart: people read names, not ids. */
const fieldLabel = (name: string) => {
  const text = name.replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};
/** An answer mostly in Arabic reads right to left as a whole (lists, tables); single lines still follow their own text. */
const answerDirection = (text: string): 'rtl' | 'ltr' => {
  const arabic = (text.match(/[\u0600-\u06FF]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;
  return arabic > latin * 0.5 ? 'rtl' : 'ltr';
};
/** An answer that holds the day board (```brief```) is shown across the thread, not in a bubble. */
const BOARD = /```(?:brief\b|json\s*\{[\s\S]*"(?:overdue|today|waiting)"\s*:)/;
/** Whether a theme colour is dark (the app's dark mode), from its brightness. */
const isDarkColor = (color: string) => {
  const hex = /^#([0-9a-f]{6})/i.exec(color)?.[1];
  const rgb = hex
    ? [0, 2, 4].map(at => parseInt(hex.slice(at, at + 2), 16))
    : (/rgba?\(([^)]+)\)/.exec(color)?.[1].split(',').slice(0, 3).map(Number) ?? [255, 255, 255]);
  const [r, g, b] = rgb;
  return 0.299 * r + 0.587 * g + 0.114 * b < 110;
};
const isIdField = (name: string) => name === 'id' || name.endsWith('_id') || name.endsWith('_ids');
const fieldValue = (value: unknown) =>
  typeof value === 'string'
    ? value
    : Array.isArray(value)
      ? value.join(', ')
      : JSON.stringify(value);

/**
 * Worklenz Assistant chat. The conversation lives in this browser for the day; each turn goes to
 * the server, which answers with the person's own permissions. A change is shown here for the
 * person to confirm before it is made.
 */
export const AssistantChat = ({
  mode,
  title,
  subtitle,
  placeholder,
  suggestions,
  welcome,
  autoSummary = false,
  collapsible = false,
  resizable = false,
  headerExtra,
}: AssistantChatProps) => {
  const { t } = useTranslation('assistant');
  const { token } = theme.useToken();
  const userId = useAuthService().getCurrentSession()?.id ?? 'me';
  const day = localToday();
  const key = storageKey(mode, userId, day);
  const collapseKey = `worklenz-assistant-collapsed:${mode}`;
  const heightKey = `worklenz-assistant-height:${mode}`;
  const [height, setHeight] = useState<number | null>(() => {
    try {
      const saved = Number(localStorage.getItem(heightKey));
      return resizable && saved ? clampHeight(saved) : null;
    } catch {
      return null;
    }
  });
  const saveHeight = (value: number) => {
    const next = clampHeight(value);
    setHeight(next);
    try {
      localStorage.setItem(heightKey, String(next));
    } catch {
      // Not remembered: fine.
    }
  };
  const stored = useMemo(() => loadConversation(key), [key]);

  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [messages, setMessages] = useState<IAssistantMessage[]>(stored?.messages ?? []);
  const [pending, setPending] = useState<IAssistantPending | null>(stored?.pending ?? null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return collapsible && localStorage.getItem(collapseKey) === '1';
    } catch {
      return false;
    }
  });
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const lastRequest = useRef<{
    messages: IAssistantMessage[];
    pending?: IAssistantPending | null;
    decisions?: Record<string, boolean>;
  } | null>(null);
  const summaryStarted = useRef(false);

  useEffect(() => {
    let current = true;
    assistantApiService
      .getStatus()
      .then(result => current && setEnabled(result.enabled))
      .catch(() => current && setEnabled(false));
    return () => {
      current = false;
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    saveConversation(key, { messages, pending });
  }, [key, messages, pending]);

  // While it works, follow the progress at the bottom. When an answer arrives, show it from its start
  // (the question above it at the top), so a long report opens on its headline and numbers.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const list = listRef.current;
      if (!list) return;
      const questions = list.querySelectorAll<HTMLElement>('.assistant-chat__row--user');
      const lastQuestion = questions[questions.length - 1];
      if (busy || pending || error || !lastQuestion) list.scrollTop = list.scrollHeight;
      else list.scrollTop = Math.max(0, lastQuestion.offsetTop - list.offsetTop - 12);
    });
    return () => cancelAnimationFrame(frame);
  }, [messages, pending, busy, error, collapsed]);

  const toggleCollapsed = () => {
    setCollapsed(previous => {
      try {
        localStorage.setItem(collapseKey, previous ? '0' : '1');
      } catch {
        // Not remembered: fine.
      }
      return !previous;
    });
  };

  const send = useCallback(
    async (
      next: IAssistantMessage[],
      extra: { pending?: IAssistantPending | null; decisions?: Record<string, boolean> } = {},
      fresh = false
    ): Promise<void> => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      lastRequest.current = { messages: next, ...extra };
      setBusy(true);
      setError(null);
      setSteps([t('thinking', { defaultValue: 'Thinking' })]);
      setMessages(next);
      setPending(null);
      let finished = false;
      let retryFresh: string | null = null;
      const onEvent = (event: AssistantEvent) => {
        // Each step is shown once, in order: what the assistant looked at, then writing the answer.
        if (event.type === 'status')
          setSteps(previous =>
            previous[previous.length - 1] === event.text ? previous : [...previous, event.text]
          );
        if (event.type === 'done') {
          finished = true;
          setMessages(event.messages);
          setPending(event.pending);
        }
        if (event.type === 'error') {
          finished = true;
          // The server could not use this conversation (kept in the browser from an earlier turn): start again from
          // the last question alone, once, instead of showing the same error on every visit today.
          const question = lastQuestion(next);
          if (event.code === 'conversation' && !fresh && next.length > 1 && question) {
            retryFresh = question;
            return;
          }
          setError(event.message);
          if (extra.pending) setPending(extra.pending);
        }
      };
      try {
        await assistantApiService.chat(
          {
            mode,
            messages: next,
            pending: extra.pending ?? null,
            decisions: extra.decisions,
            today: day,
          },
          onEvent,
          controller.signal
        );
        if (!finished && !controller.signal.aborted) {
          setError(t('interrupted', { defaultValue: 'The answer was interrupted. Try again.' }));
        }
        if (retryFresh && !controller.signal.aborted) {
          const question = retryFresh;
          retryFresh = null;
          void send([{ role: 'user', content: question }], {}, true);
          return;
        }
      } catch {
        if (!controller.signal.aborted)
          setError(t('failed', { defaultValue: 'The assistant could not answer right now.' }));
      } finally {
        if (abortRef.current === controller) {
          setBusy(false);
          setSteps([]);
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [day, mode, t]
  );

  // Home: the summary of the day, written by itself the first time the page opens today.
  useEffect(() => {
    if (!autoSummary || !enabled || summaryStarted.current || messages.length) return;
    summaryStarted.current = true;
    void send([{ role: 'user', content: dailySummaryPrompt() }]);
  }, [autoSummary, enabled, messages.length, send]);

  const ask = (text: string) => {
    const question = text.trim();
    if (!question || busy || pending) return;
    setDraft('');
    setCollapsed(false);
    void send([...messages, { role: 'user', content: question }]);
  };

  const decide = (approve: boolean) => {
    if (!pending || busy) return;
    const decisions = Object.fromEntries(pending.writes.map(write => [write.id, approve]));
    void send(messages, { pending, decisions });
  };

  const retry = () => {
    const last = lastRequest.current;
    if (!last || busy) return;
    void send(last.messages, { pending: last.pending, decisions: last.decisions });
  };

  const restart = () => {
    abortRef.current?.abort();
    lastRequest.current = null;
    setMessages([]);
    setPending(null);
    setError(null);
    setBusy(false);
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      message.success(t('copied', { defaultValue: 'Copied' }));
    } catch {
      message.error(t('copyFailed', { defaultValue: 'Could not copy' }));
    }
  };

  // Dragging the bottom edge sets the height of the messages area (pointer, or arrow keys on the handle).
  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    const list = listRef.current;
    if (!list) return;
    event.preventDefault();
    event.stopPropagation();
    const startY = event.clientY;
    const startHeight = list.getBoundingClientRect().height;
    const handle = event.currentTarget;
    handle.setPointerCapture?.(event.pointerId);
    const move = (e: PointerEvent) => setHeight(clampHeight(startHeight + e.clientY - startY));
    const end = (e: PointerEvent) => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      saveHeight(startHeight + e.clientY - startY);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  };
  const resizeByKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const current = height ?? (listRef.current?.getBoundingClientRect().height || 420);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      saveHeight(current + (event.key === 'ArrowDown' ? 40 : -40));
    }
  };

  if (!enabled) return null;

  const lines = chatLines(messages);
  const isEmpty = lines.length === 0 && !busy && !pending;
  // The colours follow the app's theme, like the project chat: a dark page gets the dark palette.
  const dark = isDarkColor(token.colorBgContainer);

  return (
    <section
      className={`assistant-chat assistant-chat--${mode}${dark ? ' assistant-chat--dark' : ''}${collapsed ? ' assistant-chat--collapsed' : ''}`}
    >
      <header className="assistant-chat__header">
        <span className="assistant-chat__mark" aria-hidden>
          <RobotOutlined />
        </span>
        <div className="assistant-chat__heading">
          <Typography.Text strong className="assistant-chat__title">
            {title}
          </Typography.Text>
          <Typography.Text type="secondary" className="assistant-chat__subtitle">
            {subtitle}
          </Typography.Text>
        </div>
        <div className="assistant-chat__actions">
          {messages.length > 0 && !collapsed && (
            <Tooltip title={t('newChat', { defaultValue: 'New chat' })}>
              <Button
                type="text"
                size="small"
                icon={<PlusOutlined />}
                onClick={restart}
                aria-label={t('newChat', { defaultValue: 'New chat' })}
              />
            </Tooltip>
          )}
          {collapsible && (
            <Tooltip
              title={
                collapsed
                  ? t('expand', { defaultValue: 'Open' })
                  : t('collapse', { defaultValue: 'Fold' })
              }
            >
              <Button
                type="text"
                size="small"
                icon={collapsed ? <DownOutlined /> : <UpOutlined />}
                onClick={toggleCollapsed}
                aria-expanded={!collapsed}
                aria-label={
                  collapsed
                    ? t('expand', { defaultValue: 'Open' })
                    : t('collapse', { defaultValue: 'Fold' })
                }
              />
            </Tooltip>
          )}
          {headerExtra}
        </div>
      </header>

      {!collapsed && (
        <>
          <div className="assistant-chat__thread">
            <div
              className="assistant-chat__list"
              ref={listRef}
              aria-live="polite"
              style={height ? { height, maxHeight: 'none' } : undefined}
            >
              {isEmpty && (
                <div className="assistant-chat__empty">
                  <Typography.Text className="assistant-chat__welcome">{welcome}</Typography.Text>
                  <div className="assistant-chat__suggestions">
                    {suggestions.map(item => (
                      <button
                        type="button"
                        key={item.text}
                        className="assistant-chat__suggestion"
                        onClick={() => ask(item.text)}
                      >
                        <span className="assistant-chat__suggestion-text">{item.text}</span>
                        <span className="assistant-chat__suggestion-hint">{item.hint}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {lines.map((line, index) =>
                line.kind === 'user' ? (
                  line.summary ? (
                    <div key={index} className="assistant-chat__day">
                      {t('dailySummary', { defaultValue: "Today's summary" })}
                    </div>
                  ) : (
                    <div key={index} className="assistant-chat__row assistant-chat__row--user">
                      <div dir="auto" className="assistant-chat__bubble">
                        {line.text}
                      </div>
                    </div>
                  )
                ) : (
                  <div
                    key={index}
                    className={`assistant-chat__row${BOARD.test(line.text) ? ' assistant-chat__row--board' : ''}`}
                  >
                    <span className="assistant-chat__avatar" aria-hidden>
                      <RobotOutlined />
                    </span>
                    <div className="assistant-chat__answer" dir={answerDirection(line.text)}>
                      <span className="assistant-chat__author">{title}</span>
                      <ReactMarkdown remarkPlugins={[remarkGfm]} components={MARKDOWN_COMPONENTS}>
                        {line.text}
                      </ReactMarkdown>
                      <div className="assistant-chat__answer-tools">
                        <Button
                          type="text"
                          size="small"
                          icon={<CopyOutlined />}
                          onClick={() => void copy(line.text)}
                        >
                          {t('copy', { defaultValue: 'Copy' })}
                        </Button>
                      </div>
                    </div>
                  </div>
                )
              )}

              {pending && !busy && (
                <div
                  className="assistant-chat__confirm"
                  role="group"
                  aria-label={t('confirmTitle', {
                    defaultValue: 'Make these changes in Worklenz?',
                  })}
                >
                  <Typography.Text strong>
                    {t('confirmTitle', { defaultValue: 'Make these changes in Worklenz?' })}
                  </Typography.Text>
                  {pending.writes.map(write => {
                    const fields = Object.entries(write.input).filter(
                      ([name]) => name !== 'idempotency_key'
                    );
                    const shown = fields.filter(([name]) => !isIdField(name));
                    return (
                      <div key={write.id} className="assistant-chat__change">
                        <span className="assistant-chat__change-title">{write.title}</span>
                        {shown.length > 0 && (
                          <dl className="assistant-chat__fields">
                            {shown.map(([name, value]) => (
                              <div key={name}>
                                <dt>{fieldLabel(name)}</dt>
                                <dd dir="auto">{fieldValue(value)}</dd>
                              </div>
                            ))}
                          </dl>
                        )}
                      </div>
                    );
                  })}
                  <div className="assistant-chat__confirm-actions">
                    <Button type="primary" icon={<CheckOutlined />} onClick={() => decide(true)}>
                      {t('confirm', { defaultValue: 'Confirm' })}
                    </Button>
                    <Button icon={<CloseOutlined />} onClick={() => decide(false)}>
                      {t('cancel', { defaultValue: 'Cancel' })}
                    </Button>
                  </div>
                </div>
              )}

              {busy && (
                <div className="assistant-chat__row">
                  <span className="assistant-chat__avatar" aria-hidden>
                    <RobotOutlined />
                  </span>
                  <ol className="assistant-chat__steps" role="status" aria-live="polite">
                    {steps.map((step, index) =>
                      index < steps.length - 1 ? (
                        <li key={index} className="assistant-chat__step assistant-chat__step--done">
                          <CheckCircleFilled aria-hidden />
                          <span>{step}</span>
                        </li>
                      ) : (
                        <li key={index} className="assistant-chat__step">
                          <span className="assistant-chat__dots" aria-hidden>
                            <i />
                            <i />
                            <i />
                          </span>
                          <span>{step}</span>
                        </li>
                      )
                    )}
                  </ol>
                </div>
              )}

              {error && !busy && (
                <div className="assistant-chat__error" role="alert">
                  <Typography.Text type="danger">{error}</Typography.Text>
                  {lastRequest.current && (
                    <Button size="small" icon={<ReloadOutlined />} onClick={retry}>
                      {t('retry', { defaultValue: 'Try again' })}
                    </Button>
                  )}
                </div>
              )}
            </div>
          </div>

          <form
            className="assistant-chat__composer"
            onSubmit={event => {
              event.preventDefault();
              ask(draft);
            }}
          >
            <div className="assistant-chat__field">
              <StarOutlined aria-hidden />
              <textarea
                ref={inputRef}
                dir="auto"
                rows={1}
                value={draft}
                maxLength={4000}
                onChange={event => {
                  setDraft(event.target.value);
                  event.target.style.height = 'auto';
                  event.target.style.height = `${Math.min(event.target.scrollHeight, 140)}px`;
                }}
                onKeyDown={event => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    ask(draft);
                  }
                }}
                placeholder={
                  pending
                    ? t('answerFirst', { defaultValue: 'Confirm or cancel the change first' })
                    : placeholder
                }
                disabled={busy || Boolean(pending)}
                aria-label={placeholder}
              />
            </div>
            <Tooltip
              title={t('sendHint', { defaultValue: 'Enter to send · Shift+Enter for a new line' })}
            >
              <Button
                htmlType="submit"
                type="primary"
                shape="circle"
                icon={<SendOutlined />}
                disabled={busy || Boolean(pending) || !draft.trim()}
                aria-label={t('send', { defaultValue: 'Send' })}
              />
            </Tooltip>
          </form>
          {resizable && (
            <div
              className="assistant-chat__resize"
              role="separator"
              aria-orientation="horizontal"
              aria-label={t('resize', { defaultValue: 'Drag to change the height' })}
              title={t('resize', { defaultValue: 'Drag to change the height' })}
              tabIndex={0}
              data-widget-data
              onPointerDown={startResize}
              onKeyDown={resizeByKey}
              onDoubleClick={() => {
                setHeight(null);
                try {
                  localStorage.removeItem(heightKey);
                } catch {
                  // fine
                }
              }}
            >
              <span aria-hidden />
            </div>
          )}
        </>
      )}
    </section>
  );
};

export default AssistantChat;
