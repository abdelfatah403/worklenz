import {
  IReferenceComment,
  IReferenceItem,
  IReferenceItemPatch,
  ReferenceItemType,
} from '@/types/project/reference-board.types';
import { sortForDisplay } from './board-export';
import { containsPoint } from './board-utils';

// Items a comment pin can sit on. Lines and pen strokes are left out: their
// bounding box is mostly empty space, so a pin near one is usually not "on" it.
const PIN_HOST_TYPES: ReferenceItemType[] = ['image', 'note', 'shape', 'frame', 'text'];

/** Comment id → id of the item its pin sits on. */
export type PinHosts = Map<string, string>;

/** The item each comment pin sits on: the topmost box-like item under it, if any. */
export const findPinHosts = (items: IReferenceItem[], comments: IReferenceComment[]): PinHosts => {
  const hosts: PinHosts = new Map();
  const pins = comments.filter(comment => !comment.parent_id);
  if (!pins.length) return hosts;
  // Topmost first.
  const candidates = sortForDisplay(items.filter(item => PIN_HOST_TYPES.includes(item.type))).reverse();
  for (const pin of pins) {
    const host = candidates.find(item => containsPoint(item, pin.x, pin.y));
    if (host) hosts.set(pin.id, host.id);
  }
  return hosts;
};

/**
 * Where pins go when the items they sit on are moved or resized by `patches`.
 * `items` is the board before the patches. A pin keeps its place relative to
 * its item, so it stays on the same spot of an image that is dragged or scaled.
 */
export const followHosts = (
  items: IReferenceItem[],
  patches: IReferenceItemPatch[],
  comments: IReferenceComment[],
  hosts: PinHosts
): Map<string, { x: number; y: number }> => {
  const moves = new Map<string, { x: number; y: number }>();
  if (!hosts.size) return moves;
  const before = new Map(items.map(item => [item.id, item]));
  const patchById = new Map(patches.map(patch => [patch.id, patch]));

  for (const pin of comments) {
    const hostId = hosts.get(pin.id);
    const from = hostId ? before.get(hostId) : undefined;
    const patch = hostId ? patchById.get(hostId) : undefined;
    if (pin.parent_id || !from || !patch) continue;
    const to = {
      x: patch.x ?? from.x,
      y: patch.y ?? from.y,
      width: patch.width ?? from.width,
      height: patch.height ?? from.height,
    };
    if (to.x === from.x && to.y === from.y && to.width === from.width && to.height === from.height) continue;
    const u = from.width ? (pin.x - from.x) / from.width : 0;
    const v = from.height ? (pin.y - from.y) / from.height : 0;
    moves.set(pin.id, { x: to.x + u * to.width, y: to.y + v * to.height });
  }
  return moves;
};
