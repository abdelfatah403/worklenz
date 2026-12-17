import dayjs, { Dayjs } from 'dayjs';

import type { ITodoList, TodoRepeat } from '@/types/home/personal-todos.types';

/**
 * Reads the quick-add box: "Pay the bill fri at 9am #personal ! every month" becomes the name
 * "Pay the bill" with a day, a time, a list, important and a repeat. Words are English (like most
 * quick-add boxes); anything not understood stays in the name. Every recognised piece is reported
 * with its position so the box can highlight it.
 */

export type TodoTokenKind = 'date' | 'time' | 'list' | 'important' | 'repeat';

export interface ITodoToken {
  kind: TodoTokenKind;
  start: number;
  end: number;
  text: string;
}

export interface IParsedTodo {
  name: string;
  /** YYYY-MM-DD; null = Someday; undefined = no day given. */
  dueDate?: string | null;
  /** HH:mm, 24h. */
  time?: string;
  /** The list the #tag matched, or the name of a list to create. */
  listId?: string;
  newListName?: string;
  important?: boolean;
  repeat?: TodoRepeat;
  tokens: ITodoToken[];
}

const WEEKDAYS: Record<string, number> = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
};
const MONTHS: Record<string, number> = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4, jun: 5, june: 5,
  jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9, october: 9,
  nov: 10, november: 10, dec: 11, december: 11,
};

// "sun" alone is too often just the sun; "sunday" still works.
const WD = Object.keys(WEEKDAYS).filter(k => k !== 'sun').sort((a, b) => b.length - a.length).join('|');
const MO = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');

const fmt = (d: Dayjs) => d.format('YYYY-MM-DD');

/** The next given weekday, today included ("fri" on a Friday is today). */
export function nextWeekday(now: Dayjs, day: number, skipToday = false): Dayjs {
  let diff = (day - now.day() + 7) % 7;
  if (diff === 0 && skipToday) diff = 7;
  return now.startOf('day').add(diff, 'day');
}

function monthDay(now: Dayjs, month: number, day: number): string | null {
  let date = now.startOf('day').month(month).date(day);
  if (date.month() !== month) return null;
  if (date.isBefore(now.startOf('day'))) date = date.add(1, 'year');
  return fmt(date);
}

function to24(hour: number, minute: number, ampm?: string): string | null {
  let h = hour;
  if (ampm) {
    const pm = ampm.toLowerCase().startsWith('p');
    if (h < 1 || h > 12) return null;
    if (pm && h !== 12) h += 12;
    if (!pm && h === 12) h = 0;
  }
  if (h > 23 || minute > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

interface Rule {
  kind: TodoTokenKind;
  re: RegExp;
  apply: (m: RegExpExecArray, out: IParsedTodo, now: Dayjs, lists: ITodoList[]) => boolean;
}

const RULES: Rule[] = [
  // Repeats first, so "every monday" isn't read as a plain day.
  {
    kind: 'repeat',
    re: new RegExp(`\\b(?:every\\s+(day|weekday|week|month|year|${WD})|daily|weekdays|weekly|monthly|yearly|annually)\\b`, 'i'),
    apply: (m, out, now) => {
      const word = (m[1] || m[0]).toLowerCase();
      const map: Record<string, TodoRepeat> = {
        day: 'daily', daily: 'daily',
        weekday: 'weekdays', weekdays: 'weekdays',
        week: 'weekly', weekly: 'weekly',
        month: 'monthly', monthly: 'monthly',
        year: 'yearly', yearly: 'yearly', annually: 'yearly',
      };
      if (map[word]) {
        out.repeat = map[word];
        if (out.repeat === 'weekdays' && out.dueDate === undefined) {
          const d = now.day();
          out.dueDate = fmt(d === 6 ? now.add(2, 'day') : d === 0 ? now.add(1, 'day') : now);
        }
        return true;
      }
      if (word in WEEKDAYS) {
        out.repeat = 'weekly';
        if (out.dueDate === undefined) out.dueDate = fmt(nextWeekday(now, WEEKDAYS[word]));
        return true;
      }
      return false;
    },
  },
  {
    kind: 'date',
    re: /\b(?:today|tonight|tod)\b/i,
    apply: (m, out, now) => {
      out.dueDate = fmt(now);
      if (/tonight/i.test(m[0]) && !out.time) out.time = '20:00';
      return true;
    },
  },
  { kind: 'date', re: /\b(?:tomorrow|tmrw|tmr)\b/i, apply: (_m, out, now) => ((out.dueDate = fmt(now.add(1, 'day'))), true) },
  { kind: 'date', re: /\bsomeday\b/i, apply: (_m, out) => ((out.dueDate = null), true) },
  {
    kind: 'date',
    re: /\bnext\s+(week|month)\b/i,
    apply: (m, out, now) => {
      out.dueDate = m[1].toLowerCase() === 'week'
        ? fmt(nextWeekday(now, 1, true))
        : fmt(now.add(1, 'month').startOf('month'));
      return true;
    },
  },
  {
    kind: 'date',
    re: /\bthis\s+week(?:end)?\b/i,
    apply: (m, out, now) => {
      const weekend = /end$/i.test(m[0]);
      const target = nextWeekday(now, weekend ? 6 : 5);
      // Past Friday already: this week means today.
      out.dueDate = fmt(!weekend && now.day() === 6 ? now : !weekend && now.day() === 0 ? now : target);
      return true;
    },
  },
  {
    kind: 'date',
    re: /\bin\s+(\d{1,3})\s+(day|days|week|weeks|month|months)\b/i,
    apply: (m, out, now) => {
      const n = Number(m[1]);
      const unit = m[2].toLowerCase().replace(/s$/, '') as 'day' | 'week' | 'month';
      out.dueDate = fmt(now.startOf('day').add(n, unit));
      return true;
    },
  },
  {
    kind: 'date',
    re: new RegExp(`\\b(?:(?:on|next)\\s+)?(${WD})\\b`, 'i'),
    apply: (m, out, now) => {
      const skip = /^next/i.test(m[0]);
      out.dueDate = fmt(nextWeekday(now, WEEKDAYS[m[1].toLowerCase()], skip));
      return true;
    },
  },
  {
    kind: 'date',
    re: new RegExp(`\\b(?:on\\s+)?(?:(${MO})\\s+(\\d{1,2})(?:st|nd|rd|th)?|(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MO}))\\b`, 'i'),
    apply: (m, out, now) => {
      const month = MONTHS[(m[1] || m[4]).toLowerCase()];
      const day = Number(m[2] || m[3]);
      const date = monthDay(now, month, day);
      if (!date) return false;
      out.dueDate = date;
      return true;
    },
  },
  {
    kind: 'time',
    re: /\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)(?=\s|$|[,.!?])/i,
    apply: (m, out) => {
      const t = to24(Number(m[1]), Number(m[2] || 0), m[3]);
      if (!t) return false;
      out.time = t;
      return true;
    },
  },
  {
    kind: 'time',
    re: /\bat\s+(\d{1,2})(?::(\d{2}))?\b/i,
    apply: (m, out) => {
      const t = to24(Number(m[1]), Number(m[2] || 0));
      if (!t) return false;
      out.time = t;
      return true;
    },
  },
  { kind: 'time', re: /\b(?:at\s+)?noon\b/i, apply: (_m, out) => ((out.time = '12:00'), true) },
  {
    kind: 'list',
    re: /(?:^|\s)#([\p{L}\p{N}_-]{1,50})/u,
    apply: (m, out, _now, lists) => {
      const tag = m[1].toLowerCase();
      const squash = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, '');
      const match = lists.find(l => squash(l.name) === squash(tag));
      if (match) out.listId = match.id;
      else {
        const name = m[1].replace(/[_-]+/g, ' ');
        out.newListName = name.charAt(0).toUpperCase() + name.slice(1);
      }
      return true;
    },
  },
  {
    kind: 'important',
    re: /(?:^|\s)(!{1,3})(?=\s|$)/,
    apply: (_m, out) => ((out.important = true), true),
  },
];

export function parseTodoText(text: string, lists: ITodoList[] = [], now: Dayjs = dayjs()): IParsedTodo {
  const out: IParsedTodo = { name: '', tokens: [] };
  // Work on a copy where matched parts are blanked out, so positions stay true to the original.
  let work = text;
  for (const rule of RULES) {
    if (out.tokens.some(t => t.kind === rule.kind) && rule.kind !== 'date') continue;
    if (rule.kind === 'date' && out.dueDate !== undefined && out.tokens.some(t => t.kind === 'date')) continue;
    const m = rule.re.exec(work);
    if (!m) continue;
    // Keep at least one word for the name: "Friday" alone is a to-do called Friday.
    const leading = m[0].length - m[0].trimStart().length;
    const start = m.index + leading;
    const end = m.index + m[0].length;
    const rest = (work.slice(0, start) + work.slice(end)).replace(/\s+/g, ' ').trim();
    if (!rest) continue;
    const before = { ...out };
    if (!rule.apply(m, out, now.startOf('day'), lists)) {
      Object.assign(out, before);
      continue;
    }
    out.tokens.push({ kind: rule.kind, start, end, text: text.slice(start, end) });
    work = work.slice(0, start) + ' '.repeat(end - start) + work.slice(end);
  }

  // A time with no day means today, or tomorrow when that time has already passed.
  if (out.time && out.dueDate === undefined) {
    const [h, mi] = out.time.split(':').map(Number);
    const at = now.hour(h).minute(mi).second(0);
    out.dueDate = fmt(at.isBefore(now) ? now.add(1, 'day') : now);
  }
  // A repeat with no day starts today.
  if (out.repeat && out.dueDate === undefined) out.dueDate = fmt(now);

  out.name = work.replace(/\s+/g, ' ').trim();
  out.tokens.sort((a, b) => a.start - b.start);
  return out;
}

/** The reminder time for a day + HH:mm in the browser's time zone, as an ISO string. */
export function reminderAt(dueDate: string | null | undefined, time: string | undefined, now: Dayjs = dayjs()): string | null {
  if (!time) return null;
  const [h, m] = time.split(':').map(Number);
  const base = dueDate ? dayjs(dueDate) : now;
  return base.hour(h).minute(m).second(0).millisecond(0).toISOString();
}
