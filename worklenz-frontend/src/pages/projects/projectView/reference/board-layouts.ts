import {
  IReferenceItem,
  IReferenceItemData,
  IReferenceLayout,
  IReferenceLayoutSlot,
} from '@/types/project/reference-board.types';
import { IRect, newId } from './board-utils';

/**
 * Image layouts for the reference board: ready-made grids of cells ("slots") that pictures are
 * put into. A layout is one board item (type `layout`); its grid and what each cell holds live in
 * `data.layout`. Every layout is a set of column and row tracks (proportions) and cells that span
 * them, so equal grids and mixed layouts share the same geometry, divider drag and export.
 */

/** A cell as [column, row, column span, row span]. */
export type LayoutCell = [number, number, number, number];

export interface ILayoutPreset {
  key: string;
  cols: number[];
  rows: number[];
  cells: LayoutCell[];
  /** Width / height of a new layout of this kind. */
  aspect: number;
}

export const GRID_PRESET = 'grid';
export const MAX_GRID_TRACKS = 8;
/** Smallest share of two neighbouring tracks one of them can be dragged down to. */
export const MIN_TRACK_SHARE = 0.1;
export const MAX_SLOT_ZOOM = 5;

/** Mixed layouts (the equal grids are built by `gridPreset`). */
export const MIXED_PRESETS: ILayoutPreset[] = [
  { key: 'big-left-2', cols: [2, 1], rows: [1, 1], cells: [[0, 0, 1, 2], [1, 0, 1, 1], [1, 1, 1, 1]], aspect: 3 / 2 },
  { key: 'big-left-3', cols: [2, 1], rows: [1, 1, 1], cells: [[0, 0, 1, 3], [1, 0, 1, 1], [1, 1, 1, 1], [1, 2, 1, 1]], aspect: 3 / 2 },
  {
    key: 'two-big-three-strip',
    cols: [1, 1, 1, 1, 1, 1],
    rows: [2, 1],
    cells: [[0, 0, 3, 1], [3, 0, 3, 1], [0, 1, 2, 1], [2, 1, 2, 1], [4, 1, 2, 1]],
    aspect: 4 / 3,
  },
  { key: 'hero-top-3', cols: [1, 1, 1], rows: [2, 1], cells: [[0, 0, 3, 1], [0, 1, 1, 1], [1, 1, 1, 1], [2, 1, 1, 1]], aspect: 4 / 3 },
  { key: 'masonry-2', cols: [1, 1], rows: [1, 1, 1, 1, 1], cells: [[0, 0, 1, 3], [1, 0, 1, 2], [0, 3, 1, 2], [1, 2, 1, 3]], aspect: 4 / 5 },
];

/** The equal grids offered in the picker, as [rows, columns]; the last two are film strips. */
export const GRID_CHOICES: [number, number][] = [
  [1, 2],
  [2, 1],
  [2, 2],
  [2, 3],
  [3, 2],
  [3, 3],
  [4, 4],
  [1, 4],
  [1, 5],
];

const clampTracks = (count: number) => Math.max(1, Math.min(MAX_GRID_TRACKS, Math.round(count) || 1));

export const gridPreset = (rows: number, cols: number): ILayoutPreset => {
  const r = clampTracks(rows);
  const c = clampTracks(cols);
  const cells: LayoutCell[] = [];
  for (let row = 0; row < r; row += 1) for (let col = 0; col < c; col += 1) cells.push([col, row, 1, 1]);
  return { key: GRID_PRESET, cols: Array(c).fill(1), rows: Array(r).fill(1), cells, aspect: Math.max(0.4, Math.min(4, (c * 4) / (r * 3))) };
};

export const findPreset = (key: string, rows = 2, cols = 2): ILayoutPreset =>
  MIXED_PRESETS.find(preset => preset.key === key) ?? gridPreset(rows, cols);

const positive = (values: unknown, fallback: number[]): number[] =>
  Array.isArray(values) && values.length && values.every(v => typeof v === 'number' && Number.isFinite(v) && v > 0)
    ? (values as number[])
    : fallback;

/**
 * A layout as stored, made safe to draw: unknown presets fall back to a grid, tracks are positive
 * and there is exactly one slot per cell. Items saved by an older or other client never break the board.
 */
export const normalizeLayout = (raw: IReferenceLayout | undefined): IReferenceLayout => {
  const source = raw ?? ({} as Partial<IReferenceLayout>);
  const mixed = MIXED_PRESETS.find(preset => preset.key === source.preset);
  const base = mixed ?? gridPreset(positive(source.rows, [1, 1]).length, positive(source.cols, [1, 1]).length);
  const cols = positive(source.cols, base.cols).length === base.cols.length ? positive(source.cols, base.cols) : base.cols;
  const rows = positive(source.rows, base.rows).length === base.rows.length ? positive(source.rows, base.rows) : base.rows;
  const stored = Array.isArray(source.slots) ? source.slots : [];
  const slots = base.cells.map((_, index) => (stored[index] && typeof stored[index] === 'object' ? stored[index] : {}));
  const size = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0);
  return {
    preset: base.key,
    cols,
    rows,
    slots,
    gap: size(source.gap),
    padding: size(source.padding),
    radius: size(source.radius),
    ...(source.captions ? { captions: true } : {}),
  };
};

/** The cells of a layout, in reading order (one per slot). */
export const layoutCells = (layout: IReferenceLayout): LayoutCell[] =>
  findPreset(layout.preset, layout.rows.length, layout.cols.length).cells;

/** Start and size of every track along one side of `length`, after padding and gaps. */
export const trackSpans = (tracks: number[], length: number, gap: number, padding: number): { start: number; size: number }[] => {
  const inner = Math.max(0, length - padding * 2 - gap * (tracks.length - 1));
  const total = tracks.reduce((sum, track) => sum + track, 0) || 1;
  let at = padding;
  return tracks.map(track => {
    const size = (inner * track) / total;
    const span = { start: at, size };
    at += size + gap;
    return span;
  });
};

/** Where each slot sits inside a layout item of the given size (relative to the item's corner). */
export const slotRects = (layout: IReferenceLayout, width: number, height: number): IRect[] => {
  // A gap or padding larger than the item can hold is cut down, so slots never get a negative size.
  const maxGap = (side: number, count: number) => (count > 1 ? (side * 0.3) / (count - 1) : 0);
  const padding = Math.min(layout.padding, Math.min(width, height) * 0.2);
  const gapX = Math.min(layout.gap, maxGap(width, layout.cols.length));
  const gapY = Math.min(layout.gap, maxGap(height, layout.rows.length));
  const cols = trackSpans(layout.cols, width, gapX, padding);
  const rows = trackSpans(layout.rows, height, gapY, padding);
  return layoutCells(layout).map(([c, r, cs, rs]) => {
    const lastCol = cols[Math.min(cols.length - 1, c + cs - 1)];
    const lastRow = rows[Math.min(rows.length - 1, r + rs - 1)];
    return {
      x: cols[c].start,
      y: rows[r].start,
      width: lastCol.start + lastCol.size - cols[c].start,
      height: lastRow.start + lastRow.size - rows[r].start,
    };
  });
};

export const isSlotFilled = (slot: IReferenceLayoutSlot | undefined): boolean => Boolean(slot?.image_id);

/** Index of the slot under a point given relative to the item's corner, or -1. */
export const slotAt = (layout: IReferenceLayout, width: number, height: number, x: number, y: number): number =>
  slotRects(layout, width, height).findIndex(
    rect => x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height
  );

export interface ILayoutDefaults {
  /** Board zoom: sizes are chosen to look the same on screen at any zoom. */
  scale: number;
}

/** A new, empty layout item of the given kind around `center`. */
export const createLayoutItem = (
  presetKey: string,
  grid: { rows: number; cols: number },
  center: { x: number; y: number },
  zIndex: number,
  { scale }: ILayoutDefaults
): IReferenceItem => {
  const preset = findPreset(presetKey, grid.rows, grid.cols);
  const width = 720 / scale;
  const height = width / preset.aspect;
  return {
    id: newId(),
    type: 'layout',
    x: center.x - width / 2,
    y: center.y - height / 2,
    width,
    height,
    z_index: zIndex,
    data: {
      layout: {
        preset: preset.key,
        cols: [...preset.cols],
        rows: [...preset.rows],
        slots: preset.cells.map(() => ({})),
        gap: 8 / scale,
        padding: 8 / scale,
        radius: 6 / scale,
      },
    },
  };
};

/**
 * Puts pictures into the next empty slots, in reading order, starting at `startIndex` (the slot
 * they were dropped on) and going round to the first slots. With `replaceFirst` the start slot is
 * taken even when it is filled (a picture dropped on a picture). What does not fit comes back in `overflow`.
 */
export const fillSlots = (
  layout: IReferenceLayout,
  fills: IReferenceLayoutSlot[],
  startIndex = 0,
  replaceFirst = false
): { layout: IReferenceLayout; overflow: IReferenceLayoutSlot[]; filled: number[]; replaced: IReferenceLayoutSlot[] } => {
  const slots = [...layout.slots];
  const count = slots.length;
  const queue = [...fills];
  const filled: number[] = [];
  const replaced: IReferenceLayoutSlot[] = [];
  const start = Math.max(0, Math.min(count - 1, startIndex));
  for (let step = 0; step < count && queue.length; step += 1) {
    const index = (start + step) % count;
    const isTaken = isSlotFilled(slots[index]);
    if (isTaken && !(replaceFirst && step === 0)) continue;
    if (isTaken) replaced.push(slots[index]);
    // The slot keeps its caption; the picture brings its own fit and position.
    slots[index] = { ...(slots[index].caption ? { caption: slots[index].caption } : {}), ...queue.shift() };
    filled.push(index);
  }
  return { layout: { ...layout, slots }, overflow: queue, filled, replaced };
};

/** A slot without its picture (its caption stays). */
export const emptiedSlot = (slot: IReferenceLayoutSlot): IReferenceLayoutSlot => (slot.caption ? { caption: slot.caption } : {});

export const setSlot = (layout: IReferenceLayout, index: number, slot: IReferenceLayoutSlot): IReferenceLayout => ({
  ...layout,
  slots: layout.slots.map((existing, position) => (position === index ? slot : existing)),
});

/** Exchanges what two slots hold (a picture dragged onto another slot). */
export const swapSlots = (layout: IReferenceLayout, a: number, b: number): IReferenceLayout => {
  if (a === b || !layout.slots[a] || !layout.slots[b]) return layout;
  const slots = [...layout.slots];
  [slots[a], slots[b]] = [slots[b], slots[a]];
  return { ...layout, slots };
};

/**
 * The same pictures in another layout, in order. Pictures the new layout has no room for are
 * returned in `overflow` (the board puts them next to the layout as ordinary images: none is lost).
 */
export const changeLayout = (
  layout: IReferenceLayout,
  presetKey: string,
  grid: { rows: number; cols: number } = { rows: 2, cols: 2 }
): { layout: IReferenceLayout; overflow: IReferenceLayoutSlot[] } => {
  const preset = findPreset(presetKey, grid.rows, grid.cols);
  const pictures = layout.slots.filter(isSlotFilled);
  const slots: IReferenceLayoutSlot[] = preset.cells.map((_, index) => pictures[index] ?? {});
  return {
    layout: { ...layout, preset: preset.key, cols: [...preset.cols], rows: [...preset.rows], slots },
    overflow: pictures.slice(preset.cells.length),
  };
};

/** Adds an empty row or column to an equal grid at `index` (0 = before the first). Other layouts are returned as they are. */
export const addGridTrack = (layout: IReferenceLayout, axis: 'row' | 'col', index: number): IReferenceLayout => {
  if (layout.preset !== GRID_PRESET) return layout;
  const rows = layout.rows.length;
  const cols = layout.cols.length;
  if ((axis === 'row' ? rows : cols) >= MAX_GRID_TRACKS) return layout;
  const at = Math.max(0, Math.min(axis === 'row' ? rows : cols, index));
  const average = (tracks: number[]) => tracks.reduce((sum, track) => sum + track, 0) / tracks.length;
  const grid: IReferenceLayoutSlot[][] = Array.from({ length: rows }, (_, r) => layout.slots.slice(r * cols, (r + 1) * cols));
  if (axis === 'row') {
    grid.splice(at, 0, Array.from({ length: cols }, () => ({})));
    const nextRows = [...layout.rows];
    nextRows.splice(at, 0, average(layout.rows));
    return { ...layout, rows: nextRows, slots: grid.flat() };
  }
  grid.forEach(row => row.splice(at, 0, {}));
  const nextCols = [...layout.cols];
  nextCols.splice(at, 0, average(layout.cols));
  return { ...layout, cols: nextCols, slots: grid.flat() };
};

/** Removes a row or column of an equal grid; the pictures it held come back in `overflow`. */
export const removeGridTrack = (
  layout: IReferenceLayout,
  axis: 'row' | 'col',
  index: number
): { layout: IReferenceLayout; overflow: IReferenceLayoutSlot[] } => {
  const rows = layout.rows.length;
  const cols = layout.cols.length;
  const count = axis === 'row' ? rows : cols;
  if (layout.preset !== GRID_PRESET || count <= 1 || index < 0 || index >= count) return { layout, overflow: [] };
  const overflow: IReferenceLayoutSlot[] = [];
  const slots = layout.slots.filter((slot, position) => {
    const isRemoved = axis === 'row' ? Math.floor(position / cols) === index : position % cols === index;
    if (isRemoved && isSlotFilled(slot)) overflow.push(slot);
    return !isRemoved;
  });
  return {
    layout: {
      ...layout,
      rows: axis === 'row' ? layout.rows.filter((_, i) => i !== index) : layout.rows,
      cols: axis === 'col' ? layout.cols.filter((_, i) => i !== index) : layout.cols,
      slots,
    },
    overflow,
  };
};

/**
 * Moves the divider after track `index` by `delta` (a share of the item's side, positive = towards
 * the end): the two tracks next to it trade size, the others keep theirs.
 */
export const moveDivider = (layout: IReferenceLayout, axis: 'row' | 'col', index: number, delta: number): IReferenceLayout => {
  const tracks = axis === 'row' ? layout.rows : layout.cols;
  if (index < 0 || index >= tracks.length - 1 || !Number.isFinite(delta)) return layout;
  const total = tracks.reduce((sum, track) => sum + track, 0);
  const pair = tracks[index] + tracks[index + 1];
  const min = pair * MIN_TRACK_SHARE;
  const first = Math.max(min, Math.min(pair - min, tracks[index] + delta * total));
  const next = [...tracks];
  next[index] = first;
  next[index + 1] = pair - first;
  return axis === 'row' ? { ...layout, rows: next } : { ...layout, cols: next };
};

export interface ISlotCrop {
  /** Part of the picture that shows (in the picture's own pixels). */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  /** Where it is drawn inside the slot (slot units). */
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

const clamp01 = (value: number | undefined, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : fallback;

/**
 * How a picture of `imageWidth` x `imageHeight` shows in a slot, never distorted. "cover" fills
 * the slot and crops what sticks out (`ox` / `oy` choose which part stays); "contain" shows the
 * whole picture, centred. `zoom` enlarges it further. The board and the PNG export both draw from this.
 */
export const slotCrop = (
  imageWidth: number,
  imageHeight: number,
  slotWidth: number,
  slotHeight: number,
  slot: Pick<IReferenceLayoutSlot, 'fit' | 'ox' | 'oy' | 'zoom'> = {}
): ISlotCrop => {
  if (!(imageWidth > 0) || !(imageHeight > 0) || !(slotWidth > 0) || !(slotHeight > 0)) {
    return { sx: 0, sy: 0, sw: Math.max(0, imageWidth), sh: Math.max(0, imageHeight), dx: 0, dy: 0, dw: Math.max(0, slotWidth), dh: Math.max(0, slotHeight) };
  }
  const zoom = Math.max(1, Math.min(MAX_SLOT_ZOOM, slot.zoom ?? 1));
  const fitScale = slot.fit === 'contain'
    ? Math.min(slotWidth / imageWidth, slotHeight / imageHeight)
    : Math.max(slotWidth / imageWidth, slotHeight / imageHeight);
  const scale = fitScale * zoom;
  const axis = (image: number, box: number, focus: number) => {
    const drawn = image * scale;
    // Rounding must not turn an exact fit into a one-pixel crop.
    if (drawn <= box * (1 + 1e-9)) return { s: 0, sSize: image, d: (box - drawn) / 2, dSize: drawn };
    const visible = box / scale;
    return { s: (image - visible) * focus, sSize: visible, d: 0, dSize: box };
  };
  const horizontal = axis(imageWidth, slotWidth, clamp01(slot.ox, 0.5));
  const vertical = axis(imageHeight, slotHeight, clamp01(slot.oy, 0.5));
  return {
    sx: horizontal.s,
    sy: vertical.s,
    sw: horizontal.sSize,
    sh: vertical.sSize,
    dx: horizontal.d,
    dy: vertical.d,
    dw: horizontal.dSize,
    dh: vertical.dSize,
  };
};

/**
 * The slot's focus after the picture was dragged by (`dx`, `dy`) slot units inside it: dragging
 * right shows more of the picture's left side. Directions with nothing cropped do not move.
 */
export const panSlot = (
  slot: IReferenceLayoutSlot,
  imageWidth: number,
  imageHeight: number,
  slotWidth: number,
  slotHeight: number,
  dx: number,
  dy: number
): IReferenceLayoutSlot => {
  const crop = slotCrop(imageWidth, imageHeight, slotWidth, slotHeight, slot);
  const scale = crop.dw / crop.sw;
  const hiddenX = imageWidth - crop.sw;
  const hiddenY = imageHeight - crop.sh;
  return {
    ...slot,
    ox: hiddenX > 0 ? clamp01(clamp01(slot.ox, 0.5) - dx / scale / hiddenX, 0.5) : slot.ox,
    oy: hiddenY > 0 ? clamp01(clamp01(slot.oy, 0.5) - dy / scale / hiddenY, 0.5) : slot.oy,
  };
};

/** Ids of the stored pictures a layout item uses. */
export const layoutImageIds = (data: IReferenceItemData): string[] =>
  (data.layout?.slots ?? []).map(slot => slot?.image_id).filter((id): id is string => typeof id === 'string' && id.length > 0);

const sameSlot = (a: IReferenceLayoutSlot | undefined, b: IReferenceLayoutSlot | undefined) =>
  JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});

const sameShape = (a: IReferenceLayout, b: IReferenceLayout) =>
  a.preset === b.preset && a.slots.length === b.slots.length && a.cols.length === b.cols.length && a.rows.length === b.rows.length;

/**
 * Three-way merge of a layout edited here (`local`) and saved by somebody else (`remote`), both
 * starting from `base`: each slot, and each setting, takes the side that changed it; when both
 * changed the same one the local change wins (its save is the later write). So two people can fill
 * different slots of one layout at the same time. Returns null when the two no longer have the
 * same grid (one of them changed the layout itself): then the whole item is last-write-wins.
 */
export const mergeLayoutData = (
  base: IReferenceItemData,
  local: IReferenceItemData,
  remote: IReferenceItemData
): IReferenceItemData | null => {
  if (!base.layout || !local.layout || !remote.layout) return null;
  if (!sameShape(base.layout, local.layout) || !sameShape(base.layout, remote.layout)) return null;
  const baseLayout = base.layout;
  const localLayout = local.layout;
  const remoteLayout = remote.layout;
  const pick = <T,>(b: T, l: T, r: T): T => (JSON.stringify(l) !== JSON.stringify(b) ? l : r);
  const layout: IReferenceLayout = {
    ...remoteLayout,
    cols: pick(baseLayout.cols, localLayout.cols, remoteLayout.cols),
    rows: pick(baseLayout.rows, localLayout.rows, remoteLayout.rows),
    gap: pick(baseLayout.gap, localLayout.gap, remoteLayout.gap),
    padding: pick(baseLayout.padding, localLayout.padding, remoteLayout.padding),
    radius: pick(baseLayout.radius, localLayout.radius, remoteLayout.radius),
    slots: baseLayout.slots.map((slot, index) =>
      sameSlot(localLayout.slots[index], slot) ? remoteLayout.slots[index] : localLayout.slots[index]
    ),
  };
  const captions = pick(baseLayout.captions, localLayout.captions, remoteLayout.captions);
  if (captions) layout.captions = true;
  else delete layout.captions;

  // The item's other settings (background, border, lock): the side that changed each one.
  const merged: Record<string, unknown> = { ...remote };
  const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)]);
  keys.delete('layout');
  const read = (data: IReferenceItemData, key: string) => (data as Record<string, unknown>)[key];
  keys.forEach(key => {
    const value = pick(read(base, key), read(local, key), read(remote, key));
    if (value === undefined) delete merged[key];
    else merged[key] = value;
  });
  return { ...(merged as IReferenceItemData), layout };
};
