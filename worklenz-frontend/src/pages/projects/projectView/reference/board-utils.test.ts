import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import {
  fitView,
  getBounds,
  isEditableTarget,
  normalizeRect,
  parseBoardArchive,
  pathItemFromPoints,
  rectsIntersect,
  screenToWorld,
  shortcutLetter,
  zoomAt,
} from './board-utils';

const zip = (files: Record<string, Uint8Array>) => {
  const bytes = zipSync(files);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};

describe('board-utils', () => {
  it('keeps the point under the cursor fixed while zooming', () => {
    const view = { x: 40, y: -20, scale: 0.5 };
    const before = screenToWorld(view, 300, 200);
    const after = screenToWorld(zoomAt(view, 2, 300, 200), 300, 200);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
  });

  it('fits content inside the viewport', () => {
    const bounds = getBounds([
      { x: 0, y: 0, width: 4000, height: 1000 },
      { x: 5000, y: 500, width: 1000, height: 1500 },
    ]);
    expect(bounds).toEqual({ x: 0, y: 0, width: 6000, height: 2000 });
    const view = fitView(bounds, 1200, 800);
    const topLeft = { x: view.x, y: view.y };
    const bottomRight = { x: 6000 * view.scale + view.x, y: 2000 * view.scale + view.y };
    expect(topLeft.x).toBeGreaterThanOrEqual(0);
    expect(bottomRight.x).toBeLessThanOrEqual(1200);
    expect(bottomRight.y).toBeLessThanOrEqual(800);
  });

  it('normalizes rectangles and detects intersections', () => {
    const rect = normalizeRect(10, 10, -10, -30);
    expect(rect).toEqual({ x: -10, y: -30, width: 20, height: 40 });
    expect(rectsIntersect(rect, { x: 0, y: 0, width: 5, height: 5 })).toBe(true);
    expect(rectsIntersect(rect, { x: 50, y: 0, width: 5, height: 5 })).toBe(false);
  });

  it('stores path points relative to the item box, including straight lines', () => {
    const line = pathItemFromPoints('line', [[100, 50], [100, 250]], {}, 3);
    expect(line).toMatchObject({ x: 100, y: 50, width: 0, height: 200, z_index: 3 });
    expect(line.data.points).toEqual([[0.5, 0], [0.5, 1]]);
  });

  it('reads a board archive and drops invalid items', () => {
    const archive = parseBoardArchive(
      zip({
        'board.json': strToU8(
          JSON.stringify({
            items: [
              { type: 'text', x: 1, y: 2, width: 3, height: 4, data: { text: 'Pan 01' } },
              { type: 'image', x: 0, y: 0, width: 10, height: 10, image: 'images/a.jpg' },
              { type: 'image', x: 0, y: 0, width: 10, height: 10, image: 'images/missing.jpg' },
              { type: 'script', x: 0, y: 0, width: 1, height: 1 },
              { type: 'note', x: 'NaN', y: 0, width: 1, height: 1 },
            ],
          })
        ),
        'images/a.jpg': new Uint8Array([1, 2, 3]),
      })
    );
    expect(archive.items.map(item => item.type)).toEqual(['text', 'image']);
    expect(archive.items[1].image).toBe('images/a.jpg');
  });

  it('rejects archives without a manifest', () => {
    expect(() => parseBoardArchive(zip({ 'x.txt': strToU8('x') }))).toThrow();
  });
});

describe('shortcutLetter', () => {
  it('reads the physical key, whatever the layout types', () => {
    expect(shortcutLetter({ key: 'ؤ', code: 'KeyC' })).toBe('c');
    expect(shortcutLetter({ key: 'C', code: 'KeyC' })).toBe('c');
  });

  it('falls back to the typed key when no physical key is reported', () => {
    expect(shortcutLetter({ key: 'V' })).toBe('v');
    expect(shortcutLetter({ key: 'Delete', code: 'Delete' })).toBe('delete');
  });
});

describe('isEditableTarget', () => {
  it('treats text fields as typing and everything else as the board', () => {
    const make = (html: string) => {
      const host = document.createElement('div');
      host.innerHTML = html;
      return host.firstElementChild;
    };
    expect(isEditableTarget(make('<textarea></textarea>'))).toBe(true);
    expect(isEditableTarget(make('<input />'))).toBe(true);
    expect(isEditableTarget(make('<div contenteditable="true"></div>'))).toBe(true);
    expect(isEditableTarget(make('<input type="checkbox" />'))).toBe(false);
    expect(isEditableTarget(make('<button></button>'))).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });
});
