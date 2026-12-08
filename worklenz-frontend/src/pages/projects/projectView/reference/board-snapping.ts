/*
 * Drag snapping for the reference board.
 *
 * Adapted from ArtCraft's moodboard (`canvas/layout/snapping.ts`),
 * https://github.com/storytold/artcraft
 * Copyright (c) 2026 ArtCraft Team and the ArtCraft contributors. MIT License.
 * See THIRD_PARTY_NOTICES.md in this folder.
 *
 * A moving box's near/center/far edges align to the same edges of nearby
 * boxes. Pure and deterministic so it can be unit-tested.
 */

export interface SnapBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SnapGuide {
  axis: 'x' | 'y';
  /** Board coordinate of the guide line on its axis. */
  pos: number;
  /** Cross-axis extent the guide spans (so it visually connects the two boxes). */
  from: number;
  to: number;
}

export interface SnapResult {
  x: number;
  y: number;
  guides: SnapGuide[];
}

// near edge, center, far edge: the three alignment anchors per axis.
const xAnchors = (b: SnapBox): number[] => [b.x, b.x + b.width / 2, b.x + b.width];
const yAnchors = (b: SnapBox): number[] => [b.y, b.y + b.height / 2, b.y + b.height];

/** Snaps `moving` against `others` within `threshold` (board units). */
export const computeSnap = (moving: SnapBox, others: SnapBox[], threshold: number): SnapResult => {
  let bestDX = threshold + 1;
  let snapX: number | null = null;
  let alignX = 0;
  let otherX: SnapBox | null = null;

  let bestDY = threshold + 1;
  let snapY: number | null = null;
  let alignY = 0;
  let otherY: SnapBox | null = null;

  const mxs = xAnchors(moving);
  const mys = yAnchors(moving);

  for (const o of others) {
    for (const ox of xAnchors(o)) {
      for (const mx of mxs) {
        const d = Math.abs(ox - mx);
        if (d < bestDX && d <= threshold) {
          bestDX = d;
          snapX = moving.x + (ox - mx);
          alignX = ox;
          otherX = o;
        }
      }
    }
    for (const oy of yAnchors(o)) {
      for (const my of mys) {
        const d = Math.abs(oy - my);
        if (d < bestDY && d <= threshold) {
          bestDY = d;
          snapY = moving.y + (oy - my);
          alignY = oy;
          otherY = o;
        }
      }
    }
  }

  const finalX = snapX ?? moving.x;
  const finalY = snapY ?? moving.y;
  const snapped: SnapBox = { ...moving, x: finalX, y: finalY };

  const guides: SnapGuide[] = [];
  if (otherX) {
    guides.push({
      axis: 'x',
      pos: alignX,
      from: Math.min(snapped.y, otherX.y),
      to: Math.max(snapped.y + snapped.height, otherX.y + otherX.height),
    });
  }
  if (otherY) {
    guides.push({
      axis: 'y',
      pos: alignY,
      from: Math.min(snapped.x, otherY.x),
      to: Math.max(snapped.x + snapped.width, otherY.x + otherY.width),
    });
  }

  return { x: finalX, y: finalY, guides };
};
