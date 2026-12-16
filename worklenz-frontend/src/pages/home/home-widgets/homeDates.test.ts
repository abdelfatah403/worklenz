import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import { formatDay, formatTimeAgo } from './homeDates';

// A Wednesday.
const now = dayjs('2026-12-16T15:00:00');

describe('formatDay', () => {
  it('uses the shortest clear name for the day', () => {
    expect(formatDay('2026-12-16', now)).toBe('today');
    expect(formatDay('2026-12-17', now)).toBe('tomorrow');
    expect(formatDay('2026-12-18', now)).toBe('Fri');
  });

  it('gives the date once the weekday alone would be unclear', () => {
    expect(formatDay('2026-12-23', now)).toMatch(/23/);
    expect(formatDay('2026-12-10', now)).toMatch(/10/);
  });
});

describe('formatTimeAgo', () => {
  it('goes from now to minutes, hours and days', () => {
    expect(formatTimeAgo(now.subtract(20, 'second').toISOString(), now)).toBe('now');
    expect(formatTimeAgo(now.subtract(12, 'minute').toISOString(), now)).toMatch(/^12\s?m/);
    expect(formatTimeAgo(now.subtract(3, 'hour').toISOString(), now)).toMatch(/^3\s?h/);
    expect(formatTimeAgo(now.subtract(50, 'hour').toISOString(), now)).toMatch(/^2\s?d/);
  });

  it('never points to the future when the clocks differ a little', () => {
    expect(formatTimeAgo(now.add(1, 'minute').toISOString(), now)).toBe('now');
  });
});
