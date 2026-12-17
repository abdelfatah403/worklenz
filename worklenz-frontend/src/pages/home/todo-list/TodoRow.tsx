import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import dayjs, { Dayjs } from 'dayjs';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowRight,
  Bell,
  CalendarDays,
  Check,
  CheckSquare,
  GripVertical,
  Link2,
  MoreHorizontal,
  NotebookPen,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Repeat,
  Star,
  Trash2,
  X,
} from 'lucide-react';

import { DatePicker, Dropdown, Input, Select, TimePicker } from '@/shared/antd-imports';
import type { MenuProps } from 'antd';
import type {
  IPersonalTodo,
  ITodoList,
  ITodoPatch,
  ITodoStep,
  TodoRepeat,
} from '@/types/home/personal-todos.types';
import { todoDayLabel, todoTimeLabel } from './todo-format';

export interface TodoRowActions {
  onToggleDone: (todo: IPersonalTodo) => void;
  onPatch: (todo: IPersonalTodo, patch: ITodoPatch) => void;
  onDelete: (todo: IPersonalTodo) => void;
  onMakeTask: (todo: IPersonalTodo) => void;
  onOpenTask: (todo: IPersonalTodo) => void;
}

interface TodoRowProps extends TodoRowActions {
  todo: IPersonalTodo;
  lists: ITodoList[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Show the day on the row (not needed under Today or Tomorrow). */
  showDate: boolean;
  /** Just ticked: plays the tick before it moves to Done. */
  ticking?: boolean;
  draggable?: boolean;
}

const REPEATS: TodoRepeat[] = ['daily', 'weekdays', 'weekly', 'monthly', 'yearly'];

/** Quick day choices shared by the row's day button and the detail's day chip. */
export function useDayChoices() {
  const { t } = useTranslation('home');
  const today = dayjs().startOf('day');
  return [
    { key: 'today', label: t('todoPage.today'), date: today.format('YYYY-MM-DD') },
    {
      key: 'tomorrow',
      label: t('todoPage.tomorrow'),
      date: today.add(1, 'day').format('YYYY-MM-DD'),
    },
    {
      key: 'next-week',
      label: t('todoPage.nextWeek'),
      date: today.add((8 - today.day()) % 7 || 7, 'day').format('YYYY-MM-DD'),
    },
    { key: 'someday', label: t('todoPage.groups.someday'), date: null as string | null },
  ];
}

const newStepId = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const TodoRow: React.FC<TodoRowProps> = ({
  todo,
  lists,
  open,
  onOpenChange,
  showDate,
  ticking,
  draggable = true,
  onToggleDone,
  onPatch,
  onDelete,
  onMakeTask,
  onOpenTask,
}) => {
  const { t } = useTranslation('home');
  const dayChoices = useDayChoices();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: todo.id,
    disabled: !draggable || open,
  });

  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(todo.name);
  const [stepText, setStepText] = useState('');
  const [pickDate, setPickDate] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (renaming) nameRef.current?.select();
  }, [renaming]);

  const list = todo.list_id ? lists.find(l => l.id === todo.list_id) : undefined;
  const steps = Array.isArray(todo.steps) ? todo.steps : [];
  const stepsDone = steps.filter(s => s.done).length;
  const overdue = !!todo.due_date && todo.due_date < dayjs().format('YYYY-MM-DD');
  const remindTime = todo.remind_at ? todoTimeLabel(todo.remind_at) : '';
  const remindDay = todo.remind_at ? dayjs(todo.remind_at).format('YYYY-MM-DD') : null;

  const startRename = () => {
    setName(todo.name);
    setRenaming(true);
  };

  const saveName = () => {
    setRenaming(false);
    const next = name.replace(/\s+/g, ' ').trim().slice(0, 100);
    if (!next) setName(todo.name);
    else if (next !== todo.name) onPatch(todo, { name: next });
  };

  const setSteps = (next: ITodoStep[]) => onPatch(todo, { steps: next });

  const setDay = (date: string | null) => {
    const patch: ITodoPatch = { due_date: date };
    // The reminder moves with its day, keeping its time.
    if (todo.remind_at && date) {
      const at = dayjs(todo.remind_at);
      patch.remind_at = dayjs(date).hour(at.hour()).minute(at.minute()).second(0).toISOString();
    }
    if (!date) patch.repeat = null;
    onPatch(todo, patch);
  };

  const setReminder = (time: Dayjs | null) => {
    if (!time) return onPatch(todo, { remind_at: null });
    const day = todo.due_date ? dayjs(todo.due_date) : dayjs();
    onPatch(todo, {
      remind_at: day.hour(time.hour()).minute(time.minute()).second(0).millisecond(0).toISOString(),
      ...(todo.due_date ? {} : { due_date: day.format('YYYY-MM-DD') }),
    });
  };

  const dayMenu: MenuProps = {
    items: [
      ...dayChoices.map(c => ({ key: c.key, label: c.label })),
      { type: 'divider' as const },
      { key: 'pick', label: t('todoPage.pickDate') },
    ],
    onClick: ({ key, domEvent }) => {
      domEvent.stopPropagation();
      if (key === 'pick') {
        onOpenChange(true);
        setPickDate(true);
        return;
      }
      const choice = dayChoices.find(c => c.key === key);
      if (choice) setDay(choice.date);
    },
  };

  const moreMenu: MenuProps = {
    items: [
      { key: 'rename', icon: <Pencil size={14} />, label: t('todoPage.rename'), extra: 'F2' },
      {
        key: 'important',
        icon: <Star size={14} />,
        label: todo.important ? t('todoPage.notImportant') : t('todoPage.markImportant'),
      },
      {
        key: 'list',
        icon: (
          <span
            className="todo-row__menu-dot"
            style={{ background: list?.color_code || 'var(--home-track)' }}
          />
        ),
        label: t('todoPage.moveToList'),
        children: [
          ...lists.map(l => ({
            key: `list:${l.id}`,
            label: (
              <span className="todo-row__menu-list">
                <i style={{ background: l.color_code }} />
                {l.name}
                {l.id === todo.list_id ? <Check size={13} /> : null}
              </span>
            ),
          })),
          ...(lists.length ? [{ type: 'divider' as const }] : []),
          { key: 'list:none', label: t('todoPage.noList'), disabled: !todo.list_id },
        ],
      },
      todo.task
        ? { key: 'open-task', icon: <Link2 size={14} />, label: t('todoPage.openTask') }
        : { key: 'make-task', icon: <ArrowRight size={14} />, label: t('todoPage.makeTask') },
      { type: 'divider' },
      {
        key: 'delete',
        icon: <Trash2 size={14} />,
        label: t('todoPage.delete'),
        danger: true,
        extra: 'Del',
      },
    ],
    onClick: ({ key, domEvent }) => {
      domEvent.stopPropagation();
      if (key === 'rename') startRename();
      else if (key === 'important') onPatch(todo, { important: !todo.important });
      else if (key === 'make-task') onMakeTask(todo);
      else if (key === 'open-task') onOpenTask(todo);
      else if (key === 'delete') onDelete(todo);
      else if (key === 'list:none') onPatch(todo, { list_id: null });
      else if (key.startsWith('list:')) onPatch(todo, { list_id: key.slice(5) });
    },
  };

  const onRowKey = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'F2') {
      e.preventDefault();
      startRename();
    } else if (e.key === 'Delete') {
      e.preventDefault();
      onDelete(todo);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onOpenChange(!open);
    }
  };

  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition,
  };

  const classes = [
    'todo-row',
    open ? 'is-open' : '',
    isDragging ? 'is-dragging' : '',
    ticking || todo.done ? 'is-done' : '',
    ticking ? 'is-ticking' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div ref={setNodeRef} style={style} className={classes} data-todo-id={todo.id}>
      <div
        className="todo-row__line"
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={() => !renaming && onOpenChange(!open)}
        onKeyDown={onRowKey}
      >
        {draggable && !todo.done ? (
          <button
            type="button"
            ref={setActivatorNodeRef}
            className="todo-row__grip"
            aria-label={t('todoPage.dragToMove')}
            onClick={e => e.stopPropagation()}
            {...attributes}
            {...listeners}
          >
            <GripVertical size={14} />
          </button>
        ) : (
          <span className="todo-row__grip-space" />
        )}
        <button
          type="button"
          className={`todo-row__check${todo.important ? ' is-important' : ''}`}
          aria-label={todo.done ? t('todoPage.markNotDone') : t('todoPage.markDone')}
          aria-pressed={todo.done || !!ticking}
          onClick={e => {
            e.stopPropagation();
            onToggleDone(todo);
          }}
        >
          <Check size={12} strokeWidth={3} />
        </button>

        <div className="todo-row__main">
          {renaming ? (
            <input
              ref={nameRef}
              className="todo-row__rename"
              value={name}
              maxLength={100}
              aria-label={t('todoPage.rename')}
              onClick={e => e.stopPropagation()}
              onChange={e => setName(e.target.value)}
              onBlur={saveName}
              onKeyDown={e => {
                e.stopPropagation();
                if (e.key === 'Enter') saveName();
                if (e.key === 'Escape') {
                  setName(todo.name);
                  setRenaming(false);
                }
              }}
            />
          ) : (
            <span
              className="todo-row__name"
              onDoubleClick={e => {
                e.stopPropagation();
                if (!todo.done) startRename();
              }}
            >
              {todo.name}
            </span>
          )}
          {todo.important && !renaming ? (
            <Star size={13} className="todo-row__star" fill="currentColor" />
          ) : null}
          {list && !renaming ? (
            <span
              className="todo-row__tag"
              style={{ '--tag': list.color_code } as React.CSSProperties}
            >
              {list.name}
            </span>
          ) : null}
          {todo.task && !renaming ? (
            <button
              type="button"
              className="todo-row__task"
              onClick={e => {
                e.stopPropagation();
                onOpenTask(todo);
              }}
              title={t('todoPage.openTask')}
            >
              <i style={{ background: todo.task.project_color || 'var(--home-accent)' }} />
              {todo.task.project_name}
              {todo.task.key ? ` · ${todo.task.key}` : ''}
            </button>
          ) : null}
          {steps.length && !open ? (
            <span className="todo-row__steps">
              <CheckSquare size={12} /> {stepsDone}/{steps.length}
            </span>
          ) : null}
          {todo.notes && !open ? (
            <NotebookPen size={13} className="todo-row__note" aria-label={t('todoPage.hasNotes')} />
          ) : null}
        </div>

        <div className="todo-row__meta">
          {todo.repeat ? (
            <span className="todo-row__meta-item">
              <Repeat size={12} /> {t(`todoPage.repeat.${todo.repeat}`)}
            </span>
          ) : null}
          {remindTime ? (
            <span className="todo-row__meta-item">
              <Bell size={12} />{' '}
              {remindDay && remindDay !== todo.due_date ? `${todoDayLabel(remindDay, t)} ` : ''}
              {remindTime}
            </span>
          ) : null}
          {todo.done && todo.done_at ? (
            <span className="todo-row__meta-item">
              {t('todoPage.doneOn', {
                day: todoDayLabel(dayjs(todo.done_at).format('YYYY-MM-DD'), t),
              })}
            </span>
          ) : showDate && todo.due_date ? (
            <span className={`todo-row__meta-item${overdue ? ' is-late' : ''}`}>
              {todoDayLabel(todo.due_date, t)}
            </span>
          ) : null}
        </div>

        {!todo.done ? (
          <div className="todo-row__tools" onClick={e => e.stopPropagation()}>
            <button
              type="button"
              className={`todo-row__tool${todo.pinned ? ' is-on' : ''}`}
              aria-label={todo.pinned ? t('todoPage.unpin') : t('todoPage.pin')}
              title={todo.pinned ? t('todoPage.unpin') : t('todoPage.pin')}
              onClick={() => onPatch(todo, { pinned: !todo.pinned })}
            >
              {todo.pinned ? <PinOff size={14} /> : <Pin size={14} />}
            </button>
            <Dropdown menu={dayMenu} trigger={['click']} placement="bottomRight">
              <button
                type="button"
                className="todo-row__tool"
                aria-label={t('todoPage.changeDay')}
                title={t('todoPage.changeDay')}
              >
                <CalendarDays size={14} />
              </button>
            </Dropdown>
            <Dropdown menu={moreMenu} trigger={['click']} placement="bottomRight">
              <button
                type="button"
                className="todo-row__tool"
                aria-label={t('todoPage.more')}
                title={t('todoPage.more')}
              >
                <MoreHorizontal size={15} />
              </button>
            </Dropdown>
          </div>
        ) : (
          <div className="todo-row__tools" onClick={e => e.stopPropagation()}>
            <button
              type="button"
              className="todo-row__tool"
              aria-label={t('todoPage.delete')}
              title={t('todoPage.delete')}
              onClick={() => onDelete(todo)}
            >
              <Trash2 size={14} />
            </button>
          </div>
        )}
      </div>

      {open ? (
        <div className="todo-detail" onKeyDown={e => e.stopPropagation()}>
          <Input.TextArea
            key={todo.notes ?? ''}
            className="todo-detail__notes"
            defaultValue={todo.notes ?? ''}
            maxLength={5000}
            autoSize={{ minRows: 1, maxRows: 8 }}
            placeholder={t('todoPage.notesPlaceholder')}
            aria-label={t('todoPage.notes')}
            onBlur={e => {
              const next = e.target.value.trim();
              if ((todo.notes ?? '') !== next) onPatch(todo, { notes: next || null });
            }}
          />

          <div className="todo-detail__steps">
            {steps.map(step => (
              <div key={step.id} className={`todo-step${step.done ? ' is-done' : ''}`}>
                <button
                  type="button"
                  className="todo-step__box"
                  aria-label={step.done ? t('todoPage.markNotDone') : t('todoPage.markDone')}
                  aria-pressed={step.done}
                  onClick={() =>
                    setSteps(steps.map(s => (s.id === step.id ? { ...s, done: !s.done } : s)))
                  }
                >
                  <Check size={10} strokeWidth={3} />
                </button>
                <span className="todo-step__name">{step.name}</span>
                <button
                  type="button"
                  className="todo-step__remove"
                  aria-label={t('todoPage.removeStep')}
                  onClick={() => setSteps(steps.filter(s => s.id !== step.id))}
                >
                  <X size={12} />
                </button>
              </div>
            ))}
            {steps.length < 50 ? (
              <div className="todo-step todo-step--add">
                <Plus size={13} />
                <input
                  value={stepText}
                  maxLength={200}
                  placeholder={t('todoPage.addStep')}
                  aria-label={t('todoPage.addStep')}
                  onChange={e => setStepText(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && stepText.trim()) {
                      setSteps([...steps, { id: newStepId(), name: stepText.trim(), done: false }]);
                      setStepText('');
                    }
                  }}
                />
              </div>
            ) : null}
          </div>

          <div className="todo-detail__bar">
            <DatePicker
              className="todo-detail__chip"
              size="small"
              variant="borderless"
              open={pickDate || undefined}
              onOpenChange={v => setPickDate(v)}
              value={todo.due_date ? dayjs(todo.due_date) : null}
              format={d => todoDayLabel(d.format('YYYY-MM-DD'), t)}
              placeholder={t('todoPage.groups.someday')}
              suffixIcon={<CalendarDays size={13} />}
              allowClear
              onChange={d => setDay(d ? d.format('YYYY-MM-DD') : null)}
              aria-label={t('todoPage.changeDay')}
            />
            <TimePicker
              className="todo-detail__chip"
              size="small"
              variant="borderless"
              format="HH:mm"
              minuteStep={5}
              needConfirm={false}
              value={todo.remind_at ? dayjs(todo.remind_at) : null}
              placeholder={t('todoPage.remindMe')}
              suffixIcon={<Bell size={13} />}
              allowClear
              onChange={setReminder}
              aria-label={t('todoPage.remindMe')}
            />
            <Select
              className="todo-detail__chip todo-detail__select"
              size="small"
              variant="borderless"
              value={todo.repeat ?? 'none'}
              popupMatchSelectWidth={false}
              suffixIcon={<Repeat size={13} />}
              aria-label={t('todoPage.repeatLabel')}
              options={[
                { value: 'none', label: t('todoPage.noRepeat') },
                ...REPEATS.map(r => ({ value: r, label: t(`todoPage.repeat.${r}`) })),
              ]}
              onChange={(v: string) => {
                const repeat = v === 'none' ? null : (v as TodoRepeat);
                onPatch(todo, {
                  repeat,
                  ...(repeat && !todo.due_date ? { due_date: dayjs().format('YYYY-MM-DD') } : {}),
                });
              }}
            />
            <Select
              className="todo-detail__chip todo-detail__select"
              size="small"
              variant="borderless"
              value={todo.list_id ?? 'none'}
              popupMatchSelectWidth={false}
              aria-label={t('todoPage.list')}
              options={[
                { value: 'none', label: t('todoPage.noList') },
                ...lists.map(l => ({
                  value: l.id,
                  label: (
                    <span className="todo-row__menu-list">
                      <i style={{ background: l.color_code }} />
                      {l.name}
                    </span>
                  ),
                })),
              ]}
              onChange={(v: string) => onPatch(todo, { list_id: v === 'none' ? null : v })}
            />
            <button
              type="button"
              className={`todo-detail__btn${todo.important ? ' is-on' : ''}`}
              aria-pressed={todo.important}
              onClick={() => onPatch(todo, { important: !todo.important })}
            >
              <Star size={13} fill={todo.important ? 'currentColor' : 'none'} />{' '}
              {t('todoPage.important')}
            </button>
            {todo.task ? (
              <button type="button" className="todo-detail__btn" onClick={() => onOpenTask(todo)}>
                <Link2 size={13} /> {todo.task.project_name}
                {todo.task.key ? ` · ${todo.task.key}` : ''}
              </button>
            ) : (
              <button type="button" className="todo-detail__btn" onClick={() => onMakeTask(todo)}>
                <ArrowRight size={13} /> {t('todoPage.makeTask')}
              </button>
            )}
            <span className="todo-detail__end">
              <button
                type="button"
                className={`todo-detail__btn${todo.pinned ? ' is-on' : ''}`}
                aria-pressed={todo.pinned}
                onClick={() => onPatch(todo, { pinned: !todo.pinned })}
              >
                {todo.pinned ? <PinOff size={13} /> : <Pin size={13} />}{' '}
                {todo.pinned ? t('todoPage.unpin') : t('todoPage.pin')}
              </button>
              <button type="button" className="todo-detail__btn" onClick={() => startRename()}>
                <Pencil size={13} /> {t('todoPage.rename')}
              </button>
              <button
                type="button"
                className="todo-detail__btn todo-detail__btn--danger"
                aria-label={t('todoPage.delete')}
                title={t('todoPage.delete')}
                onClick={() => onDelete(todo)}
              >
                <Trash2 size={13} />
              </button>
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
};

export default React.memo(TodoRow);
