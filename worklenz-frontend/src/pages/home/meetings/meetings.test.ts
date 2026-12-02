import { describe, expect, it } from 'vitest';
import { HOME_NAV_SURFACE } from '@/features/navigation/nav-registry';
import { computeRemainingTime } from './meetingTimeUtils';

describe('Home sidebar Meetings placement', () => {
  it('places the Meetings button immediately below Calendar', () => {
    const keys = HOME_NAV_SURFACE.groups.flatMap(group => group.items.map(item => item.key));
    const calendarIndex = keys.indexOf('calendar');
    const meetingsIndex = keys.indexOf('meetings');

    expect(calendarIndex).toBeGreaterThanOrEqual(0);
    expect(meetingsIndex).toBe(calendarIndex + 1);
  });
});

describe('computeRemainingTime', () => {
  it('formats hours, minutes, and seconds accurately for multi-hour durations', () => {
    const now = new Date('2026-12-01T12:00:00Z').getTime();
    const expiresAt = '2026-12-01T14:05:09Z';

    const info = computeRemainingTime(expiresAt, now);
    expect(info.isExpired).toBe(false);
    expect(info.isEndingSoon).toBe(false);
    expect(info.formatted).toBe('02:05:09');
  });

  it('marks room as ending soon within the last 5 minutes', () => {
    const now = new Date('2026-12-01T12:00:00Z').getTime();
    const expiresAt = '2026-12-01T12:04:30Z';

    const info = computeRemainingTime(expiresAt, now);
    expect(info.isExpired).toBe(false);
    expect(info.isEndingSoon).toBe(true);
    expect(info.formatted).toBe('04:30');
  });

  it('marks room as expired once duration has elapsed', () => {
    const now = new Date('2026-12-01T13:00:01Z').getTime();
    const expiresAt = '2026-12-01T13:00:00Z';

    const info = computeRemainingTime(expiresAt, now);
    expect(info.isExpired).toBe(true);
    expect(info.remainingSeconds).toBe(0);
    expect(info.formatted).toBe('00:00');
  });
});
