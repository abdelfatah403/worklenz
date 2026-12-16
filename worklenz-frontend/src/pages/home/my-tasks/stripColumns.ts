import dayjs from 'dayjs';
import type { IMyTasksOverview } from '@/types/home/home-page.types';

/** One column of the strip: a day (YYYY-MM-DD), or the tasks before, after or without one. */
export type StripKey = 'late' | 'later' | 'none' | (string & {});

export interface StripColumn {
  key: StripKey;
  count: number;
  /** The project colour of each task, for as many as there is room to draw. */
  blocks: (string | null)[];
}

export const STRIP_DAYS = 14;
/** As many blocks as fit at full size. The number above a column gives the rest. */
const MAX_BLOCKS = 4;

export const isDayKey = (key: StripKey): boolean => key !== 'late' && key !== 'later' && key !== 'none';

/** Every column of the strip, the empty ones too. */
export const buildStrip = ({ today, due }: Pick<IMyTasksOverview, 'today' | 'due'>): StripColumn[] => {
  const days = Array.from({ length: STRIP_DAYS }, (_, index) => dayjs(today).add(index, 'day').format('YYYY-MM-DD'));
  return ['late', ...days, 'later', 'none'].map(key => {
    const rows = due.filter(row => row.day === key);
    return {
      key,
      count: rows.reduce((sum, row) => sum + row.count, 0),
      blocks: rows.flatMap(row => Array<string | null>(row.count).fill(row.project_color)).slice(0, MAX_BLOCKS),
    };
  });
};

/** What to ask the server for to list only the tasks of one column. */
export const getStripFilter = (key: StripKey | null, today: string) => {
  const day = (offset: number) => dayjs(today).add(offset, 'day').format('YYYY-MM-DD');
  switch (key) {
    case null:
      return {};
    case 'late':
      return { dueTo: day(-1) };
    case 'later':
      return { dueFrom: day(STRIP_DAYS) };
    case 'none':
      return { noDueOnly: true };
    default:
      return { dueFrom: key, dueTo: key };
  }
};
