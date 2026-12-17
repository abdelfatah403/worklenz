import dayjs from 'dayjs';
import localizedFormat from 'dayjs/plugin/localizedFormat';
import type { TFunction } from 'i18next';

dayjs.extend(localizedFormat);

/** Colours offered for lists (picked in turn for new ones). */
export const TODO_LIST_COLORS = ['#1677ff', '#13a8a8', '#e8579b', '#fa8c16', '#722ed1', '#52c41a', '#eb2f96', '#2f54eb'];

/** A short day label: Today, Tomorrow, Mon, Jan 6 (with the year when it isn't this one). */
export function todoDayLabel(date: string | null, t: TFunction): string {
  if (!date) return t('todoPage.groups.someday');
  const day = dayjs(date);
  const today = dayjs().startOf('day');
  const diff = day.diff(today, 'day');
  if (diff === 0) return t('todoPage.today');
  if (diff === 1) return t('todoPage.tomorrow');
  if (diff === -1) return t('todoPage.yesterday');
  if (diff > 1 && diff < 7) return day.format('ddd');
  if (day.year() !== today.year()) return day.format('MMM D, YYYY');
  return day.format('MMM D');
}

export function todoTimeLabel(iso: string | null): string {
  return iso ? dayjs(iso).format('LT') : '';
}
