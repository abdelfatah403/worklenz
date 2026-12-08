import { describe, expect, it } from 'vitest';

import { IReferenceComment, IReferenceItem, ReferenceItemType } from '@/types/project/reference-board.types';
import { findPinHosts, followHosts } from './board-pins';

const item = (
  id: string,
  type: ReferenceItemType,
  x: number,
  y: number,
  width: number,
  height: number,
  zIndex = 1
): IReferenceItem => ({ id, type, x, y, width, height, z_index: zIndex, data: {} });

const pin = (id: string, x: number, y: number, parentId: string | null = null): IReferenceComment => ({
  id,
  parent_id: parentId,
  x,
  y,
  body: 'note',
  is_resolved: false,
  created_by: 'u1',
  created_at: '',
  updated_at: '',
  author_name: 'Omar',
  author_avatar: null,
});

describe('findPinHosts', () => {
  it('pairs a pin with the image it sits on', () => {
    const hosts = findPinHosts([item('img', 'image', 0, 0, 200, 100)], [pin('c1', 50, 50), pin('c2', 500, 500)]);
    expect(hosts.get('c1')).toBe('img');
    expect(hosts.has('c2')).toBe(false);
  });

  it('picks the topmost item, and an image over the frame it lies on', () => {
    const items = [
      item('top', 'image', 0, 0, 100, 100, 5),
      item('below', 'image', 0, 0, 300, 300, 2),
      // A frame is always drawn behind, whatever its z-index.
      item('frame', 'frame', -50, -50, 600, 600, 99),
    ];
    const hosts = findPinHosts(items, [pin('c1', 50, 50), pin('c2', 200, 200), pin('c3', 400, 400)]);
    expect(hosts.get('c1')).toBe('top');
    expect(hosts.get('c2')).toBe('below');
    expect(hosts.get('c3')).toBe('frame');
  });

  it('ignores lines, pen strokes and replies', () => {
    const items = [item('stroke', 'draw', 0, 0, 300, 300), item('line', 'line', 0, 0, 300, 300)];
    expect(findPinHosts(items, [pin('c1', 50, 50)]).size).toBe(0);
    expect(findPinHosts([item('img', 'image', 0, 0, 100, 100)], [pin('r1', 50, 50, 'c1')]).size).toBe(0);
  });
});

describe('followHosts', () => {
  const items = [item('img', 'image', 100, 100, 200, 100), item('other', 'image', 600, 100, 200, 100)];
  const comments = [pin('c1', 150, 125), pin('c2', 650, 150), pin('c3', 900, 900)];
  const hosts = findPinHosts(items, comments);

  it('moves a pin by the same distance as its image', () => {
    const moves = followHosts(items, [{ id: 'img', x: 130, y: 80 }], comments, hosts);
    expect([...moves.keys()]).toEqual(['c1']);
    expect(moves.get('c1')).toEqual({ x: 180, y: 105 });
  });

  it('keeps the pin on the same spot of an image that is resized', () => {
    const moves = followHosts(items, [{ id: 'img', x: 100, y: 100, width: 400, height: 200 }], comments, hosts);
    // A quarter of the way across and down, before and after.
    expect(moves.get('c1')).toEqual({ x: 200, y: 150 });
  });

  it('leaves pins alone when nothing about the position changes', () => {
    expect(followHosts(items, [{ id: 'img', data: { locked: true } }], comments, hosts).size).toBe(0);
    expect(followHosts(items, [{ id: 'img', x: 100, y: 100 }], comments, hosts).size).toBe(0);
  });

  it('moves every pin whose item is in the same change, each with its own item', () => {
    const moves = followHosts(
      items,
      [
        { id: 'img', x: 110, y: 100 },
        { id: 'other', x: 600, y: 130 },
      ],
      comments,
      hosts
    );
    expect(moves.get('c1')).toEqual({ x: 160, y: 125 });
    expect(moves.get('c2')).toEqual({ x: 650, y: 180 });
    expect(moves.has('c3')).toBe(false);
  });

  it('keeps following the paired item while it passes under another one', () => {
    // Pairing was decided at the start of the drag; "img" is now underneath "cover".
    const midDrag = [item('img', 'image', 580, 100, 200, 100, 1), item('cover', 'image', 560, 80, 300, 200, 9)];
    const moves = followHosts(midDrag, [{ id: 'img', x: 590, y: 100 }], [pin('c1', 630, 125)], hosts);
    expect(moves.get('c1')).toEqual({ x: 640, y: 125 });
  });
});
