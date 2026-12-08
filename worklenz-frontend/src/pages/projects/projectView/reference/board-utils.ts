import { unzipSync, strFromU8 } from 'fflate';

import {
  IBoardView,
  IReferenceItem,
  IReferenceItemData,
  ReferenceItemType,
} from '@/types/project/reference-board.types';

export interface IRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const MIN_SCALE = 0.005;
export const MAX_SCALE = 8;
export const NOTE_COLORS = ['#fff59d', '#ffcc80', '#f8bbd0', '#b3e5fc', '#c8e6c9', '#e1bee7'];
export const STROKE_COLORS = ['#1a1a1a', '#e53935', '#fb8c00', '#43a047', '#1e88e5', '#8e24aa', '#ffffff'];
export const FILL_COLORS = ['#ffffff', '#d9d1c9', '#f5f5f5', ...NOTE_COLORS];

const ITEM_TYPES: ReferenceItemType[] = ['image', 'text', 'note', 'shape', 'frame', 'line', 'draw'];
const MAX_IMAGE_SIDE = 4096;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

export const newId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () =>
        Math.floor(Math.random() * 16).toString(16)
      );

export const clampScale = (scale: number): number => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));

export const screenToWorld = (view: IBoardView, sx: number, sy: number) => ({
  x: (sx - view.x) / view.scale,
  y: (sy - view.y) / view.scale,
});

export const normalizeRect = (ax: number, ay: number, bx: number, by: number): IRect => ({
  x: Math.min(ax, bx),
  y: Math.min(ay, by),
  width: Math.abs(bx - ax),
  height: Math.abs(by - ay),
});

export const rectsIntersect = (a: IRect, b: IRect): boolean =>
  a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y;

export const containsPoint = (rect: IRect, x: number, y: number): boolean =>
  x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height;

export const getBounds = (rects: IRect[]): IRect | null => {
  if (!rects.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width);
    maxY = Math.max(maxY, r.y + r.height);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
};

/** View that shows `bounds` centered in a viewport of the given size. */
export const fitView = (bounds: IRect | null, width: number, height: number): IBoardView => {
  if (!bounds || !width || !height) return { x: 0, y: 0, scale: 1 };
  const padding = 48;
  const scale = clampScale(
    Math.min(
      (width - padding * 2) / Math.max(bounds.width, 1),
      (height - padding * 2) / Math.max(bounds.height, 1),
      1
    )
  );
  return {
    scale,
    x: width / 2 - (bounds.x + bounds.width / 2) * scale,
    y: height / 2 - (bounds.y + bounds.height / 2) * scale,
  };
};

/** Zooms by `factor` keeping the screen point (sx, sy) fixed. */
export const zoomAt = (view: IBoardView, factor: number, sx: number, sy: number): IBoardView => {
  const scale = clampScale(view.scale * factor);
  const ratio = scale / view.scale;
  return { scale, x: sx - (sx - view.x) * ratio, y: sy - (sy - view.y) * ratio };
};

/** Builds a line/draw item from world-space points (points are stored normalized to the box). */
export const pathItemFromPoints = (
  type: 'line' | 'draw',
  points: number[][],
  data: IReferenceItemData,
  zIndex: number
): IReferenceItem => {
  const xs = points.map(p => p[0]);
  const ys = points.map(p => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  const width = Math.max(...xs) - x;
  const height = Math.max(...ys) - y;
  return {
    id: newId(),
    type,
    x,
    y,
    width,
    height,
    z_index: zIndex,
    data: {
      ...data,
      points: points.map(p => [
        width > 0 ? (p[0] - x) / width : 0.5,
        height > 0 ? (p[1] - y) / height : 0.5,
      ]),
    },
  };
};

export const pathFromPoints = (points: number[][], width: number, height: number): string =>
  points
    .map((p, i) => `${i ? 'L' : 'M'}${(p[0] * width).toFixed(2)} ${(p[1] * height).toFixed(2)}`)
    .join(' ');

const loadImage = (blob: Blob): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Invalid image'));
    };
    img.src = url;
  });

/**
 * Reads an image's size and, when it is very large, re-encodes it as a
 * smaller JPEG so boards with many images stay responsive.
 */
export const prepareImage = async (
  blob: Blob
): Promise<{ blob: Blob; width: number; height: number }> => {
  const img = await loadImage(blob);
  const { naturalWidth: width, naturalHeight: height } = img;
  const longest = Math.max(width, height);
  if (longest <= MAX_IMAGE_SIDE && blob.size <= MAX_IMAGE_BYTES) return { blob, width, height };
  if (blob.type === 'image/gif') return { blob, width, height };

  const ratio = Math.min(1, MAX_IMAGE_SIDE / longest);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext('2d');
  if (!ctx) return { blob, width, height };
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const resized = await new Promise<Blob | null>(resolve =>
    canvas.toBlob(resolve, 'image/jpeg', 0.9)
  );
  return { blob: resized ?? blob, width, height };
};

export interface IBoardArchiveItem extends Omit<IReferenceItem, 'id'> {
  /** Path of the image file inside the archive (image items only). */
  image?: string;
}

export interface IBoardArchive {
  items: IBoardArchiveItem[];
  files: Record<string, Uint8Array>;
}

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/**
 * Reads a board archive (.zip with a `board.json` manifest and image files).
 * Throws when the archive is not a valid board export.
 */
export const parseBoardArchive = (buffer: ArrayBuffer): IBoardArchive => {
  const files = unzipSync(new Uint8Array(buffer));
  const manifest = files['board.json'];
  if (!manifest) throw new Error('board.json missing');

  const parsed: unknown = JSON.parse(strFromU8(manifest));
  const rawItems = (parsed as { items?: unknown })?.items;
  if (!Array.isArray(rawItems)) throw new Error('Invalid board.json');

  const items: IBoardArchiveItem[] = [];
  rawItems.forEach((raw: Record<string, unknown>, index: number) => {
    if (!raw || !ITEM_TYPES.includes(raw.type as ReferenceItemType)) return;
    if (![raw.x, raw.y, raw.width, raw.height].every(isNumber)) return;
    const item: IBoardArchiveItem = {
      type: raw.type as ReferenceItemType,
      x: raw.x as number,
      y: raw.y as number,
      width: raw.width as number,
      height: raw.height as number,
      z_index: isNumber(raw.z_index) ? raw.z_index : index,
      data: raw.data && typeof raw.data === 'object' ? (raw.data as IReferenceItemData) : {},
    };
    if (item.type === 'image') {
      if (typeof raw.image !== 'string' || !files[raw.image]) return;
      item.image = raw.image;
    }
    items.push(item);
  });

  return { items, files };
};

export const mimeFromName = (name: string): string => {
  const ext = name.split('.').pop()?.toLowerCase();
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  return 'image/jpeg';
};
