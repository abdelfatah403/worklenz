import { describe, expect, it } from 'vitest';

import { createBoardHistory } from './board-history';
import { computePackPatches } from './board-layout';
import { computeSnap } from './board-snapping';
import { buildTemplateItems } from './board-template';
import { arrowHeadPath, smoothPathFromPoints, thinPoints } from './board-utils';

describe('snapping', () => {
  const other = { x: 500, y: 100, width: 200, height: 100 };

  it('aligns a nearby edge and reports a guide', () => {
    const result = computeSnap({ x: 296, y: 300, width: 200, height: 80 }, [other], 6);
    // right edge (496) snaps to the other's left edge (500)
    expect(result.x).toBe(300);
    expect(result.y).toBe(300);
    expect(result.guides).toEqual([{ axis: 'x', pos: 500, from: 100, to: 380 }]);
  });

  it('leaves the box alone when nothing is close enough', () => {
    const result = computeSnap({ x: 0, y: 0, width: 50, height: 50 }, [other], 6);
    expect(result).toEqual({ x: 0, y: 0, guides: [] });
  });
});

describe('grid arrangement', () => {
  it('packs boxes into rows inside the width, keeping proportions', () => {
    const boxes = [
      { id: 'a', x: 5, y: 900, width: 400, height: 200 },
      { id: 'b', x: 80, y: 10, width: 300, height: 300 },
      { id: 'c', x: 300, y: 40, width: 200, height: 400 },
      { id: 'd', x: 9, y: 9, width: 800, height: 400 },
    ];
    const packed = computePackPatches(boxes, { x: 0, y: 0, width: 600 }, { rowHeight: 200, gap: 10 });
    expect(packed).toHaveLength(4);
    packed.forEach((p, i) => {
      expect(p.width / p.height).toBeCloseTo(boxes[i].width / boxes[i].height);
      expect(p.x + p.width).toBeLessThanOrEqual(600.001);
    });
    // no two boxes overlap
    for (let i = 0; i < packed.length; i++) {
      for (let j = i + 1; j < packed.length; j++) {
        const a = packed[i];
        const b = packed[j];
        const overlap =
          a.x < b.x + b.width - 0.01 && b.x < a.x + a.width - 0.01 &&
          a.y < b.y + b.height - 0.01 && b.y < a.y + a.height - 0.01;
        expect(overlap).toBe(false);
      }
    }
  });
});

describe('history', () => {
  it('undoes and redoes snapshots, and a new change drops the redo stack', () => {
    const history = createBoardHistory<string>();
    expect(history.undo('a')).toBeNull();
    history.push('a'); // a -> b
    history.push('b'); // b -> c
    expect(history.undo('c')).toBe('b');
    expect(history.undo('b')).toBe('a');
    expect(history.canUndo()).toBe(false);
    expect(history.redo('a')).toBe('b');
    history.push('b'); // b -> d
    expect(history.canRedo()).toBe(false);
    expect(history.undo('d')).toBe('b');
  });
});

describe('template', () => {
  it('builds the standard sections titled with the project name', () => {
    const items = buildTemplateItems('Afaq');
    const texts = items.map(item => item.data.text);
    expect(items.filter(item => item.type === 'frame')).toHaveLength(8);
    expect(texts).toContain('AFAQ 360° Panoramas');
    expect(texts).toContain('AFAQ Stills');
    expect(texts).toContain('Client References :');
    expect(texts).toContain('Pan 01');
    expect(texts).toContain('Pan 24');
    expect(texts).toContain('Cam 02');
    expect(new Set(items.map(item => item.id)).size).toBe(items.length);

    // every label sits inside its section
    const frames = items.filter(item => item.type === 'frame');
    items
      .filter(item => item.type !== 'frame')
      .forEach(item => {
        const inside = frames.some(
          f => item.x >= f.x && item.y >= f.y && item.x + item.width <= f.x + f.width && item.y + item.height <= f.y + f.height
        );
        expect(inside, String(item.data.text)).toBe(true);
      });
  });
});

describe('path helpers', () => {
  it('smooths a stroke through its points and keeps both ends', () => {
    const path = smoothPathFromPoints([[0, 0], [0.5, 1], [1, 0]], 100, 50);
    expect(path).toBe('M0.00 0.00 Q50.00 50.00 75.00 25.00 L100.00 0.00');
  });

  it('thins dense points but keeps the ends', () => {
    const points = [[0, 0], [0.1, 0], [0.2, 0], [5, 0], [5.1, 0], [10, 0]];
    expect(thinPoints(points, 2)).toEqual([[0, 0], [5, 0], [10, 0]]);
  });

  it('draws an arrowhead at the end of a line', () => {
    expect(arrowHeadPath([[0, 0.5], [1, 0.5]], 100, 10, 10)).toBe(
      'M100.00 5.00 L90.00 9.50 L90.00 0.50 Z'
    );
  });
});
