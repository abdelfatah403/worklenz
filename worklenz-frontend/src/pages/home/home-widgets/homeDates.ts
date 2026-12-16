import dayjs, { type Dayjs } from 'dayjs';

export const HOME_TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export type HomeDayGroup = 'overdue' | 'today' | 'tomorrow' | 'later' | 'none';

/** Which heading a deadline belongs under, by calendar day. */
export const getDayGroup = (date: string | null | undefined, now: Dayjs = dayjs()): HomeDayGroup => {
  if (!date) return 'none';
  const days = dayjs(date, 'YYYY-MM-DD').startOf('day').diff(now.startOf('day'), 'day');
  if (days < 0) return 'overdue';
  if (days === 0) return 'today';
  return days === 1 ? 'tomorrow' : 'later';
};

/** "Dec 20" in the user's language, with the year when it is not this one. */
export const formatShortDate = (date: Dayjs): string =>
  new Intl.DateTimeFormat(dayjs.locale(), {
    month: 'short',
    day: 'numeric',
    year: date.year() === dayjs().year() ? undefined : 'numeric',
  }).format(date.toDate());

/** "Fri, Dec 18" in the user's language, with the year when it is not this one. */
export const formatWeekdayDate = (date: Dayjs): string =>
  new Intl.DateTimeFormat(dayjs.locale(), {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: date.year() === dayjs().year() ? undefined : 'numeric',
  }).format(date.toDate());

/** "Dec 13 – 19" in the user's language. */
export const formatDateRange = (start: Dayjs, end: Dayjs): string =>
  new Intl.DateTimeFormat(dayjs.locale(), { month: 'short', day: 'numeric' }).formatRange(
    start.toDate(),
    end.toDate()
  );

/** "1h 20m": whole minutes, never seconds. */
export const formatSecondsAsHM = (totalSeconds: number): string => {
  const totalMinutes = Math.floor(totalSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
};

/** "today", "tomorrow", "Thu" or "Dec 20": the shortest name of a day (YYYY-MM-DD) in the user's language. */
export const formatDay = (day: string, now: Dayjs = dayjs()): string => {
  const date = dayjs(day, 'YYYY-MM-DD').startOf('day');
  const days = date.diff(now.startOf('day'), 'day');
  if (Math.abs(days) <= 1) return new Intl.RelativeTimeFormat(dayjs.locale(), { numeric: 'auto' }).format(days, 'day');
  if (days > 1 && days < 7) return new Intl.DateTimeFormat(dayjs.locale(), { weekday: 'short' }).format(date.toDate());
  return formatShortDate(date);
};

/** "12m ago", as short as the user's language allows. */
export const formatTimeAgo = (timestamp: string, now: Dayjs = dayjs()): string => {
  const minutes = Math.max(0, now.diff(timestamp, 'minute'));
  const format = new Intl.RelativeTimeFormat(dayjs.locale(), { style: 'narrow', numeric: 'auto' });
  if (minutes < 1) return format.format(0, 'second');
  if (minutes < 60) return format.format(-minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? format.format(-hours, 'hour') : format.format(-Math.floor(hours / 24), 'day');
};
