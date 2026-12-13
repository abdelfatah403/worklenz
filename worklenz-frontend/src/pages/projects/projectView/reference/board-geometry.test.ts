import { describe, expect, it } from 'vitest';

import { IReferenceItem } from '@/types/project/reference-board.types';
import {
  lineFromEndpoints,
  segmentDistance,
  snapAngle,
  strokesHitByEraser,
  worldPoints,
} from './board-geometry';

const stroke = (id: string, patch: Partial<IReferenceItem> = {}): IReferenceItem => ({
  id,
  type: 'draw',
  x: 100,
  y: 100,
  width: 100,
  height: 0,
  z_index: 1,
  // A level stroke from (100, 100) to (200, 100).
  data: {
    points: [
      [0, 0.5],
      [0.5, 0.5],
      [1, 0.5],
    ],
    stroke_width: 4,
  },
  ...patch,
});

describe('snapAngle (Shift while drawing or dragging a line)', () => {
  it('holds the line level, upright or at 45°, keeping its length', () => {
    expect(snapAngle({ x: 0, y: 0 }, { x: 100, y: 8 })).toEqual({ x: Math.hypot(100, 8), y: 0 });
    expect(snapAngle({ x: 0, y: 0 }, { x: -6, y: 90 })).toEqual({ x: 0, y: Math.hypot(6, 90) });
    const diagonal = snapAngle({ x: 10, y: 10 }, { x: 60, y: 70 });
    expect(diagonal.x - 10).toBeCloseTo(diagonal.y - 10);
    expect(Math.hypot(diagonal.x - 10, diagonal.y - 10)).toBeCloseTo(Math.hypot(50, 60));
    const upLeft = snapAngle({ x: 0, y: 0 }, { x: -50, y: -45 });
    expect(upLeft.x).toBeCloseTo(upLeft.y);
    expect(upLeft.x).toBeLessThan(0);
  });

  it('leaves a zero-length line alone', () => {
    expect(snapAngle({ x: 5, y: 5 }, { x: 5, y: 5 })).toEqual({ x: 5, y: 5 });
  });
});

describe('lineFromEndpoints', () => {
  it('rebuilds the box and the relative points from two board points', () => {
    const line: IReferenceItem = {
      id: 'l',
      type: 'line',
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      z_index: 1,
      data: {
        points: [
          [0, 0],
          [1, 1],
        ],
        arrow: true,
        stroke_width: 2,
      },
    };
    const patch = lineFromEndpoints(line, { x: 300, y: 50 }, { x: 100, y: 50 });
    expect(patch).toEqual({
      id: 'l',
      x: 100,
      y: 50,
      width: 200,
      height: 0,
      data: {
        points: [
          [1, 0.5],
          [0, 0.5],
        ],
        arrow: true,
        stroke_width: 2,
      },
    });
    expect(worldPoints({ ...line, ...patch } as IReferenceItem)).toEqual([
      { x: 300, y: 50 },
      { x: 100, y: 50 },
    ]);
  });
});

describe('strokesHitByEraser', () => {
  it('erases a stroke the eraser passes over, counting the eraser radius and stroke width', () => {
    expect(strokesHitByEraser([stroke('a')], { x: 150, y: 80 }, { x: 150, y: 120 }, 5)).toEqual([
      'a',
    ]);
    // 10 away from the line: reached with radius 8 + half the 4 wide stroke, missed with radius 7.
    expect(strokesHitByEraser([stroke('a')], { x: 150, y: 110 }, { x: 150, y: 110 }, 8)).toEqual([
      'a',
    ]);
    expect(strokesHitByEraser([stroke('a')], { x: 150, y: 110 }, { x: 150, y: 110 }, 7)).toEqual(
      []
    );
  });

  it('catches a stroke crossed between two far-apart pointer events (a fast swipe)', () => {
    expect(strokesHitByEraser([stroke('a')], { x: 150, y: -500 }, { x: 150, y: 900 }, 1)).toEqual([
      'a',
    ]);
  });

  it('only erases pen strokes, and never locked ones', () => {
    const line = stroke('line', { type: 'line' });
    const image: IReferenceItem = {
      ...stroke('img'),
      type: 'image',
      height: 50,
      data: { image_id: 'f' },
    };
    const locked = stroke('locked', { data: { ...stroke('x').data, locked: true } });
    expect(
      strokesHitByEraser(
        [line, image, locked, stroke('pen')],
        { x: 150, y: 100 },
        { x: 150, y: 100 },
        5
      )
    ).toEqual(['pen']);
  });

  it('measures the distance between segments, zero where they cross', () => {
    expect(
      segmentDistance({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 })
    ).toBe(0);
    expect(segmentDistance({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 3 }, { x: 10, y: 3 })).toBe(
      3
    );
  });
});
