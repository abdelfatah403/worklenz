import { describe, expect, it } from 'vitest';

import { IReferenceComment, IReferenceItem } from '@/types/project/reference-board.types';
import { createBoardHistory } from './board-history';
import {
  applyRemoteItems,
  mergeRemoteItem,
  rebaseSnapshot,
  reconcileComments,
  reconcileItems,
  removeRemoteComment,
  removeRemoteItems,
  upsertRemoteComment,
  validItemRows,
} from './board-live-sync';

const item = (id: string, patch: Partial<IReferenceItem> = {}): IReferenceItem => ({
  id,
  type: 'note',
  x: 0,
  y: 0,
  width: 100,
  height: 100,
  z_index: 1,
  data: { text: id },
  ...patch,
});

const comment = (id: string, patch: Partial<IReferenceComment> = {}): IReferenceComment => ({
  id,
  parent_id: null,
  x: 0,
  y: 0,
  body: id,
  is_resolved: false,
  created_by: 'u1',
  created_at: 't',
  updated_at: 't',
  author_name: 'A',
  author_avatar: null,
  ...patch,
});

describe('applying what another person saved', () => {
  it('adds a created item once, with who added it', () => {
    const local = [item('a')];
    const row = item('img', { type: 'image', data: { image_id: 'file-1' }, created_by_name: 'Mona', created_by_avatar: 'm.png' });

    const first = applyRemoteItems(local, [row]);
    expect(first.items).toEqual([local[0], row]);
    expect(first.created).toEqual([row]);
    // The untouched item keeps its object: React re-renders nothing for it.
    expect(first.items[0]).toBe(local[0]);

    // The same row again (a repeated message) adds nothing.
    const second = applyRemoteItems(first.items, [row]);
    expect(second.items).toBe(first.items);
    expect(second.created).toEqual([]);
  });

  it('updates an item in place and reports before and after', () => {
    const local = [item('a'), item('b')];
    const result = applyRemoteItems(local, [item('b', { x: 50, data: { text: 'new' } })]);
    expect(result.items[0]).toBe(local[0]);
    expect(result.items[1]).toMatchObject({ x: 50, data: { text: 'new' } });
    expect(result.updated).toEqual([{ before: local[1], after: result.items[1] }]);
  });

  it('keeps the fields with an unsaved local change (the local save is the last write)', () => {
    const local = item('a', { x: 10, y: 10, data: { text: 'mine' } });
    const merged = mergeRemoteItem(local, item('a', { x: 99, y: 99, data: { text: 'theirs' } }), new Set(['x', 'y']));
    expect(merged).toMatchObject({ x: 10, y: 10, data: { text: 'theirs' } });
  });

  it('holds the row of an item the user is working on', () => {
    const local = [item('a'), item('b')];
    const result = applyRemoteItems(local, [item('a', { x: 5 }), item('b', { x: 7 })], { isHeld: id => id === 'a' });
    expect(result.items[0]).toBe(local[0]);
    expect(result.items[1].x).toBe(7);
    expect(result.held.map(row => row.id)).toEqual(['a']);
  });

  it('does not bring back an item deleted here', () => {
    const result = applyRemoteItems([item('a')], [item('gone', { x: 1 })], { canInsert: id => id !== 'gone' });
    expect(result.items.map(i => i.id)).toEqual(['a']);
  });

  it('removes deleted items and ignores unknown ids', () => {
    const local = [item('a'), item('b')];
    expect(removeRemoteItems(local, ['b', 'zzz'])).toEqual({ items: [local[0]], deletedIds: ['b'] });
    expect(removeRemoteItems(local, ['zzz']).items).toBe(local);
  });

  it('drops malformed rows', () => {
    expect(validItemRows([item('a'), { id: 'x' }, null, 'text'])).toEqual([item('a')]);
    expect(validItemRows('nope')).toEqual([]);
  });
});

describe('reconcile after a reconnect', () => {
  it('adds what was missed, removes what is gone, and keeps unchanged items untouched (no duplicates, no flicker)', () => {
    const local = [item('same'), item('moved'), item('deleted-elsewhere')];
    const server = [item('same'), item('moved', { x: 300 }), item('new')];

    const result = reconcileItems(local, server);

    expect(result.items.map(i => i.id)).toEqual(['same', 'moved', 'new']);
    expect(result.items[0]).toBe(local[0]);
    expect(result.items[1].x).toBe(300);
    expect(result.created.map(i => i.id)).toEqual(['new']);
    expect(result.deletedIds).toEqual(['deleted-elsewhere']);

    // A second pass over the same data changes nothing at all.
    const again = reconcileItems(result.items, server);
    expect(again.items).toBe(result.items);
    expect(again.created).toEqual([]);
    expect(again.updated).toEqual([]);
    expect(again.deletedIds).toEqual([]);
  });

  it('keeps local work the server does not have yet', () => {
    const local = [item('just-added'), item('editing', { x: 10 }), item('deleted-here-meanwhile-not')];
    const server = [item('editing', { x: 0 }), item('removed-here')];

    const result = reconcileItems(local, server, {
      keepLocalOnly: new Set(['just-added']),
      skip: new Set(['removed-here']),
      keepFields: id => (id === 'editing' ? new Set(['x']) : undefined),
    });

    expect(result.items.map(i => i.id)).toEqual(['just-added', 'editing']);
    expect(result.items[1].x).toBe(10);
  });

  it('keeps unchanged comments and the position of a pin moved here and not saved yet', () => {
    const local = [comment('c1'), comment('c2', { x: 50 })];
    const server = [comment('c1'), comment('c2', { x: 0, body: 'edited' }), comment('c3')];
    const result = reconcileComments(local, server, new Set(['c2']));
    expect(result[0]).toBe(local[0]);
    expect(result[1]).toMatchObject({ x: 50, body: 'edited' });
    expect(result[2].id).toBe('c3');
    expect(reconcileComments(local, [comment('c1'), comment('c2', { x: 50 })])).toBe(local);
  });
});

describe('comments', () => {
  it('adds or replaces a saved comment and removes a deleted thread', () => {
    const local = [comment('c1'), comment('r1', { parent_id: 'c1' }), comment('c2')];
    expect(upsertRemoteComment(local, comment('c3'))).toHaveLength(4);
    expect(upsertRemoteComment(local, comment('c2', { is_resolved: true }))[2].is_resolved).toBe(true);
    expect(upsertRemoteComment(local, comment('c2'))).toBe(local);
    expect(removeRemoteComment(local, 'c1').map(c => c.id)).toEqual(['c2']);
    expect(removeRemoteComment(local, 'nope')).toBe(local);
  });
});

describe('undo history and remote changes', () => {
  it('keeps a remote item when the local user undoes an earlier step', () => {
    const a = item('a');
    const moved = { ...a, x: 100 };
    const history = createBoardHistory<IReferenceItem[]>();
    // Local step: A was moved (the snapshot holds the board before the move).
    history.push([a]);
    // Somebody else adds an image: not an undo step, the snapshots get it too.
    const remote = item('remote-image', { type: 'image' });
    history.rebase(snapshot => rebaseSnapshot(snapshot, { created: [remote], updated: [], deletedIds: [] }));

    const target = history.undo([moved, remote]);

    expect(target).toEqual([a, remote]);
    // The remote change added no step of its own.
    expect(history.canUndo()).toBe(false);
  });

  it('does not bring back an item somebody else deleted', () => {
    const history = createBoardHistory<IReferenceItem[]>();
    history.push([item('a'), item('b')]);
    history.rebase(snapshot => rebaseSnapshot(snapshot, { created: [], updated: [], deletedIds: ['b'] }));
    expect(history.undo([item('a', { x: 5 })])?.map(i => i.id)).toEqual(['a']);
  });

  it('keeps the fields somebody else changed; the local change to the others can still be undone', () => {
    const start = item('a', { x: 0, data: { text: 'a', fill: 'white' } });
    const movedLocally = { ...start, x: 100 };
    const recoloured = { ...movedLocally, data: { text: 'a', fill: 'red' } };

    const snapshot = rebaseSnapshot([start], {
      created: [],
      updated: [{ before: movedLocally, after: recoloured }],
      deletedIds: [],
    });

    // Undoing the move goes back to x = 0 and keeps the other person's colour.
    expect(snapshot[0]).toMatchObject({ x: 0, data: { fill: 'red' } });
  });

  it('makes an undo of a remotely changed field a harmless no-op', () => {
    const start = item('a', { x: 0 });
    const movedLocally = { ...start, x: 100 };
    const movedRemotely = { ...movedLocally, x: 500 };
    const snapshot = rebaseSnapshot([start], {
      created: [],
      updated: [{ before: movedLocally, after: movedRemotely }],
      deletedIds: [],
    });
    // Same object as the board has now: undo finds nothing to change for it.
    expect(snapshot[0]).toBe(movedRemotely);
  });

  it('returns the same snapshot when the change does not concern it', () => {
    const snapshot = [item('a')];
    expect(rebaseSnapshot(snapshot, { created: [], updated: [], deletedIds: ['zzz'] })).toBe(snapshot);
  });
});
