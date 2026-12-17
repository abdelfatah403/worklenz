type ParsedTime = { kind: 'duration'; minutes: number } | { kind: 'range'; start: [number, number]; end: [number, number] };

/**
 * What was typed in the time box: a range ("9:00-10:30", "9-17", "9:00 to 10:30") or a length
 * ("1h30", "1h 30m", "90m", "1.5h", "1.5", "1:30", "45"; a bare number up to 12 is hours, more is minutes).
 */
export const parseTimeText = (text: string): ParsedTime | null => {
  const value = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!value) return null;
  const clock = '(\\d{1,2})(?:[:.](\\d{2}))?';
  const range = new RegExp(`^${clock}\\s*(?:-|–|to)\\s*${clock}$`).exec(value);
  if (range) {
    const start: [number, number] = [Number(range[1]), Number(range[2] || 0)];
    const end: [number, number] = [Number(range[3]), Number(range[4] || 0)];
    if (start[0] > 23 || end[0] > 23 || start[1] > 59 || end[1] > 59) return null;
    return { kind: 'range', start, end };
  }
  const hm = /^(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?\s*(?:(\d{1,2})\s*(?:m(?:in(?:utes?|s)?)?)?)?$/.exec(value);
  if (hm) return { kind: 'duration', minutes: Math.round(Number(hm[1]) * 60) + Number(hm[2] || 0) };
  const m = /^(\d+)\s*m(?:in(?:utes?|s)?)?$/.exec(value);
  if (m) return { kind: 'duration', minutes: Number(m[1]) };
  const colon = /^(\d{1,2}):(\d{2})$/.exec(value);
  if (colon) return { kind: 'duration', minutes: Number(colon[1]) * 60 + Number(colon[2]) };
  const bare = /^\d+(?:\.\d+)?$/.exec(value);
  if (bare) {
    const number = Number(value);
    return { kind: 'duration', minutes: number <= 12 ? Math.round(number * 60) : Math.round(number) };
  }
  return null;
};
