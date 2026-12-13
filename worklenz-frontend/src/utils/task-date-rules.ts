import dayjs, { Dayjs } from 'dayjs';

/**
 * Product rules for task dates (start date and deadline), shared by every task date picker:
 * - a date cannot be set to a day before today (today, in the person's own timezone, is allowed);
 * - the deadline has its own display state (normal / due today / overdue / done).
 *
 * The server enforces the same past-date rule (worklenz-backend/src/shared/task-past-date-guard.ts).
 */

export type TaskDateInput = Dayjs | Date | string | null | undefined;

export type DeadlineState = 'none' | 'normal' | 'today' | 'overdue' | 'done';

export type DisabledDateFn = (current: Dayjs) => boolean;

const toDay = (value: TaskDateInput): Dayjs | null => {
  if (value === null || value === undefined || value === '') return null;
  // Task dates travel as calendar days (YYYY-MM-DD, or a UTC-midnight timestamp): read the day, not the instant.
  const parsed =
    typeof value === 'string' ? dayjs(value.slice(0, 10), 'YYYY-MM-DD') : dayjs(value);
  return parsed.isValid() ? parsed.startOf('day') : null;
};

/** TRUE when the given calendar day is before today. */
export const isPastTaskDay = (current: TaskDateInput, today: TaskDateInput = dayjs()): boolean => {
  const day = toDay(current);
  const todayDay = typeof today === 'string' ? toDay(today) : dayjs(today ?? undefined).startOf('day');
  if (!day || !todayDay) return false;
  return day.isBefore(todayDay, 'day');
};

/** `disabledDate` for an Ant Design DatePicker: every day before today is disabled. */
export const disablePastTaskDates: DisabledDateFn = current => !!current && isPastTaskDay(current);

/** Past days are disabled, plus whatever the picker's own rule (e.g. deadline >= start date) disables. */
export const withPastDatesDisabled =
  (extraRule?: DisabledDateFn | null): DisabledDateFn =>
  current =>
    disablePastTaskDates(current) || (!!extraRule && !!current && extraRule(current));

/**
 * TRUE when picking `next` would set a NEW date in the past. Keeping the date a task already has
 * (even a past one) and clearing the date are allowed.
 */
export const isNewPastTaskDate = (next: TaskDateInput, currentValue?: TaskDateInput): boolean => {
  const nextDay = toDay(next);
  if (!nextDay) return false;
  const currentDay = toDay(currentValue);
  if (currentDay && currentDay.isSame(nextDay, 'day')) return false;
  return isPastTaskDay(nextDay);
};

/** Display state of a task's deadline. */
export const getDeadlineState = (
  deadline: TaskDateInput,
  isDone = false,
  today: TaskDateInput = dayjs()
): DeadlineState => {
  const day = toDay(deadline);
  if (!day) return 'none';
  if (isDone) return 'done';
  const todayDay = typeof today === 'string' ? toDay(today) : dayjs(today ?? undefined).startOf('day');
  if (!todayDay) return 'normal';
  if (day.isSame(todayDay, 'day')) return 'today';
  return day.isBefore(todayDay, 'day') ? 'overdue' : 'normal';
};
