import { describe, expect, it } from 'vitest';
import { parseTimeText } from './parseTimeText';

describe('parseTimeText', () => {
  it.each([
    ['1h30', 90],
    ['1h 30m', 90],
    ['2h', 120],
    ['1.5h', 90],
    ['90m', 90],
    ['45 min', 45],
    ['1:30', 90],
    ['2', 120],
    ['1.5', 90],
    ['45', 45],
  ])('reads "%s" as %i minutes', (text, minutes) => {
    expect(parseTimeText(text)).toEqual({ kind: 'duration', minutes });
  });

  it.each([
    ['9:00-10:30', [9, 0], [10, 30]],
    ['9-17', [9, 0], [17, 0]],
    ['9:00 – 10:30', [9, 0], [10, 30]],
    ['22:00 to 1:15', [22, 0], [1, 15]],
  ])('reads "%s" as a range', (text, start, end) => {
    expect(parseTimeText(text)).toEqual({ kind: 'range', start, end });
  });

  it.each(['', 'abc', '25:00-26:00', '9:75-10:00'])('rejects "%s"', text => {
    expect(parseTimeText(text)).toBeNull();
  });
});
