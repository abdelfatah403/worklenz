import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';

import { parseTodoText, reminderAt } from './parseTodoText';

// Thursday 17 Dec 2026, 10:00
const NOW = dayjs('2026-12-17T10:00:00');
const LISTS = [
  { id: 'l1', name: 'Personal', color_code: '#13a8a8', sort_order: 1 },
  { id: 'l2', name: 'Side project', color_code: '#1677ff', sort_order: 2 },
];
const parse = (text: string) => parseTodoText(text, LISTS, NOW);

describe('parseTodoText', () => {
  it('reads the mockup example', () => {
    const r = parse('Pay the electricity bill fri at 9am #personal ! every month');
    expect(r.name).toBe('Pay the electricity bill');
    expect(r.dueDate).toBe('2026-12-18');
    expect(r.time).toBe('09:00');
    expect(r.listId).toBe('l1');
    expect(r.important).toBe(true);
    expect(r.repeat).toBe('monthly');
    expect(r.tokens.map(t => t.kind)).toEqual(['date', 'time', 'list', 'important', 'repeat']);
  });

  it.each([
    ['Call mom today', '2026-12-17'],
    ['Call mom tomorrow', '2026-12-18'],
    ['Call mom thu', '2026-12-17'],
    ['Call mom next thu', '2026-12-24'],
    ['Call mom on monday', '2026-12-21'],
    ['Call mom next week', '2026-12-21'],
    ['Call mom next month', '2027-01-01'],
    ['Call mom in 3 days', '2026-12-20'],
    ['Call mom jan 6', '2027-01-06'],
    ['Call mom 25 dec', '2026-12-25'],
    ['Call mom someday', null],
  ])('reads the day in %s', (text, date) => {
    const r = parse(text);
    expect(r.name).toBe('Call mom');
    expect(r.dueDate).toBe(date);
  });

  it('puts a time with no day on today, or tomorrow when it has passed', () => {
    expect(parse('Stand-up at 11').dueDate).toBe('2026-12-17');
    expect(parse('Stand-up at 9:30').dueDate).toBe('2026-12-18');
    expect(parse('Stand-up 2:15pm').time).toBe('14:15');
    expect(parse('Lunch at noon').time).toBe('12:00');
  });

  it('reads repeats', () => {
    expect(parse('Stand-up notes weekdays').repeat).toBe('weekdays');
    expect(parse('Water plants every day').repeat).toBe('daily');
    const r = parse('Team sync every monday');
    expect(r.repeat).toBe('weekly');
    expect(r.dueDate).toBe('2026-12-21');
    expect(r.name).toBe('Team sync');
  });

  it('offers a new list for an unknown tag and matches lists loosely', () => {
    expect(parse('Buy gift #errands').newListName).toBe('Errands');
    expect(parse('Ship it #side-project').listId).toBe('l2');
  });

  it('reads the examples on the empty page', () => {
    const a = parse('Call the client tomorrow at 10am');
    expect([a.name, a.dueDate, a.time]).toEqual(['Call the client', '2026-12-18', '10:00']);
    const d = parse('Review the design files every week');
    expect([d.name, d.repeat]).toEqual(['Review the design files', 'weekly']);
    const b = parse('Send invoices to clients every month #finance');
    expect([b.name, b.repeat, b.newListName]).toEqual(['Send invoices to clients', 'monthly', 'Finance']);
    const c = parse('Prepare the sprint demo fri !');
    expect([c.name, c.dueDate, c.important]).toEqual(['Prepare the sprint demo', '2026-12-18', true]);
  });

  it('leaves plain text alone', () => {
    const r = parse('Put on sun cream at the beach');
    expect(r.name).toBe('Put on sun cream at the beach');
    expect(r.dueDate).toBeUndefined();
    expect(r.tokens).toEqual([]);
  });

  it('never empties the name', () => {
    expect(parse('Friday').name).toBe('Friday');
    expect(parse('Tomorrow').dueDate).toBeUndefined();
  });

  it('builds the reminder from the day and time', () => {
    expect(reminderAt('2026-12-18', '09:00')).toBe(dayjs('2026-12-18T09:00:00').toISOString());
    expect(reminderAt('2026-12-18', undefined)).toBeNull();
  });
});
