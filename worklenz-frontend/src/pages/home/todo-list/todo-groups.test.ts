import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';

import type { IPersonalTodo } from '@/types/home/personal-todos.types';
import {
  comingUp,
  doneThisWeek,
  groupOf,
  groupTodos,
  leftFromLastWeek,
  orderBetween,
  planCandidates,
  streakDays,
} from './todo-groups';

// Thursday 17 Dec 2026, 10:00 (ISO week Mon 14 – Sun 20)
const NOW = dayjs('2026-12-17T10:00:00');

let n = 0;
const todo = (p: Partial<IPersonalTodo>): IPersonalTodo => ({
  id: `t${++n}`,
  name: `Todo ${n}`,
  done: false,
  done_at: null,
  created_at: '2026-12-01T00:00:00Z',
  due_date: null,
  remind_at: null,
  repeat: null,
  important: false,
  pinned: false,
  list_id: null,
  notes: null,
  steps: [],
  sort_order: n,
  task_id: null,
  task: null,
  ...p,
});

describe('todo groups', () => {
  it.each([
    ['2026-12-16', 'overdue'],
    ['2026-12-17', 'today'],
    ['2026-12-18', 'tomorrow'],
    ['2026-12-20', 'week'],
    ['2026-12-21', 'later'],
    [null, 'someday'],
  ])('puts %s in %s', (due, group) => {
    expect(groupOf(todo({ due_date: due }), NOW)).toBe(group);
  });

  it('puts pinned first whatever its day', () => {
    const groups = groupTodos([todo({ due_date: '2026-12-17' }), todo({ due_date: '2026-12-01', pinned: true })], NOW);
    expect(groups.map(g => g.key)).toEqual(['pinned', 'today']);
  });

  it('leaves done to-dos out of the groups and counts them this week', () => {
    const list = [
      todo({ done: true, done_at: '2026-12-15T09:00:00' }),
      todo({ done: true, done_at: '2026-12-10T09:00:00' }),
      todo({}),
    ];
    expect(groupTodos(list, NOW).flatMap(g => g.todos)).toHaveLength(1);
    expect(doneThisWeek(list, NOW)).toHaveLength(1);
  });

  it('counts a streak back from yesterday when nothing is done today yet', () => {
    const list = ['2026-12-16', '2026-12-15', '2026-12-14', '2026-12-12'].map(d =>
      todo({ done: true, done_at: `${d}T12:00:00` })
    );
    expect(streakDays(list, NOW)).toBe(3);
    expect(streakDays([...list, todo({ done: true, done_at: '2026-12-17T09:00:00' })], NOW)).toBe(4);
    expect(streakDays([], NOW)).toBe(0);
  });

  it('finds what was left from last week', () => {
    const list = [todo({ due_date: '2026-12-08' }), todo({ due_date: '2026-12-13' }), todo({ due_date: '2026-12-14' })];
    expect(leftFromLastWeek(list, NOW).map(t => t.due_date)).toEqual(['2026-12-08', '2026-12-13']);
  });

  it('plans the day from overdue first', () => {
    const list = [todo({ due_date: null }), todo({ due_date: '2026-12-19' }), todo({ due_date: '2026-12-10' }), todo({ due_date: '2026-12-17' })];
    expect(planCandidates(list, NOW).map(t => t.due_date)).toEqual(['2026-12-10', '2026-12-19', null]);
  });

  it('lists reminders still to come', () => {
    const list = [
      todo({ remind_at: '2026-12-17T09:00:00' }),
      todo({ remind_at: '2026-12-19T10:00:00' }),
      todo({ remind_at: '2026-12-17T14:00:00' }),
    ];
    expect(comingUp(list, NOW).map(t => t.remind_at)).toEqual(['2026-12-17T14:00:00', '2026-12-19T10:00:00']);
  });

  it('finds an order between neighbours', () => {
    expect(orderBetween(1, 2)).toBe(1.5);
    expect(orderBetween(undefined, 5)).toBe(4);
    expect(orderBetween(5, undefined)).toBe(6);
  });
});
