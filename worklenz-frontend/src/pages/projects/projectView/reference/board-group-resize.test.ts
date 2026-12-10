import { describe, expect, it } from 'vitest';

import { IReferenceItem } from '@/types/project/reference-board.types';
import {
  MIN_RESIZE_FACTOR,
  groupResizeBox,
  groupScaleFactor,
  hasSideHandles,
  resizeItem,
  scaleGroup,
} from './board-group-resize';

const item = (id: string, patch: Partial<IReferenceItem> = {}): IReferenceItem => ({
  id,
  type: 'image',
  x: 0,
  y: 0,
  width: 100,
  height: 50,
  z_index: 1,
  data: { image_id: id },
  ...patch,
});

// Two images side by side: the box around them is (0, 0) – (300, 100).
const left = item('a', { x: 0, y: 0, width: 100, height: 50 });
const right = item('b', { x: 200, y: 50, width: 100, height: 50 });

describe('board-group-resize', () => {
  it('scales every item by one factor around the corner opposite the dragged one', () => {
    // Dragging the south-east corner 300 to the right doubles the 300-wide box.
    const patches = scaleGroup([left, right], 'se', { x: 300, y: 100 }, { x: 600, y: 100 });
    expect(patches).toEqual([
      { id: 'a', x: 0, y: 0, width: 200, height: 100 },
      { id: 'b', x: 400, y: 100, width: 200, height: 100 },
    ]);
  });

  it.each([
    ['nw', { x: -300, y: 0 }, { x: 300, y: 100 }],
    ['ne', { x: 300, y: 0 }, { x: 0, y: 100 }],
    ['sw', { x: -300, y: 0 }, { x: 300, y: 0 }],
    ['se', { x: 300, y: 0 }, { x: 0, y: 0 }],
  ] as const)('keeps the opposite corner fixed when %s is dragged', (handle, move, anchor) => {
    const start = { x: handle.includes('w') ? 0 : 300, y: handle.includes('n') ? 0 : 100 };
    const patches = scaleGroup([left, right], handle, start, { x: start.x + move.x, y: start.y + move.y });
    const after = groupResizeBox(
      [left, right].map(original => ({ ...original, ...patches.find(p => p.id === original.id) }))
    );
    expect(after?.width).toBeCloseTo(600);
    expect(after?.height).toBeCloseTo(200);
    const fixedX = handle.includes('w') ? (after?.x ?? 0) + (after?.width ?? 0) : after?.x;
    const fixedY = handle.includes('n') ? (after?.y ?? 0) + (after?.height ?? 0) : after?.y;
    expect(fixedX).toBeCloseTo(anchor.x);
    expect(fixedY).toBeCloseTo(anchor.y);
  });

  it('keeps proportions: the larger of the two directions wins, like a single image', () => {
    const box = { x: 0, y: 0, width: 300, height: 100 };
    // Width says ×1.5, height says ×3: the group takes ×3.
    expect(groupScaleFactor(box, 'se', { x: 300, y: 100 }, { x: 450, y: 300 })).toBeCloseTo(3);
    const patches = scaleGroup([left, right], 'se', { x: 300, y: 100 }, { x: 450, y: 300 });
    patches.forEach(p => expect((p.width as number) / (p.height as number)).toBeCloseTo(2));
  });

  it('shrinks the group, and never below the minimum or inside out', () => {
    const shrunk = scaleGroup([left, right], 'se', { x: 300, y: 100 }, { x: 150, y: 50 });
    expect(shrunk[1]).toEqual({ id: 'b', x: 100, y: 25, width: 50, height: 25 });

    // Dragged far past the opposite corner: stopped at the minimum size, still the right way round.
    const crushed = scaleGroup([left, right], 'se', { x: 300, y: 100 }, { x: -900, y: -900 });
    crushed.forEach(p => {
      expect(p.width).toBeCloseTo(100 * MIN_RESIZE_FACTOR);
      expect(p.height).toBeCloseTo(50 * MIN_RESIZE_FACTOR);
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeGreaterThanOrEqual(0);
    });
  });

  it('leaves locked items out: they keep their place and do not widen the box', () => {
    const locked = item('c', { x: 1000, y: 1000, data: { image_id: 'c', locked: true } });
    expect(groupResizeBox([left, right, locked])).toEqual({ x: 0, y: 0, width: 300, height: 100 });
    const patches = scaleGroup([left, right, locked], 'se', { x: 300, y: 100 }, { x: 600, y: 100 });
    expect(patches.map(p => p.id)).toEqual(['a', 'b']);
    // Nothing to resize when everything is locked.
    expect(scaleGroup([locked], 'se', { x: 0, y: 0 }, { x: 50, y: 50 })).toEqual([]);
    expect(groupResizeBox([locked])).toBeNull();
  });

  it('changes only the box of text, lines and drawings, like resizing each one alone', () => {
    const text = item('t', { type: 'text', x: 0, y: 0, width: 200, height: 40, data: { text: 'Lobby', font_size: 16 } });
    const flatLine = item('l', {
      type: 'line',
      x: 0,
      y: 100,
      width: 300,
      height: 0,
      data: { points: [[0, 0.5], [1, 0.5]], stroke_width: 2, arrow: true },
    });
    const stroke = item('d', {
      type: 'draw',
      x: 100,
      y: 40,
      width: 50,
      height: 60,
      data: { points: [[0, 0], [0.4, 1], [1, 0.2]], stroke_width: 3 },
    });
    const patches = scaleGroup([text, flatLine, stroke], 'se', { x: 300, y: 100 }, { x: 450, y: 150 });
    // Geometry only: font size, stroke width and the relative points stay with the item.
    patches.forEach(p => expect(p.data).toBeUndefined());
    expect(patches.find(p => p.id === 'l')).toMatchObject({ width: 450, height: 0, y: 150 });
    expect(patches.find(p => p.id === 't')).toMatchObject({ x: 0, y: 0, width: 300, height: 60 });
    expect(patches.find(p => p.id === 'd')).toMatchObject({ x: 150, y: 60, width: 75, height: 90 });
  });

  it('gives one item the same result as resizing it alone with its proportions kept', () => {
    const note = item('n', { type: 'note', x: 40, y: 60, width: 180, height: 120, data: { text: 'x' } });
    const start = { x: 40, y: 60 };
    const current = { x: -50, y: 10 };
    const [grouped] = scaleGroup([note], 'nw', start, current);
    const alone = resizeItem(note, 'nw', start, current, true);
    (['x', 'y', 'width', 'height'] as const).forEach(key =>
      expect(grouped[key]).toBeCloseTo(alone[key] as number)
    );
  });

  it('does not move anything when the box has no size', () => {
    const dot = item('p', { type: 'line', width: 0, height: 0, data: { points: [[0.5, 0.5]] } });
    expect(scaleGroup([dot, { ...dot, id: 'q' }], 'se', { x: 0, y: 0 }, { x: 80, y: 80 })).toEqual([
      { id: 'p', x: 0, y: 0, width: 0, height: 0 },
      { id: 'q', x: 0, y: 0, width: 0, height: 0 },
    ]);
  });

  it('resizes an image freely, and keeps its proportions only with Shift', () => {
    const image = { id: 'img', type: 'image', x: 0, y: 0, width: 200, height: 100, z_index: 1, data: {} } as IReferenceItem;
    const free = resizeItem(image, 'se', { x: 200, y: 100 }, { x: 300, y: 300 }, false);
    expect(free).toMatchObject({ x: 0, y: 0, width: 300, height: 300 });
    const kept = resizeItem(image, 'se', { x: 200, y: 100 }, { x: 300, y: 300 }, true);
    expect((kept.width ?? 0) / (kept.height ?? 1)).toBeCloseTo(2);
  });

  it('always keeps the proportions of a video', () => {
    const video = { id: 'v', type: 'video', x: 0, y: 0, width: 160, height: 90, z_index: 1, data: {} } as IReferenceItem;
    const patch = resizeItem(video, 'se', { x: 160, y: 90 }, { x: 400, y: 100 }, false);
    expect((patch.width ?? 0) / (patch.height ?? 1)).toBeCloseTo(16 / 9);
  });

  it('stretches one direction only from a side handle, even with Shift held', () => {
    const frame = { id: 'f', type: 'frame', x: 10, y: 20, width: 200, height: 100, z_index: 1, data: {} } as IReferenceItem;
    expect(resizeItem(frame, 's', { x: 0, y: 0 }, { x: 70, y: 50 }, true)).toEqual({ id: 'f', x: 10, y: 20, width: 200, height: 150 });
    expect(resizeItem(frame, 'n', { x: 0, y: 0 }, { x: 70, y: 30 }, false)).toEqual({ id: 'f', x: 10, y: 50, width: 200, height: 70 });
    expect(resizeItem(frame, 'e', { x: 0, y: 0 }, { x: 40, y: 99 }, false)).toEqual({ id: 'f', x: 10, y: 20, width: 240, height: 100 });
    expect(resizeItem(frame, 'w', { x: 0, y: 0 }, { x: -40, y: 99 }, false)).toEqual({ id: 'f', x: -30, y: 20, width: 240, height: 100 });
  });

  it('offers side handles for everything but videos, lines and drawings', () => {
    const of = (type: string) => ({ id: type, type, x: 0, y: 0, width: 1, height: 1, z_index: 1, data: {} }) as IReferenceItem;
    expect(['image', 'frame', 'shape', 'note', 'text'].every(type => hasSideHandles(of(type)))).toBe(true);
    expect(['video', 'line', 'draw'].some(type => hasSideHandles(of(type)))).toBe(false);
  });
});
