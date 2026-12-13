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

  it('scales the text with the group, and only the box of lines and drawings', () => {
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
    // Lines and drawings: geometry only, stroke width and the relative points stay with the item.
    expect(patches.find(p => p.id === 'l')?.data).toBeUndefined();
    expect(patches.find(p => p.id === 'd')?.data).toBeUndefined();
    // Text grows with the group, so it is never cut off by its larger box or left tiny in it.
    expect(patches.find(p => p.id === 't')?.data).toEqual({ text: 'Lobby', font_size: 24 });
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

  describe('free resize follows the pointer (regressions: "the size runs away from the cursor")', () => {
    const image = item('i', { x: 100, y: 50, width: 400, height: 300 });

    it('keeps the dragged corner exactly under the pointer and the opposite one fixed', () => {
      const corners = { nw: [100, 50], ne: [500, 50], sw: [100, 350], se: [500, 350] } as const;
      const opposite = { nw: [500, 350], ne: [100, 350], sw: [500, 50], se: [100, 50] } as const;
      for (const handle of ['nw', 'ne', 'sw', 'se'] as const) {
        // The press lands a few pixels off the corner's exact spot, like a real one on the handle.
        const start = { x: corners[handle][0] + 3, y: corners[handle][1] - 2 };
        for (const [dx, dy] of [
          [37, 12],
          [-120, 45],
          [80, -90],
        ]) {
          const patch = resizeItem(image, handle, start, { x: start.x + dx, y: start.y + dy }, false);
          const left = patch.x as number;
          const top = patch.y as number;
          const right = left + (patch.width as number);
          const bottom = top + (patch.height as number);
          const draggedX = handle.includes('w') ? left : right;
          const draggedY = handle.includes('n') ? top : bottom;
          expect(draggedX).toBeCloseTo(corners[handle][0] + dx);
          expect(draggedY).toBeCloseTo(corners[handle][1] + dy);
          expect(handle.includes('w') ? right : left).toBeCloseTo(opposite[handle][0]);
          expect(handle.includes('n') ? bottom : top).toBeCloseTo(opposite[handle][1]);
        }
      }
    });

    it('computes every step from the start of the drag, so the size never builds up', () => {
      const start = { x: 500, y: 350 };
      const path = [
        { x: 540, y: 360 },
        { x: 620, y: 300 },
        { x: 530, y: 340 },
      ];
      const steps = path.map(point => resizeItem(image, 'se', start, point, false));
      // Going back to an earlier pointer position gives the earlier size again.
      expect(resizeItem(image, 'se', start, path[0], false)).toEqual(steps[0]);
      expect(steps[2]).toMatchObject({ width: 430, height: 290 });
    });

    it('does not jump a flat line or thin box to a size taken from its long side', () => {
      // Before: the minimum was 2% of the longer side (12 here), so the first pixel of a drag
      // made this 0.4-high line 12 high and slanted it.
      const line = item('l', {
        type: 'line',
        x: 600,
        y: 100,
        width: 600,
        height: 0.4,
        data: { points: [[0, 0], [1, 1]], stroke_width: 6 },
      });
      expect(resizeItem(line, 'se', { x: 1200, y: 100.4 }, { x: 1210, y: 101.4 }, false)).toMatchObject({
        width: 610,
        height: 1.4,
      });
      expect(resizeItem(line, 'se', { x: 1200, y: 100.4 }, { x: 1190, y: 100.4 }, false)).toMatchObject({
        width: 590,
        height: 0.4,
      });
    });

    it('scales the text of text items, notes and shapes from a corner, never from a side', () => {
      const note = item('n', { type: 'note', width: 200, height: 200, data: { text: 'Lobby', font_size: 20 } });
      // Twice as wide and 1.5 times as high: the text grows with the smaller of the two.
      expect(resizeItem(note, 'se', { x: 200, y: 200 }, { x: 400, y: 300 }, false).data?.font_size).toBeCloseTo(30);
      // With Shift both directions grow together.
      expect(resizeItem(note, 'se', { x: 200, y: 200 }, { x: 400, y: 300 }, true).data?.font_size).toBeCloseTo(40);
      // Smaller box, smaller text.
      expect(resizeItem(note, 'nw', { x: 0, y: 0 }, { x: 100, y: 100 }, false).data?.font_size).toBeCloseTo(10);
      // A side handle changes the box only; the board fits the text if it no longer fits.
      expect(resizeItem(note, 'e', { x: 200, y: 100 }, { x: 100, y: 100 }, false).data).toBeUndefined();
      // Pictures have no text to scale.
      expect(resizeItem(image, 'se', { x: 500, y: 350 }, { x: 600, y: 400 }, false).data).toBeUndefined();
    });
  });
});
