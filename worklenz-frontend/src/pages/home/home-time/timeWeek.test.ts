import { describe, expect, it } from 'vitest';
import type { IHomeTimeLog } from '@/types/home/home-page.types';
import { getBarScale, groupByProject, sumSeconds } from './timeWeek';

const HOUR = 3600;
const log = (day: string, project_id: string, hours: number): IHomeTimeLog => ({
  day,
  project_id,
  project_name: `Project ${project_id}`,
  project_color: null,
  seconds: hours * HOUR,
});

describe('the time logged in a week', () => {
  const logs = [log('2026-12-14', 'a', 1), log('2026-12-14', 'b', 3), log('2026-12-15', 'a', 1.5)];

  it('adds up', () => {
    expect(sumSeconds(logs)).toBe(5.5 * HOUR);
    expect(sumSeconds([])).toBe(0);
  });

  it('is grouped by project, the biggest first', () => {
    expect(groupByProject(logs).map(project => [project.project_id, project.seconds / HOUR])).toEqual([
      ['b', 3],
      ['a', 2.5],
    ]);
  });

  it('is drawn against an 8 hour day, or the longest day when that is longer', () => {
    expect(getBarScale([HOUR, 0])).toBe(8 * HOUR);
    expect(getBarScale([HOUR, 11 * HOUR])).toBe(11 * HOUR);
  });
});
