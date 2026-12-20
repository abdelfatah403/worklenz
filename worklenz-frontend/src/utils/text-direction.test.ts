import { describe, expect, it } from 'vitest';
import { textDirection } from './text-direction';

describe('textDirection', () => {
  it('reads Arabic with English words in it from right to left', () => {
    expect(textDirection('وعليكم السلام انا في مشاريع ال Spin عايزين نثبت موضوع انها تبقي 2 tiles')).toBe('rtl');
    expect(textDirection('Spin انا في مشاريع ال')).toBe('rtl');
  });

  it('is not fooled by a mention, markup or a link', () => {
    expect(textDirection('<p>@Abu Bakr Eid Mohamed تمام</p>', ['Abu Bakr Eid Mohamed'])).toBe('rtl');
    expect(textDirection('<p><span class="mentions">@Abu Bakr Eid</span> تمام</p>')).toBe('rtl');
    expect(textDirection('شوف https://example.com/a/very/long/path')).toBe('rtl');
  });

  it('keeps everything else from left to right', () => {
    expect(textDirection('The word سلام means peace')).toBe('ltr');
    expect(textDirection('<p>Hello</p>')).toBe('ltr');
    expect(textDirection('2 👍')).toBe('ltr');
    expect(textDirection(null)).toBe('ltr');
  });
});
