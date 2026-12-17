import React, { forwardRef, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import dayjs from 'dayjs';
import { Bell, CalendarDays, Hash, Repeat, Star } from 'lucide-react';

import {
  useCreatePersonalTodoMutation,
  useCreateTodoListMutation,
} from '@/api/home-page/personal-todos.api.service';
import type { IPersonalTodo, ITodoList, TodoRepeat } from '@/types/home/personal-todos.types';
import { parseTodoText, reminderAt, TodoTokenKind } from './parseTodoText';
import { TODO_LIST_COLORS } from './todo-format';

export interface TodoAddBoxHandle {
  focus: () => void;
  /** Puts text in the box (the examples on the empty page) and focuses it. */
  fill: (text: string) => void;
}

interface TodoAddBoxProps {
  lists: ITodoList[];
  /** Applied when the text names no list (the list chip that is selected). */
  defaultListId?: string | null;
  /** Applied when the text does not say important (the Important chip). */
  defaultImportant?: boolean;
  autoFocus?: boolean;
  onAdded?: (todo: IPersonalTodo) => void;
  /** Escape in the box (quick capture closes on it). */
  onEscape?: () => void;
  compact?: boolean;
}

const MAX = 100;

/**
 * The box that adds a to-do. It reads days, times, #lists, ! and repeats out of the text as you
 * type, highlights them in place and shows what it understood; Enter adds and keeps the box ready.
 */
const TodoAddBox = forwardRef<TodoAddBoxHandle, TodoAddBoxProps>(
  ({ lists, defaultListId, defaultImportant, autoFocus, onAdded, onEscape, compact }, ref) => {
    const { t } = useTranslation('home');
    const [text, setText] = useState('');
    const [error, setError] = useState<string | null>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const mirrorRef = useRef<HTMLDivElement>(null);
    const [createTodo, { isLoading }] = useCreatePersonalTodoMutation();
    const [createList] = useCreateTodoListMutation();

    useImperativeHandle(
      ref,
      () => ({
        focus: () => inputRef.current?.focus(),
        fill: (value: string) => {
          setText(value);
          setError(null);
          window.setTimeout(() => {
            const input = inputRef.current;
            if (!input) return;
            input.focus();
            input.setSelectionRange(value.length, value.length);
          }, 0);
        },
      }),
      []
    );

    const parsed = useMemo(() => parseTodoText(text, lists), [text, lists]);

    const repeatLabel = (r: TodoRepeat) => t(`todoPage.repeat.${r}`);
    const dayLabel = (d: string | null | undefined) => {
      if (d === null) return t('todoPage.groups.someday');
      if (!d) return '';
      const day = dayjs(d);
      if (day.isSame(dayjs(), 'day')) return t('todoPage.today');
      if (day.isSame(dayjs().add(1, 'day'), 'day')) return t('todoPage.tomorrow');
      if (day.diff(dayjs().startOf('day'), 'day') < 7) return day.format('ddd');
      return day.format('MMM D');
    };

    const submit = async () => {
      const name = parsed.name.slice(0, MAX);
      if (!name || isLoading) return;
      setError(null);
      let listId = parsed.listId ?? defaultListId ?? null;
      if (!parsed.listId && parsed.newListName) {
        const color = TODO_LIST_COLORS[lists.length % TODO_LIST_COLORS.length];
        const res = await createList({ name: parsed.newListName, color_code: color })
          .unwrap()
          .catch(() => null);
        if (res?.body?.id) listId = res.body.id;
      }
      const dueDate = parsed.dueDate === undefined ? undefined : parsed.dueDate;
      try {
        const res = await createTodo({
          name,
          due_date: dueDate ?? null,
          remind_at: reminderAt(dueDate, parsed.time),
          repeat: parsed.repeat ?? null,
          important: parsed.important ?? !!defaultImportant,
          list_id: listId,
        }).unwrap();
        if (!res?.done) throw new Error(res?.message || 'failed');
        setText('');
        if (res.body) onAdded?.(res.body);
      } catch {
        setError(t('todoPage.addFailed'));
      }
    };

    // Highlights drawn behind the transparent-background input, in the same font and spacing.
    const mirror = useMemo(() => {
      const parts: React.ReactNode[] = [];
      let at = 0;
      parsed.tokens.forEach((token, i) => {
        if (token.start > at) parts.push(text.slice(at, token.start));
        parts.push(
          <mark key={i} className={`todo-add__mark todo-add__mark--${token.kind}`}>
            {text.slice(token.start, token.end)}
          </mark>
        );
        at = token.end;
      });
      parts.push(text.slice(at));
      return parts;
    }, [parsed.tokens, text]);

    const list = parsed.listId ? lists.find(l => l.id === parsed.listId) : undefined;
    const pills: { kind: TodoTokenKind; icon: React.ReactNode; label: string }[] = [];
    if (parsed.dueDate !== undefined)
      pills.push({
        kind: 'date',
        icon: <CalendarDays size={13} />,
        label: dayLabel(parsed.dueDate),
      });
    if (parsed.time)
      pills.push({
        kind: 'time',
        icon: <Bell size={13} />,
        label: dayjs(`2000-01-01T${parsed.time}`).format('LT'),
      });
    if (list || parsed.newListName) {
      pills.push({
        kind: 'list',
        icon: <Hash size={13} />,
        label: list ? list.name : t('todoPage.newList', { name: parsed.newListName }),
      });
    }
    if (parsed.important)
      pills.push({ kind: 'important', icon: <Star size={13} />, label: t('todoPage.important') });
    if (parsed.repeat)
      pills.push({ kind: 'repeat', icon: <Repeat size={13} />, label: repeatLabel(parsed.repeat) });

    return (
      <div className={`todo-add${compact ? ' todo-add--compact' : ''}`}>
        <div className="todo-add__box home-panel">
          <span className="todo-add__plus" aria-hidden />
          <div className="todo-add__field">
            <div className="todo-add__mirror" ref={mirrorRef} aria-hidden>
              {mirror}
            </div>
            <input
              ref={inputRef}
              className="todo-add__input"
              value={text}
              maxLength={300}
              autoFocus={autoFocus}
              placeholder={t('todoPage.addPlaceholder')}
              aria-label={t('todoPage.addLabel')}
              onChange={e => {
                setText(e.target.value);
                setError(null);
              }}
              onScroll={e => {
                if (mirrorRef.current) mirrorRef.current.scrollLeft = e.currentTarget.scrollLeft;
              }}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void submit();
                } else if (e.key === 'Escape') {
                  if (text) setText('');
                  else onEscape?.();
                }
              }}
            />
          </div>
          <button
            type="button"
            className="todo-add__go"
            disabled={!parsed.name || isLoading}
            onClick={() => void submit()}
          >
            {t('todoPage.add')}
          </button>
        </div>
        <div className={`todo-add__hint${error ? ' is-error' : ''}`} aria-live="polite">
          {error ? (
            error
          ) : pills.length ? (
            <>
              <span>{t('todoPage.understood')}</span>
              {pills.map(p => (
                <span key={p.kind} className={`todo-add__pill todo-add__pill--${p.kind}`}>
                  {p.icon}
                  {p.label}
                </span>
              ))}
              <span>· {t('todoPage.enterToAdd')}</span>
            </>
          ) : null}
        </div>
      </div>
    );
  }
);

TodoAddBox.displayName = 'TodoAddBox';

export default TodoAddBox;
