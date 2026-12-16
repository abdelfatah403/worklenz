import type { IHomeTimeLog } from '@/types/home/home-page.types';

type ProjectTime = Omit<IHomeTimeLog, 'day'>;

/** A full bar is at least this long, so an hour never looks like a full day. */
const MIN_SCALE_SECONDS = 8 * 3600;

export const sumSeconds = (logs: readonly Pick<IHomeTimeLog, 'seconds'>[]): number =>
  logs.reduce((sum, log) => sum + log.seconds, 0);

/** The time a full bar stands for. */
export const getBarScale = (dayTotals: readonly number[]): number => Math.max(MIN_SCALE_SECONDS, ...dayTotals);

/** The week's total per project, the biggest first. */
export const groupByProject = (logs: readonly IHomeTimeLog[]): ProjectTime[] => {
  const totals = new Map<string, ProjectTime>();
  for (const { project_id, project_name, project_color, seconds } of logs) {
    const soFar = totals.get(project_id)?.seconds ?? 0;
    totals.set(project_id, { project_id, project_name, project_color, seconds: soFar + seconds });
  }
  return [...totals.values()].sort((a, b) => b.seconds - a.seconds);
};
