import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';

import {
  disablePastTaskDates,
  getDeadlineState,
  isNewPastTaskDate,
  isPastTaskDay,
  withPastDatesDisabled,
} from './task-date-rules';

const today = dayjs().startOf('day');
const yesterday = today.subtract(1, 'day');
const tomorrow = today.add(1, 'day');

describe('past-date rule for task dates', () => {
  it('disables every day before today and allows today and later', () => {
    expect(disablePastTaskDates(yesterday)).toBe(true);
    expect(disablePastTaskDates(today.subtract(1, 'year'))).toBe(true);
    expect(disablePastTaskDates(today)).toBe(false);
    // Any time of today counts as today.
    expect(disablePastTaskDates(dayjs().endOf('day'))).toBe(false);
    expect(disablePastTaskDates(tomorrow)).toBe(false);
  });

  it('reads calendar-day strings and timestamps as days', () => {
    expect(isPastTaskDay(yesterday.format('YYYY-MM-DD'))).toBe(true);
    expect(isPastTaskDay(today.format('YYYY-MM-DD'))).toBe(false);
    expect(isPastTaskDay(`${today.format('YYYY-MM-DD')}T00:00:00.000Z`)).toBe(false);
    expect(isPastTaskDay(null)).toBe(false);
    expect(isPastTaskDay('2026-12-12', '2026-12-13')).toBe(true);
    expect(isPastTaskDay('2026-12-13', '2026-12-13')).toBe(false);
  });

  it('combines the past-date rule with the picker own rule', () => {
    const notAfterNextWeek = withPastDatesDisabled(current => current.isAfter(today.add(7, 'day')));
    expect(notAfterNextWeek(yesterday)).toBe(true);
    expect(notAfterNextWeek(today)).toBe(false);
    expect(notAfterNextWeek(today.add(8, 'day'))).toBe(true);
    expect(withPastDatesDisabled()(yesterday)).toBe(true);
    expect(withPastDatesDisabled(undefined)(tomorrow)).toBe(false);
  });

  it('only rejects a NEW date in the past', () => {
    expect(isNewPastTaskDate(yesterday)).toBe(true);
    expect(isNewPastTaskDate(yesterday, today)).toBe(true);
    // The date the task already has may stay, even when it is in the past.
    expect(isNewPastTaskDate(yesterday, yesterday.format('YYYY-MM-DD'))).toBe(false);
    // Clearing is allowed, today is allowed.
    expect(isNewPastTaskDate(null, yesterday)).toBe(false);
    expect(isNewPastTaskDate(today, yesterday)).toBe(false);
    expect(isNewPastTaskDate(tomorrow)).toBe(false);
  });
});

describe('deadline state', () => {
  it('is none without a deadline', () => {
    expect(getDeadlineState(null)).toBe('none');
    expect(getDeadlineState('')).toBe('none');
    expect(getDeadlineState('not a date')).toBe('none');
  });

  it('is normal, today or overdue for an open task', () => {
    expect(getDeadlineState(tomorrow)).toBe('normal');
    expect(getDeadlineState(today)).toBe('today');
    expect(getDeadlineState(yesterday)).toBe('overdue');
    expect(getDeadlineState('2026-12-12', false, '2026-12-13')).toBe('overdue');
    expect(getDeadlineState('2026-12-13', false, '2026-12-13')).toBe('today');
    expect(getDeadlineState('2026-12-14', false, '2026-12-13')).toBe('normal');
  });

  it('is done for a finished task, whatever the date', () => {
    expect(getDeadlineState(yesterday, true)).toBe('done');
    expect(getDeadlineState(today, true)).toBe('done');
    expect(getDeadlineState(tomorrow, true)).toBe('done');
  });
});
