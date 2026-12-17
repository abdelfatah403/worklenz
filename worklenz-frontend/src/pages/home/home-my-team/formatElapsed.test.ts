import { describe, expect, it } from 'vitest';

import { formatElapsed } from './formatElapsed';

describe('formatElapsed', () => {
  const start = '2026-12-17T10:00:00Z';
  const at = (seconds: number) => new Date(start).getTime() + seconds * 1000;

  it.each([
    [0, '0:00'],
    [65, '1:05'],
    [600, '10:00'],
    [3600 + 125, '1:02:05'],
    [36000, '10:00:00'],
  ])('shows %i seconds as %s', (seconds, text) => {
    expect(formatElapsed(start, at(seconds))).toBe(text);
  });

  it('never goes below zero when clocks disagree', () => {
    expect(formatElapsed(start, at(-30))).toBe('0:00');
  });
});
