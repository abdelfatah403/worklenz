import { describe, expect, it } from 'vitest';

import { IReferenceItem } from '@/types/project/reference-board.types';
import {
  MeasureText,
  displayFontSize,
  fitFontSize,
  resolveAlign,
  resolveBorder,
  resolveFill,
  textArea,
  textHeight,
  withOpacity,
  wrapLines,
} from './board-style';

// Every character is 0.5 em wide: easy to reason about.
const measure: MeasureText = (text, fontSize) => text.length * fontSize * 0.5;

const item = (
  type: IReferenceItem['type'],
  patch: Partial<IReferenceItem> = {}
): IReferenceItem => ({
  id: type,
  type,
  x: 0,
  y: 0,
  width: 200,
  height: 100,
  z_index: 1,
  data: {},
  ...patch,
});

describe('board-style defaults: boards saved before these settings look the same', () => {
  it('keeps the old fills, outlines and alignment', () => {
    expect(resolveFill(item('note'))).toBe('#fff59d');
    expect(resolveFill(item('shape'))).toBe('#ffffff');
    expect(resolveFill(item('frame', { data: { fill: '#d9d1c9' } }))).toBe('#d9d1c9');
    expect(resolveFill(item('text'))).toBeNull();
    expect(resolveBorder(item('shape', { data: { stroke: '#e53935', stroke_width: 3 } }))).toEqual({
      style: 'solid',
      color: '#e53935',
      width: 3,
    });
    expect(resolveBorder(item('shape')).width).toBe(2);
    expect(resolveBorder(item('note')).style).toBe('none');
    expect(resolveBorder(item('text')).width).toBe(0);
    expect(resolveAlign(item('text'))).toBe('left');
    expect(resolveAlign(item('note'))).toBe('center');
  });

  it('applies the chosen fill opacity, outline and alignment', () => {
    expect(resolveFill(item('note', { data: { fill: '#ffcc80', fill_opacity: 0.4 } }))).toBe(
      'rgba(255,204,128,0.4)'
    );
    expect(resolveFill(item('shape', { data: { fill_opacity: 0.25 } }))).toBe(
      'rgba(255,255,255,0.25)'
    );
    expect(
      resolveBorder(
        item('note', { data: { border_style: 'dashed', stroke: '#1e88e5', stroke_width: 4 } })
      )
    ).toEqual({
      style: 'dashed',
      color: '#1e88e5',
      width: 4,
    });
    expect(
      resolveBorder(item('shape', { data: { border_style: 'none', stroke_width: 4 } })).width
    ).toBe(0);
    expect(resolveAlign(item('shape', { data: { align: 'right' } }))).toBe('right');
  });

  it('turns hex colours into rgba for an opacity, and leaves others as they are', () => {
    expect(withOpacity('#fff', 0.5)).toBe('rgba(255,255,255,0.5)');
    expect(withOpacity('#1a1a1a', 1)).toBe('#1a1a1a');
    expect(withOpacity('#1a1a1a', undefined)).toBe('#1a1a1a');
    expect(withOpacity('rgba(0,0,0,0.15)', 0.5)).toBe('rgba(0,0,0,0.15)');
    expect(withOpacity('#000000', -2)).toBe('rgba(0,0,0,0)');
  });
});

describe('text fitting (text shrinks with its box, never cut off)', () => {
  it('wraps at spaces and breaks a word wider than the box', () => {
    expect(wrapLines('aa bb cc', 45, line => line.length * 10)).toEqual(['aa', 'bb', 'cc']);
    expect(wrapLines('aa bb\ncc', 60, line => line.length * 10)).toEqual(['aa bb', 'cc']);
    expect(wrapLines('abcdefgh', 30, line => line.length * 10)).toEqual(['abc', 'def', 'gh']);
    expect(wrapLines('', 30, line => line.length * 10)).toEqual(['']);
  });

  it('keeps the text size while the text fits', () => {
    expect(fitFontSize('Lobby', 16, { width: 200, height: 100 }, measure)).toBe(16);
  });

  it('shrinks the text until every line fits the box', () => {
    const area = { width: 100, height: 30 };
    const size = fitFontSize('Reference images for the lobby', 40, area, measure);
    expect(size).toBeLessThan(40);
    expect(
      textHeight('Reference images for the lobby', size, area.width, measure)
    ).toBeLessThanOrEqual(area.height + 1e-6);
    wrapLines('Reference images for the lobby', area.width, line => measure(line, size)).forEach(
      line => expect(measure(line, size)).toBeLessThanOrEqual(area.width + 1e-6)
    );
    // Not needlessly small: a little larger no longer fits.
    expect(
      textHeight('Reference images for the lobby', size * 1.05, area.width, measure)
    ).toBeGreaterThan(area.height);
  });

  it('fits a text item, a note and a shape to their own text area', () => {
    const text = 'A long line of text that will not fit at this size';
    const small = (type: IReferenceItem['type']) =>
      item(type, { width: 120, height: 40, data: { text, font_size: 30 } });
    for (const type of ['text', 'note', 'shape'] as const) {
      const shown = displayFontSize(small(type), measure);
      const area = textArea(small(type));
      expect(shown).toBeLessThan(30);
      expect(textHeight(text, shown, area.width, measure)).toBeLessThanOrEqual(area.height + 1e-6);
    }
    // Frames have a one-line title outside the box: never fitted.
    expect(displayFontSize(small('frame'), measure)).toBe(30);
    // Without a way to measure (no canvas) the text keeps its size.
    expect(displayFontSize(small('note'), null)).toBe(30);
  });

  it('gives a small note room for its text instead of padding wider than the box', () => {
    const area = textArea(item('note', { width: 20, height: 20, data: { font_size: 64 } }));
    expect(area.width).toBeGreaterThan(0);
    expect(area.left * 2 + area.width).toBeCloseTo(20);
  });
});
