import { describe, expect, it } from 'vitest';
import { pageCuts, pdfFileName } from './assistant-pdf';

describe('assistant PDF pages', () => {
  it('keeps one page when the answer fits', () => {
    expect(pageCuts(500, 1000, [100, 300, 500])).toEqual([500]);
  });
  it('ends a page at the last row that fits, never inside a row', () => {
    expect(pageCuts(2500, 1000, [400, 950, 1020, 1900, 2100, 2500])).toEqual([950, 1900, 2500]);
  });
  it('cuts hard when one block is taller than a page', () => {
    expect(pageCuts(2200, 1000, [2200])).toEqual([1000, 2000, 2200]);
  });
  it('names the file by date', () => {
    expect(pdfFileName(new Date('2026-12-22T10:00:00Z'))).toBe('worklenz-report-2026-12-22.pdf');
  });
});
