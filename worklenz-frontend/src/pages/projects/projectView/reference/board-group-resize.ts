import { IReferenceItem, IReferenceItemPatch } from '@/types/project/reference-board.types';
import { IRect, getBounds } from './board-utils';

/** A corner handle of the selection box. */
export type ResizeHandle = 'nw' | 'ne' | 'sw' | 'se';

/** A handle in the middle of one side: it changes only the width or only the height. */
export type SideHandle = 'n' | 's' | 'e' | 'w';

/** Any handle of a single item. */
export type ItemHandle = ResizeHandle | SideHandle;

export const SIDE_HANDLES: SideHandle[] = ['n', 's', 'e', 'w'];

/** A video keeps its proportions and a line or drawing has no sides to pull, so they get corners only. */
export const hasSideHandles = (item: IReferenceItem): boolean =>
  item.type !== 'video' && item.type !== 'line' && item.type !== 'draw';

interface IPoint {
  x: number;
  y: number;
}

/**
 * Smallest size, as a share of the original, an item can be shrunk to by a
 * corner drag. Keeps items from collapsing to nothing or flipping over.
 */
export const MIN_RESIZE_FACTOR = 0.02;

const isLocked = (item: IReferenceItem) => Boolean(item.data.locked);

/** New geometry for `item` while one of its corner handles is dragged. */
export const resizeItem = (
  item: IReferenceItem,
  handle: ItemHandle,
  start: IPoint,
  current: IPoint,
  isShiftDown: boolean
): IReferenceItemPatch => {
  const dx = current.x - start.x;
  const dy = current.y - start.y;
  const min = Math.max(item.width, item.height) * MIN_RESIZE_FACTOR;
  const isSide = handle.length === 1;
  const movesX = handle.includes('e') || handle.includes('w');
  const movesY = handle.includes('n') || handle.includes('s');
  let width = movesX ? Math.max(min, handle.includes('e') ? item.width + dx : item.width - dx) : item.width;
  let height = movesY ? Math.max(min, handle.includes('s') ? item.height + dy : item.height - dy) : item.height;

  // Images resize freely like shapes; hold Shift to keep proportions. A video always keeps
  // them, since a player cannot be stretched.
  // A side handle stretches one direction only, so it never keeps proportions.
  if (!isSide && (item.type === 'video' || isShiftDown) && item.width > 0 && item.height > 0) {
    const ratio = item.width / item.height;
    if (width / height > ratio) height = width / ratio;
    else width = height * ratio;
  }
  if (item.type === 'line' || item.type === 'draw') {
    if (item.width === 0) width = 0;
    if (item.height === 0) height = 0;
  }

  return {
    id: item.id,
    x: handle.includes('w') ? item.x + item.width - width : item.x,
    y: handle.includes('n') ? item.y + item.height - height : item.y,
    width,
    height,
  };
};

/** The items of a selection that a group resize changes: locked ones stay as they are. */
export const groupResizeTargets = (selection: IReferenceItem[]): IReferenceItem[] =>
  selection.filter(item => !isLocked(item));

/** Box drawn around a group being resized, or null when nothing in it can be resized. */
export const groupResizeBox = (selection: IReferenceItem[]): IRect | null =>
  getBounds(groupResizeTargets(selection));

/**
 * How much a box grows (above 1) or shrinks (below 1) while its `handle` corner
 * is dragged from `start` to `current`, keeping its proportions. Like a single
 * image, the larger of the two directions wins; it never goes below
 * MIN_RESIZE_FACTOR, so the box cannot vanish or turn inside out.
 */
export const groupScaleFactor = (
  box: IRect,
  handle: ResizeHandle,
  start: IPoint,
  current: IPoint
): number => {
  const dx = current.x - start.x;
  const dy = current.y - start.y;
  const factors: number[] = [];
  if (box.width > 0) factors.push((handle.includes('e') ? box.width + dx : box.width - dx) / box.width);
  if (box.height > 0) factors.push((handle.includes('s') ? box.height + dy : box.height - dy) / box.height);
  if (!factors.length) return 1;
  return Math.max(MIN_RESIZE_FACTOR, ...factors);
};

/**
 * New geometry for every unlocked item of `selection` while a corner of the
 * box around them is dragged: they all scale by one factor around the opposite
 * corner, so the group keeps its layout and each item its proportions.
 * Only the box changes (as with a single item): text size, stroke width and a
 * line's or drawing's points (stored relative to its box) are left as they are.
 */
export const scaleGroup = (
  selection: IReferenceItem[],
  handle: ResizeHandle,
  start: IPoint,
  current: IPoint
): IReferenceItemPatch[] => {
  const targets = groupResizeTargets(selection);
  const box = getBounds(targets);
  if (!box) return [];
  const factor = groupScaleFactor(box, handle, start, current);
  const anchorX = handle.includes('w') ? box.x + box.width : box.x;
  const anchorY = handle.includes('n') ? box.y + box.height : box.y;
  return targets.map(item => ({
    id: item.id,
    x: anchorX + (item.x - anchorX) * factor,
    y: anchorY + (item.y - anchorY) * factor,
    width: item.width * factor,
    height: item.height * factor,
  }));
};
