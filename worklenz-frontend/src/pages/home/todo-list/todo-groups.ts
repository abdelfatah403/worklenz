import dayjs, { Dayjs } from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';

import type { IPersonalTodo } from '@/types/home/personal-todos.types';

dayjs.extend(isoWeek);

export type TodoGroupKey = 'pinned' | 'overdue' | 'today' | 'tomorrow' | 'week' | 'later' | 'someday';

export const GROUP_ORDER: TodoGroupKey[] = ['pinned', 'overdue', 'today', 'tomorrow', 'week', 'later', 'someday'];

export interface ITodoGroup {
  key: TodoGroupKey;
  todos: IPersonalTodo[];
}

export const fmtDay = (d: Dayjs) => d.format('YYYY-MM-DD');

/** Which group an open to-do sits in. Pinned wins over its day. */
export function groupOf(todo: IPersonalTodo, now: Dayjs = dayjs()): TodoGroupKey {
  if (todo.pinned) return 'pinned';
  if (!todo.due_date) return 'someday';
  const today = fmtDay(now);
  const tomorrow = fmtDay(now.add(1, 'day'));
  const weekEnd = fmtDay(now.endOf('isoWeek'));
  if (todo.due_date < today) return 'overdue';
  if (todo.due_date === today) return 'today';
  if (todo.due_date === tomorrow) return 'tomorrow';
  if (todo.due_date <= weekEnd) return 'week';
  return 'later';
}

const byOrder = (a: IPersonalTodo, b: IPersonalTodo) =>
  a.sort_order - b.sort_order || (b.created_at || '').localeCompare(a.created_at || '');

/** Open to-dos in their groups, each group in its own order; empty groups are left out. */
export function groupTodos(todos: IPersonalTodo[], now: Dayjs = dayjs()): ITodoGroup[] {
  const buckets = new Map<TodoGroupKey, IPersonalTodo[]>();
  for (const todo of todos) {
    if (todo.done) continue;
    const key = groupOf(todo, now);
    buckets.set(key, [...(buckets.get(key) ?? []), todo]);
  }
  return GROUP_ORDER.filter(key => buckets.has(key)).map(key => {
    const list = buckets.get(key)!;
    // Overdue and later read best by day; the rest keep the order you dragged them into.
    if (key === 'overdue' || key === 'later') {
      list.sort((a, b) => (a.due_date || '').localeCompare(b.due_date || '') || byOrder(a, b));
    } else list.sort(byOrder);
    return { key, todos: list };
  });
}

/** Done this ISO week, newest first. */
export function doneThisWeek(todos: IPersonalTodo[], now: Dayjs = dayjs()): IPersonalTodo[] {
  const start = now.startOf('isoWeek');
  return todos
    .filter(t => t.done && t.done_at && !dayjs(t.done_at).isBefore(start))
    .sort((a, b) => (b.done_at || '').localeCompare(a.done_at || ''));
}

/**
 * Days in a row, up to today, on which at least one to-do was finished. A day without one yet today
 * doesn't break the streak until it's over, so it counts back from yesterday.
 */
export function streakDays(todos: IPersonalTodo[], now: Dayjs = dayjs()): number {
  const days = new Set(todos.filter(t => t.done && t.done_at).map(t => fmtDay(dayjs(t.done_at!))));
  let day = now.startOf('day');
  if (!days.has(fmtDay(day))) day = day.subtract(1, 'day');
  let count = 0;
  while (days.has(fmtDay(day))) {
    count++;
    day = day.subtract(1, 'day');
  }
  return count;
}

/** Open to-dos whose day was in last week. */
export function leftFromLastWeek(todos: IPersonalTodo[], now: Dayjs = dayjs()): IPersonalTodo[] {
  const start = fmtDay(now.startOf('isoWeek').subtract(1, 'week'));
  const end = fmtDay(now.startOf('isoWeek').subtract(1, 'day'));
  return todos.filter(t => !t.done && t.due_date && t.due_date >= start && t.due_date <= end);
}

/** For Plan my day: overdue first, then the rest of this week, then someday. */
export function planCandidates(todos: IPersonalTodo[], now: Dayjs = dayjs(), max = 5): IPersonalTodo[] {
  const rank: Partial<Record<TodoGroupKey, number>> = { overdue: 0, tomorrow: 1, week: 2, someday: 3 };
  return todos
    .filter(t => !t.done)
    .map(t => ({ t, g: t.due_date ? groupOf({ ...t, pinned: false }, now) : 'someday' as TodoGroupKey }))
    .filter(({ g }) => rank[g] !== undefined)
    .sort((a, b) => rank[a.g]! - rank[b.g]! || (a.t.due_date || '').localeCompare(b.t.due_date || '') || byOrder(a.t, b.t))
    .slice(0, max)
    .map(({ t }) => t);
}

/** Reminders still to come, soonest first. */
export function comingUp(todos: IPersonalTodo[], now: Dayjs = dayjs(), max = 5): IPersonalTodo[] {
  return todos
    .filter(t => !t.done && t.remind_at && dayjs(t.remind_at).isAfter(now))
    .sort((a, b) => (a.remind_at || '').localeCompare(b.remind_at || ''))
    .slice(0, max);
}

/** A sort_order that lands between two neighbours (either may be missing). */
export function orderBetween(before?: number, after?: number): number {
  if (before === undefined && after === undefined) return 0;
  if (before === undefined) return (after as number) - 1;
  if (after === undefined) return before + 1;
  return (before + after) / 2;
}
