import { IReferenceItem, IReferenceItemPatch } from '@/types/project/reference-board.types';

/** Geometry helpers for drawing on the board: Shift-snapped lines, line endpoints and the eraser. */

export interface IPoint {
  x: number;
  y: number;
}

const ANGLE_STEP = Math.PI / 4;

/** Rounds away floating-point dust so a snapped line is exactly level or upright. */
const clean = (value: number): number => Math.round(value * 1e9) / 1e9;

/**
 * Where `to` goes when the line from `from` is held at a multiple of 45° (Shift): same length,
 * nearest of the eight directions.
 */
export const snapAngle = (from: IPoint, to: IPoint): IPoint => {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (!length) return { ...to };
  const angle = Math.round(Math.atan2(dy, dx) / ANGLE_STEP) * ANGLE_STEP;
  return {
    x: from.x + clean(Math.cos(angle)) * length,
    y: from.y + clean(Math.sin(angle)) * length,
  };
};

/** The points of a line or drawing in board coordinates (they are stored relative to its box). */
export const worldPoints = (item: IReferenceItem): IPoint[] =>
  (item.data.points ?? []).map(([px, py]) => ({
    x: item.x + px * item.width,
    y: item.y + py * item.height,
  }));

/** New box and points of a two-point line whose ends are now `start` and `end`. */
export const lineFromEndpoints = (
  item: IReferenceItem,
  start: IPoint,
  end: IPoint
): IReferenceItemPatch => {
  const x = Math.min(start.x, end.x);
  const y = Math.min(start.y, end.y);
  const width = Math.abs(end.x - start.x);
  const height = Math.abs(end.y - start.y);
  const norm = (p: IPoint) => [
    width > 0 ? (p.x - x) / width : 0.5,
    height > 0 ? (p.y - y) / height : 0.5,
  ];
  return {
    id: item.id,
    x,
    y,
    width,
    height,
    data: { ...item.data, points: [norm(start), norm(end)] },
  };
};

/** Closest distance from point p to the segment a–b. */
export const pointSegmentDistance = (p: IPoint, a: IPoint, b: IPoint): number => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq
    ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq))
    : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};

const cross = (o: IPoint, a: IPoint, b: IPoint) =>
  (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/** Closest distance between the segments a–b and c–d (0 when they cross). */
export const segmentDistance = (a: IPoint, b: IPoint, c: IPoint, d: IPoint): number => {
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0)))
    return 0;
  return Math.min(
    pointSegmentDistance(a, c, d),
    pointSegmentDistance(b, c, d),
    pointSegmentDistance(c, a, b),
    pointSegmentDistance(d, a, b)
  );
};

/**
 * Pen strokes the eraser touches while it moves from `from` to `to`: a stroke is hit when the
 * eraser circle (`radius`, board units) reaches its line, counting the stroke's own width.
 * Locked strokes are kept. Erasing is per stroke, like Miro.
 */
export const strokesHitByEraser = (
  items: IReferenceItem[],
  from: IPoint,
  to: IPoint,
  radius: number
): string[] => {
  const hits: string[] = [];
  const minX = Math.min(from.x, to.x);
  const maxX = Math.max(from.x, to.x);
  const minY = Math.min(from.y, to.y);
  const maxY = Math.max(from.y, to.y);
  for (const item of items) {
    if (item.type !== 'draw' || item.data.locked) continue;
    const reach = radius + (item.data.stroke_width ?? 2) / 2;
    // Quick reject: the eraser's path is nowhere near the stroke's box.
    if (
      maxX < item.x - reach ||
      minX > item.x + item.width + reach ||
      maxY < item.y - reach ||
      minY > item.y + item.height + reach
    ) {
      continue;
    }
    const points = worldPoints(item);
    if (points.length === 1 && segmentDistance(from, to, points[0], points[0]) <= reach) {
      hits.push(item.id);
      continue;
    }
    for (let i = 1; i < points.length; i++) {
      if (segmentDistance(from, to, points[i - 1], points[i]) <= reach) {
        hits.push(item.id);
        break;
      }
    }
  }
  return hits;
};
