import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import type { IMyTask } from '@/types/home/my-tasks.types';
import { groupHomeTasks } from './groupHomeTasks';

const NOW = dayjs('2026-12-16T23:30:00');
const task = (id: string, end_date?: string, is_pinned = false) => ({ id, end_date, is_pinned }) as IMyTask;
const summary = (tasks: IMyTask[], hasPinnedGroup = true) =>
  groupHomeTasks(tasks, hasPinnedGroup, NOW).map(group => [group.id, group.tasks.map(item => item.id)]);

describe('groupHomeTasks', () => {
  it('puts each deadline under its day, keeping the order of the list', () => {
    expect(
      summary([
        task('late', '2026-12-15'),
        task('a', '2026-12-16'),
        task('b', '2026-12-16'),
        task('c', '2026-12-17'),
        task('d', '2026-12-18'),
        task('e', '2027-01-02'),
        task('f'),
      ])
    ).toEqual([
      ['overdue', ['late']],
      ['today', ['a', 'b']],
      ['tomorrow', ['c']],
      ['later', ['d', 'e']],
      ['none', ['f']],
    ]);
  });

  it('gives pinned tasks a heading of their own, except where they all are', () => {
    const tasks = [task('p', '2026-12-20', true), task('a', '2026-12-16')];
    expect(summary(tasks)).toEqual([
      ['pinned', ['p']],
      ['today', ['a']],
    ]);
    expect(summary([tasks[0]], false)).toEqual([['later', ['p']]]);
  });
});
