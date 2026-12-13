import { afterEach, describe, expect, it, vi } from 'vitest';

import { IReferenceItem, IReferenceItemData, IReferenceLayout, IReferenceLayoutSlot } from '@/types/project/reference-board.types';
import {
  GRID_CHOICES,
  MIXED_PRESETS,
  addGridTrack,
  changeLayout,
  createLayoutItem,
  fillSlots,
  findPreset,
  gridPreset,
  layoutCells,
  layoutImageIds,
  mergeLayoutData,
  moveDivider,
  normalizeLayout,
  panSlot,
  removeGridTrack,
  slotAt,
  slotCrop,
  slotRects,
  swapSlots,
} from './board-layouts';
import { renderBoardToPng } from './board-export';
import { readManifestItems } from './board-utils';
import { itemsForTemplate, fitWithin, placeTemplateItems, selectionForTemplate } from './board-template-library';

const layoutOf = (presetKey: string, rows = 2, cols = 2, extra: Partial<IReferenceLayout> = {}): IReferenceLayout => {
  const preset = findPreset(presetKey, rows, cols);
  return { preset: preset.key, cols: [...preset.cols], rows: [...preset.rows], slots: preset.cells.map(() => ({})), gap: 0, padding: 0, radius: 0, ...extra };
};
const pic = (id: string, extra: IReferenceLayoutSlot = {}): IReferenceLayoutSlot => ({ image_id: id, ...extra });
const area = (rects: { width: number; height: number }[]) => rects.reduce((sum, rect) => sum + rect.width * rect.height, 0);

describe('layout presets and geometry', () => {
  it('every preset tiles its item exactly: no overlap, no hole, one slot per cell', () => {
    const presets = [...GRID_CHOICES.map(([rows, cols]) => gridPreset(rows, cols)), ...MIXED_PRESETS];
    expect(presets.length).toBe(GRID_CHOICES.length + 5);
    for (const preset of presets) {
      const layout = layoutOf(preset.key, preset.rows.length, preset.cols.length);
      const rects = slotRects(layout, 600, 400);
      expect(rects).toHaveLength(preset.cells.length);
      expect(area(rects)).toBeCloseTo(600 * 400, 6);
      for (const rect of rects) {
        expect(rect.x).toBeGreaterThanOrEqual(-1e-9);
        expect(rect.y).toBeGreaterThanOrEqual(-1e-9);
        expect(rect.x + rect.width).toBeLessThanOrEqual(600 + 1e-9);
        expect(rect.y + rect.height).toBeLessThanOrEqual(400 + 1e-9);
      }
      // No two slots share an inner point.
      rects.forEach((a, i) =>
        rects.slice(i + 1).forEach(b => {
          const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
          const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
          expect(overlapX > 1e-6 && overlapY > 1e-6).toBe(false);
        })
      );
    }
  });

  it('gives the expected slots for known layouts', () => {
    expect(slotRects(layoutOf('grid', 2, 2), 400, 200)).toEqual([
      { x: 0, y: 0, width: 200, height: 100 },
      { x: 200, y: 0, width: 200, height: 100 },
      { x: 0, y: 100, width: 200, height: 100 },
      { x: 200, y: 100, width: 200, height: 100 },
    ]);
    // One large picture on the left (2/3 wide, full height) and two stacked on the right.
    expect(slotRects(layoutOf('big-left-2'), 300, 200)).toEqual([
      { x: 0, y: 0, width: 200, height: 200 },
      { x: 200, y: 0, width: 100, height: 100 },
      { x: 200, y: 100, width: 100, height: 100 },
    ]);
    // Large on top (2/3 high), three below.
    const hero = slotRects(layoutOf('hero-top-3'), 300, 300);
    expect(hero[0]).toEqual({ x: 0, y: 0, width: 300, height: 200 });
    expect(hero.slice(1).map(rect => rect.width)).toEqual([100, 100, 100]);
    expect(layoutCells(layoutOf('grid', 1, 5))).toHaveLength(5);
  });

  it('applies gap and padding', () => {
    const rects = slotRects(layoutOf('grid', 1, 2, { gap: 20, padding: 10 }), 420, 120);
    expect(rects).toEqual([
      { x: 10, y: 10, width: 190, height: 100 },
      { x: 220, y: 10, width: 190, height: 100 },
    ]);
    // A spanning cell also covers the gaps between the tracks it spans.
    const spans = slotRects(layoutOf('hero-top-3', 2, 2, { gap: 30 }), 360, 330);
    expect(spans[0].width).toBe(360);
    expect(spans[1].width).toBe(100);
    // Nonsense spacing never gives a negative slot.
    for (const rect of slotRects(layoutOf('grid', 3, 3, { gap: 5000, padding: 5000 }), 300, 300)) {
      expect(rect.width).toBeGreaterThan(0);
      expect(rect.height).toBeGreaterThan(0);
    }
  });

  it('finds the slot under a point', () => {
    const layout = layoutOf('grid', 2, 2, { gap: 10 });
    expect(slotAt(layout, 410, 210, 50, 50)).toBe(0);
    expect(slotAt(layout, 410, 210, 300, 150)).toBe(3);
    expect(slotAt(layout, 410, 210, 205, 50)).toBe(-1);
  });

  it('moves a divider: the two neighbours trade size, within limits', () => {
    const layout = layoutOf('grid', 1, 3);
    const moved = moveDivider(layout, 'col', 0, 0.1);
    expect(moved.cols[0]).toBeCloseTo(1.3);
    expect(moved.cols[1]).toBeCloseTo(0.7);
    expect(moved.cols[2]).toBe(1);
    expect(moved.rows).toEqual(layout.rows);
    const squeezed = moveDivider(layout, 'col', 0, 5);
    expect(squeezed.cols[1]).toBeCloseTo(0.2);
    expect(squeezed.cols[0] + squeezed.cols[1]).toBeCloseTo(2);
    expect(moveDivider(layout, 'col', 2, 0.1)).toBe(layout);
    expect(moveDivider(layoutOf('big-left-2'), 'row', 0, -0.25).rows).toEqual([0.5, 1.5]);
  });

  it('creates a clean default layout and repairs a broken stored one (old or foreign boards)', () => {
    const item = createLayoutItem('grid', { rows: 2, cols: 3 }, { x: 0, y: 0 }, 7, { scale: 2 });
    expect(item).toMatchObject({ type: 'layout', z_index: 7, width: 360 });
    expect(item.x).toBe(-180);
    expect(item.data.layout?.slots).toHaveLength(6);
    expect(item.data.layout?.gap).toBe(4);
    expect(item.data.fill).toBeUndefined();

    expect(normalizeLayout(undefined).slots).toHaveLength(4);
    const repaired = normalizeLayout({ preset: 'unknown', cols: [1, -1], rows: [], slots: [pic('a')], gap: -3 } as unknown as IReferenceLayout);
    expect(repaired.preset).toBe('grid');
    expect(repaired.slots).toHaveLength(repaired.cols.length * repaired.rows.length);
    expect(repaired.gap).toBe(0);
    expect(normalizeLayout({ ...layoutOf('big-left-3'), slots: [pic('a')] }).slots).toEqual([pic('a'), {}, {}, {}]);
  });
});

describe('filling slots', () => {
  it('fills the next empty slots in order from the slot the files were dropped on, going round', () => {
    const layout = { ...layoutOf('grid', 2, 3), slots: [{}, pic('old'), {}, {}, pic('old2'), {}] };
    const result = fillSlots(layout, [pic('a'), pic('b'), pic('c'), pic('d'), pic('e')], 2);
    expect(result.layout.slots.map(slot => slot.image_id)).toEqual(['d', 'old', 'a', 'b', 'old2', 'c']);
    expect(result.filled).toEqual([2, 3, 5, 0]);
    // The fifth picture has no slot left: it is handed back, not dropped.
    expect(result.overflow).toEqual([pic('e')]);
    expect(layout.slots[2]).toEqual({});
  });

  it('a picture dropped on a filled slot replaces it and hands the old one back; captions stay with the slot', () => {
    const layout = { ...layoutOf('grid', 1, 2), slots: [pic('old', { caption: 'Facade', fit: 'contain' as const }), {}] };
    const result = fillSlots(layout, [pic('new')], 0, true);
    expect(result.layout.slots[0]).toEqual({ caption: 'Facade', image_id: 'new' });
    expect(result.replaced).toEqual([layout.slots[0]]);
    expect(fillSlots(layout, [pic('new')], 0).layout.slots.map(slot => slot.image_id)).toEqual(['old', 'new']);
  });

  it('swaps two slots', () => {
    const layout = { ...layoutOf('grid', 1, 3), slots: [pic('a'), {}, pic('c')] };
    expect(swapSlots(layout, 0, 2).slots.map(slot => slot.image_id)).toEqual(['c', undefined, 'a']);
    expect(swapSlots(layout, 0, 1).slots.map(slot => slot.image_id)).toEqual([undefined, 'a', 'c']);
    expect(swapSlots(layout, 1, 1)).toBe(layout);
  });

  it('lists the pictures a layout uses', () => {
    expect(layoutImageIds({ layout: { ...layoutOf('grid', 1, 3), slots: [pic('a'), {}, pic('c')] } })).toEqual(['a', 'c']);
    expect(layoutImageIds({})).toEqual([]);
  });
});

describe('changing a layout', () => {
  it('re-flows the pictures in order and hands back the ones that do not fit', () => {
    const layout = { ...layoutOf('grid', 2, 3, { gap: 12, captions: true }), slots: [pic('a'), {}, pic('b'), pic('c'), {}, pic('d')] };
    const result = changeLayout(layout, 'big-left-2');
    expect(result.layout.preset).toBe('big-left-2');
    expect(result.layout.slots.map(slot => slot.image_id)).toEqual(['a', 'b', 'c']);
    expect(result.overflow).toEqual([pic('d')]);
    // Spacing and captions are kept.
    expect(result.layout).toMatchObject({ gap: 12, captions: true, cols: [2, 1] });

    const bigger = changeLayout(result.layout, 'grid', { rows: 3, cols: 3 });
    expect(bigger.layout.slots.filter(slot => slot.image_id)).toHaveLength(3);
    expect(bigger.layout.slots).toHaveLength(9);
    expect(bigger.overflow).toEqual([]);
  });

  it('adds and removes rows and columns of a grid', () => {
    const grid = { ...layoutOf('grid', 2, 2), slots: [pic('a'), pic('b'), pic('c'), pic('d')] };
    const withRow = addGridTrack(grid, 'row', 2);
    expect(withRow.rows).toHaveLength(3);
    expect(withRow.slots.map(slot => slot.image_id)).toEqual(['a', 'b', 'c', 'd', undefined, undefined]);
    const withColumn = addGridTrack(grid, 'col', 1);
    expect(withColumn.slots.map(slot => slot.image_id)).toEqual(['a', undefined, 'b', 'c', undefined, 'd']);

    const withoutColumn = removeGridTrack(grid, 'col', 0);
    expect(withoutColumn.layout.slots.map(slot => slot.image_id)).toEqual(['b', 'd']);
    expect(withoutColumn.overflow.map(slot => slot.image_id)).toEqual(['a', 'c']);
    expect(removeGridTrack(layoutOf('grid', 1, 1), 'row', 0).layout.rows).toHaveLength(1);
    // Mixed layouts have no rows and columns to add or remove.
    const mixed = layoutOf('masonry-2');
    expect(addGridTrack(mixed, 'row', 0)).toBe(mixed);
    expect(removeGridTrack(mixed, 'col', 0).layout).toBe(mixed);
  });
});

describe('cover / contain crop', () => {
  it('cover fills the slot and crops the centre, without distortion', () => {
    // A 400x200 picture in a 100x100 slot: the middle 200x200 shows.
    expect(slotCrop(400, 200, 100, 100)).toEqual({ sx: 100, sy: 0, sw: 200, sh: 200, dx: 0, dy: 0, dw: 100, dh: 100 });
    // A tall picture in a wide slot: full width, a band from the middle.
    const tall = slotCrop(100, 400, 200, 100);
    expect(tall).toMatchObject({ sx: 0, sw: 100, sy: 175, sh: 50, dw: 200, dh: 100 });
    // Same proportions on both sides: nothing is cropped.
    expect(slotCrop(800, 600, 400, 300)).toEqual({ sx: 0, sy: 0, sw: 800, sh: 600, dx: 0, dy: 0, dw: 400, dh: 300 });
  });

  it('the focus chooses which part of a cropped picture stays', () => {
    expect(slotCrop(400, 200, 100, 100, { ox: 0 }).sx).toBe(0);
    expect(slotCrop(400, 200, 100, 100, { ox: 1 }).sx).toBe(200);
    expect(slotCrop(400, 200, 100, 100, { ox: 7 }).sx).toBe(200);
  });

  it('contain shows the whole picture centred; zoom enlarges it', () => {
    expect(slotCrop(400, 200, 100, 100, { fit: 'contain' })).toEqual({ sx: 0, sy: 0, sw: 400, sh: 200, dx: 0, dy: 25, dw: 100, dh: 50 });
    const zoomed = slotCrop(400, 200, 100, 100, { zoom: 2 });
    expect(zoomed).toMatchObject({ sw: 100, sh: 100, sx: 150, sy: 50 });
    // Drawn and source sizes always keep the picture's proportions.
    for (const crop of [slotCrop(1234, 777, 310, 205), slotCrop(640, 480, 90, 300, { fit: 'contain', zoom: 1.7 })]) {
      expect(crop.dw / crop.sw).toBeCloseTo(crop.dh / crop.sh, 9);
    }
    expect(slotCrop(0, 0, 100, 100)).toMatchObject({ dw: 100, dh: 100 });
  });

  it('dragging the picture inside its slot moves the focus, only where something is cropped', () => {
    // 400x200 in 100x100 (scale 0.5): 200 px hidden across. Dragging 50 slot units right shows more of the left.
    const moved = panSlot(pic('a'), 400, 200, 100, 100, 50, 30);
    expect(moved.ox).toBeCloseTo(0);
    expect(moved.oy).toBeUndefined();
    expect(panSlot(pic('a', { ox: 0 }), 400, 200, 100, 100, 500, 0).ox).toBe(0);
    expect(panSlot(pic('a'), 400, 200, 100, 100, -25, 0).ox).toBeCloseTo(0.75);
  });
});

describe('live merge of a layout edited by two people', () => {
  const data = (slots: IReferenceLayoutSlot[], extra: Partial<IReferenceItemData> = {}, layoutExtra: Partial<IReferenceLayout> = {}): IReferenceItemData => ({
    ...extra,
    layout: { ...layoutOf('grid', 2, 2, layoutExtra), slots },
  });

  it('keeps both when they filled different slots', () => {
    const base = data([{}, {}, {}, {}]);
    const merged = mergeLayoutData(base, data([pic('mine'), {}, {}, {}]), data([{}, {}, pic('theirs'), {}]));
    expect(merged?.layout?.slots.map(slot => slot.image_id)).toEqual(['mine', undefined, 'theirs', undefined]);
  });

  it('takes each setting from the side that changed it; the local side wins a real conflict', () => {
    const base = data([pic('a'), {}, {}, {}], { fill: '#ffffff' }, { gap: 4 });
    const local = data([pic('mine'), {}, {}, {}], { fill: '#ffffff' }, { gap: 16 });
    const remote = data([pic('theirs'), pic('b'), {}, {}], { fill: '#000000', locked: true }, { gap: 4, cols: [2, 1] });
    const merged = mergeLayoutData(base, local, remote);
    expect(merged?.layout?.slots.map(slot => slot.image_id)).toEqual(['mine', 'b', undefined, undefined]);
    expect(merged?.layout).toMatchObject({ gap: 16, cols: [2, 1] });
    expect(merged).toMatchObject({ fill: '#000000', locked: true });
  });

  it('removing a picture is a change too', () => {
    const base = data([pic('a'), pic('b'), {}, {}]);
    const merged = mergeLayoutData(base, data([{}, pic('b'), {}, {}]), data([pic('a'), pic('b'), pic('c'), {}]));
    expect(merged?.layout?.slots.map(slot => slot.image_id)).toEqual([undefined, 'b', 'c', undefined]);
  });

  it('gives up (last write wins) when one side changed the layout itself', () => {
    const base = data([{}, {}, {}, {}]);
    const other: IReferenceItemData = { layout: layoutOf('big-left-2') };
    expect(mergeLayoutData(base, data([pic('mine'), {}, {}, {}]), other)).toBeNull();
    expect(mergeLayoutData(base, other, base)).toBeNull();
    expect(mergeLayoutData({}, base, base)).toBeNull();
  });
});

describe('layout in exports', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('draws each slot picture cropped to its slot, and a dashed placeholder for an empty slot', async () => {
    const calls: { op: string; args: unknown[] }[] = [];
    const ctx = new Proxy({}, { get: (_t, prop: string) => (prop === 'measureText' ? () => ({ width: 0 }) : (...args: unknown[]) => calls.push({ op: prop, args })), set: () => true });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done => done(new Blob(['png'], { type: 'image/png' })));
    class FakePath2D {
      rect() {}
      roundRect() {}
    }
    vi.stubGlobal('Path2D', FakePath2D);
    // jsdom loads no pictures: a 400x200 one that "loads" at once.
    class FakeImage {
      naturalWidth = 400;
      naturalHeight = 200;
      onload: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', FakeImage);
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();

    const item: IReferenceItem = {
      id: 'l',
      type: 'layout',
      x: 1000,
      y: 500,
      width: 200,
      height: 100,
      z_index: 1,
      data: { fill: '#eeeeee', layout: { ...layoutOf('grid', 1, 2), slots: [pic('img-1', { ox: 0 }), {}] } },
    };
    const getImage = vi.fn(async () => new Blob(['x']));
    await renderBoardToPng([item], { getImage, textColor: '#000000', background: '#ffffff', fontFamily: 'sans-serif' });

    expect(getImage).toHaveBeenCalledTimes(1);
    expect(getImage).toHaveBeenCalledWith('img-1');
    const draws = calls.filter(call => call.op === 'drawImage');
    expect(draws).toHaveLength(1);
    // Source: the left 200x200 of the picture (focus 0); destination: the first slot, undistorted.
    expect(draws[0].args.slice(1)).toEqual([0, 0, 200, 200, 1000, 500, 100, 100]);
    // The picture is clipped to its slot; the empty slot gets a dashed outline.
    expect(calls.some(call => call.op === 'clip')).toBe(true);
    expect(calls.filter(call => call.op === 'setLineDash' && (call.args[0] as number[]).length === 2)).toHaveLength(1);
    // The background colour was filled.
    expect(calls.some(call => call.op === 'fill')).toBe(true);
  });

  it('reads a layout from a board file: slots name their image files; a missing file leaves an empty slot', () => {
    const manifest = {
      items: [
        {
          type: 'layout',
          x: 0,
          y: 0,
          width: 300,
          height: 200,
          z_index: 2,
          data: {
            fill: '#ffffff',
            layout: { ...layoutOf('grid', 1, 3), slots: [{ image: 'images/a.png', fit: 'contain', image_id: 'foreign' }, { image: 'images/missing.png', caption: 'Lobby' }, {}] },
          },
        },
        { type: 'layout', x: 0, y: 0, width: 1, height: 1, data: {} },
      ],
    };
    const items = readManifestItems(manifest, name => name === 'images/a.png');
    expect(items).toHaveLength(1);
    expect(items[0].slotImages).toEqual(['images/a.png', null, null]);
    expect(items[0].data.layout?.slots).toEqual([{ fit: 'contain' }, { caption: 'Lobby' }, {}]);
    expect(items[0].data.fill).toBe('#ffffff');
  });
});

describe('team templates (board side)', () => {
  const item = (id: string, patch: Partial<IReferenceItem> = {}): IReferenceItem => ({ id, type: 'note', x: 0, y: 0, width: 100, height: 100, z_index: 1, data: {}, ...patch });

  it('"selected items only" takes a selected frame with what is inside it', () => {
    const items = [
      item('frame', { type: 'frame', x: 0, y: 0, width: 500, height: 500, z_index: 0 }),
      item('inside', { x: 100, y: 100 }),
      item('outside', { x: 900, y: 100 }),
      item('picked', { x: 1500, y: 0 }),
    ];
    expect(selectionForTemplate(items, ['frame', 'picked']).map(i => i.id)).toEqual(['frame', 'inside', 'picked']);
    expect(selectionForTemplate(items, ['outside']).map(i => i.id)).toEqual(['outside']);
  });

  it('stores items from (0, 0), unlocked and without who added them', () => {
    const stored = itemsForTemplate([
      item('a', { x: 300, y: 200, z_index: 5, data: { text: 'A', locked: true }, created_by: 'u1', created_by_name: 'Mona' }),
      item('b', { x: 500, y: 600, z_index: 9 }),
    ]);
    expect(stored.map(({ x, y, z_index }) => [x, y, z_index])).toEqual([[0, 0, 0], [200, 400, 4]]);
    expect(stored[0].data.locked).toBeUndefined();
    expect(stored[0]).not.toHaveProperty('created_by_name');
    expect(itemsForTemplate([])).toEqual([]);
  });

  it('places a template in the middle of the view with new ids, above the board, frames behind', () => {
    const template = [
      item('t-frame', { type: 'frame', x: 0, y: 0, width: 400, height: 200, z_index: 0 }),
      item('t-note', { x: 50, y: 50, z_index: 2 }),
      item('t-image', { type: 'image', x: 200, y: 50, z_index: 1, data: { image_id: 'copy-1' } }),
    ];
    const placed = placeTemplateItems(template, { x: 1000, y: 1000 }, { min: -3, max: 40 });
    expect(placed.map(i => i.id).some(id => id.startsWith('t-'))).toBe(false);
    expect(new Set(placed.map(i => i.id)).size).toBe(3);
    const frame = placed.find(i => i.type === 'frame') as IReferenceItem;
    expect([frame.x, frame.y]).toEqual([800, 900]);
    expect(frame.z_index).toBeLessThan(-3);
    const others = placed.filter(i => i.type !== 'frame');
    // Their own order is kept (image under note), all above what was on the board.
    expect(others.map(i => i.type)).toEqual(['image', 'note']);
    expect(others.map(i => i.z_index)).toEqual([41, 42]);
    expect(others[0].data.image_id).toBe('copy-1');
    expect(placeTemplateItems([], { x: 0, y: 0 }, { min: 0, max: 0 })).toEqual([]);
  });

  it('scales a thumbnail down, never up', () => {
    expect(fitWithin(4000, 2000, 480)).toEqual({ width: 480, height: 240 });
    expect(fitWithin(200, 100, 480)).toEqual({ width: 200, height: 100 });
  });
});
