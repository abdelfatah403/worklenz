import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import type { IMyTask } from '@/types/home/my-tasks.types';
import { getDeadlineGroup, getGroupStart, getListSort, groupMyTasks, sortMyTasks } from './myTaskGroups';
import { buildStrip, getStripFilter } from './stripColumns';

// A Wednesday; the week runs from Sunday the 13th to Saturday the 19th.
const now = dayjs('2026-12-16T15:00:00');
const task = (id: string, fields: Partial<IMyTask>) => ({ id, ...fields }) as IMyTask;

describe('getDeadlineGroup', () => {
  it.each([
    ['2026-12-15', 'overdue'],
    ['2026-12-16', 'today'],
    ['2026-12-17', 'tomorrow'],
    ['2026-12-18', 'thisWeek'],
    ['2026-12-19', 'thisWeek'],
    ['2026-12-20', 'nextWeek'],
    ['2026-12-26', 'nextWeek'],
    ['2026-12-27', 'later'],
    [null, 'none'],
  ])('puts %s under %s', (date, group) => {
    expect(getDeadlineGroup(date, now)).toBe(group);
  });

  it('gives a task added to a group a deadline in that group', () => {
    for (const id of ['today', 'tomorrow', 'thisWeek', 'nextWeek'] as const) {
      expect(getDeadlineGroup(getGroupStart(id, now)?.format('YYYY-MM-DD'), now)).toBe(id);
    }
    expect(getGroupStart('overdue', now)).toBeNull();
    expect(getGroupStart('none', now)).toBeNull();
  });
});

describe('groupMyTasks', () => {
  it('keeps deadlines in order even when a task has just been moved', () => {
    const tasks = [
      task('moved', { end_date: '2026-12-22' }),
      task('today', { end_date: '2026-12-16' }),
      task('none', {}),
      task('late', { end_date: '2026-12-01' }),
    ];
    expect(groupMyTasks(tasks, 'deadline', now).map(group => group.id)).toEqual(['overdue', 'today', 'nextWeek', 'none']);
  });

  it('keeps the order of the server for the other groupings', () => {
    const tasks = [
      task('1', { project_id: 'b', status_category: { is_doing: true } as IMyTask['status_category'] }),
      task('2', { project_id: 'a' }),
      task('3', { project_id: 'b' }),
    ];
    expect(groupMyTasks(tasks, 'project', now).map(({ id, tasks: rows }) => [id, rows.length])).toEqual([
      ['b', 2],
      ['a', 1],
    ]);
    expect(groupMyTasks(tasks, 'status', now).map(group => group.id)).toEqual(['doing', 'todo']);
  });
});

describe('sorting', () => {
  it('asks the server for the groups first and the chosen sort inside them', () => {
    const byName = { field: 'name', order: 'desc' } as const;
    expect(getListSort('none', byName)).toEqual({ sortField: 'name', sortOrder: 'desc' });
    expect(getListSort('project', byName)).toEqual({
      sortField: 'project_name',
      sortOrder: 'asc',
      thenSortField: 'name',
      thenSortOrder: 'desc',
    });
  });

  it('keeps tasks without a value last, whichever way it goes', () => {
    const tasks = [task('b', { end_date: '2026-12-20' }), task('none', {}), task('a', { end_date: '2026-12-18' })];
    const ids = (order: 'asc' | 'desc') => sortMyTasks(tasks, { field: 'end_date', order }).map(({ id }) => id);
    expect(ids('asc')).toEqual(['a', 'b', 'none']);
    expect(ids('desc')).toEqual(['b', 'a', 'none']);
  });

  it('puts numbers in a name in number order', () => {
    const tasks = [task('10', { name: 'Step 10' }), task('2', { name: 'step 2' })];
    expect(sortMyTasks(tasks, { field: 'name', order: 'asc' }).map(({ id }) => id)).toEqual(['2', '10']);
  });
});

describe('the two-week strip', () => {
  const today = '2026-12-16';

  it('has a column for every day, the empty ones too', () => {
    const strip = buildStrip({
      today,
      due: [
        { day: 'late', project_color: '#111', count: 2 },
        { day: '2026-12-18', project_color: '#111', count: 1 },
        { day: '2026-12-18', project_color: null, count: 1 },
      ],
    });
    expect(strip).toHaveLength(17);
    expect([strip[0].key, strip[1].key, strip[14].key, strip[15].key, strip[16].key]).toEqual([
      'late',
      today,
      '2026-12-29',
      'later',
      'none',
    ]);
    expect(strip[0]).toMatchObject({ count: 2, blocks: ['#111', '#111'] });
    expect(strip[3]).toMatchObject({ key: '2026-12-18', count: 2, blocks: ['#111', null] });
    expect(strip[2].count).toBe(0);
  });

  it('counts every task but only draws as many as fit', () => {
    const [late] = buildStrip({ today, due: [{ day: 'late', project_color: null, count: 60 }] });
    expect(late.count).toBe(60);
    expect(late.blocks).toHaveLength(4);
  });

  it('lists exactly the tasks of the chosen column', () => {
    expect(getStripFilter(null, today)).toEqual({});
    expect(getStripFilter('late', today)).toEqual({ dueTo: '2026-12-15' });
    expect(getStripFilter('2026-12-18', today)).toEqual({ dueFrom: '2026-12-18', dueTo: '2026-12-18' });
    expect(getStripFilter('later', today)).toEqual({ dueFrom: '2026-12-30' });
    expect(getStripFilter('none', today)).toEqual({ noDueOnly: true });
  });
});
