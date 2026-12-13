import { IReferenceItem } from '@/types/project/reference-board.types';
import { containsPoint, getBounds, newId } from './board-utils';

/**
 * Team templates of the reference board: a board, or a part of it, saved for reuse.
 * Pure helpers for choosing what is saved and for placing a template on a board.
 */

/** Longest side of a template's thumbnail, and the size it must stay under (the server's limit is 400 KB). */
export const THUMBNAIL_MAX_SIDE = 480;
export const THUMBNAIL_MAX_BYTES = 350 * 1024;
export const TEMPLATE_NAME_MAX = 120;
export const TEMPLATE_DESCRIPTION_MAX = 1000;

/**
 * What "selected items only" saves: the selected items, plus everything that sits inside a
 * selected frame (a frame is saved with its content, as it is moved with it).
 */
export const selectionForTemplate = (items: IReferenceItem[], selectedIds: string[]): IReferenceItem[] => {
  const picked = new Set(selectedIds);
  const frames = items.filter(item => item.type === 'frame' && picked.has(item.id));
  for (const frame of frames) {
    for (const item of items) {
      if (containsPoint(frame, item.x + item.width / 2, item.y + item.height / 2)) picked.add(item.id);
    }
  }
  return items.filter(item => picked.has(item.id));
};

/** The items as a template stores them: placed from (0, 0), in drawing order, without who added them. */
export const itemsForTemplate = (items: IReferenceItem[]): IReferenceItem[] => {
  const bounds = getBounds(items);
  if (!bounds) return [];
  const minZ = Math.min(...items.map(item => item.z_index));
  return items.map(({ id, type, x, y, width, height, z_index, data }) => ({
    id,
    type,
    x: x - bounds.x,
    y: y - bounds.y,
    width,
    height,
    z_index: z_index - minZ,
    data: { ...data, locked: undefined },
  }));
};

/**
 * A template's items as new items of a board: new ids, centred on `center`, and stacked from
 * `zBase` up in their own order, except frames, which go behind what is already there (`zFloor`).
 */
export const placeTemplateItems = (
  items: IReferenceItem[],
  center: { x: number; y: number },
  z: { min: number; max: number }
): IReferenceItem[] => {
  const bounds = getBounds(items);
  if (!bounds) return [];
  const dx = center.x - (bounds.x + bounds.width / 2);
  const dy = center.y - (bounds.y + bounds.height / 2);
  const ordered = [...items].sort((a, b) => a.z_index - b.z_index);
  const frames = ordered.filter(item => item.type === 'frame');
  let above = z.max;
  let below = z.min - frames.length - 1;
  return ordered.map(({ type, x, y, width, height, data }) => ({
    id: newId(),
    type,
    x: x + dx,
    y: y + dy,
    width,
    height,
    z_index: type === 'frame' ? (below += 1) : (above += 1),
    data,
  }));
};

const blobToDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the picture'));
    reader.readAsDataURL(blob);
  });

/** Size of a picture scaled down so its longest side is at most `maxSide` (never enlarged). */
export const fitWithin = (width: number, height: number, maxSide: number): { width: number; height: number } => {
  const ratio = Math.min(1, maxSide / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)) };
};

/**
 * A small JPEG of a board picture, as a `data:` URL, for a template's thumbnail. Returns
 * undefined when the browser cannot make one: the template is then saved without a thumbnail.
 */
export const makeThumbnail = async (picture: Blob, background: string): Promise<string | undefined> => {
  try {
    const bitmap = await createImageBitmap(picture);
    let side = THUMBNAIL_MAX_SIDE;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const size = fitWithin(bitmap.width, bitmap.height, side);
      const canvas = document.createElement('canvas');
      canvas.width = size.width;
      canvas.height = size.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return undefined;
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, size.width, size.height);
      ctx.drawImage(bitmap, 0, 0, size.width, size.height);
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
      if (!blob) return undefined;
      if (blob.size <= THUMBNAIL_MAX_BYTES) return await blobToDataUrl(blob);
      side = Math.round(side * 0.7);
    }
    return undefined;
  } catch {
    return undefined;
  }
};
