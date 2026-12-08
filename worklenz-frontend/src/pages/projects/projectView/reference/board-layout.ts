/*
 * "Arrange in a grid" for the reference board: packs boxes into justified
 * rows, keeping every box's proportions.
 *
 * Adapted from ArtCraft's moodboard (`canvas/layout/packCollage.ts`),
 * https://github.com/storytold/artcraft
 * Copyright (c) 2026 ArtCraft Team and the ArtCraft contributors. MIT License.
 * See THIRD_PARTY_NOTICES.md in this folder.
 */

export interface PackBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PackOptions {
  rowHeight: number;
  gap: number;
}

export const computePackPatches = (
  boxes: PackBox[],
  bounds: { x: number; y: number; width: number },
  { rowHeight, gap }: PackOptions
): PackBox[] => {
  if (boxes.length === 0 || bounds.width <= 0 || rowHeight <= 0) return [];

  const aspects = boxes.map(b => (b.height > 0 ? b.width / b.height : 1));

  // Greedy row break: stop adding when the summed aspect (at the target row
  // height) would overflow the bounds width, including the gaps between items.
  interface Row {
    indices: number[];
    aspectSum: number;
  }
  const rows: Row[] = [];
  let current: Row = { indices: [], aspectSum: 0 };
  const targetAspect = bounds.width / rowHeight;

  for (let i = 0; i < boxes.length; i++) {
    const projected = current.aspectSum + aspects[i];
    const projectedGapAspect = (current.indices.length * gap) / rowHeight;
    if (current.indices.length > 0 && projected + projectedGapAspect >= targetAspect) {
      rows.push(current);
      current = { indices: [], aspectSum: 0 };
    }
    current.indices.push(i);
    current.aspectSum += aspects[i];
  }
  if (current.indices.length > 0) rows.push(current);

  const patches: PackBox[] = [];
  let y = bounds.y;

  rows.forEach(row => {
    const gapsTotal = (row.indices.length - 1) * gap;
    const availW = Math.max(1, bounds.width - gapsTotal);
    let rowH = availW / row.aspectSum;
    // Don't blow up a short row to fill the width (ArtCraft only guards the
    // last row; here every row is kept near the target height).
    if (rowH > rowHeight * 1.25) rowH = rowHeight;
    let x = bounds.x;
    for (const i of row.indices) {
      const w = aspects[i] * rowH;
      patches.push({ id: boxes[i].id, x, y, width: w, height: rowH });
      x += w + gap;
    }
    y += rowH + gap;
  });

  return patches;
};
