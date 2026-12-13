import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRef } from 'react';

import api from '@/api/projects/project-reference-board.api.service';
import { boardWriteHeaders } from '@/api/projects/project-reference-board-socket';
import { SocketEvents } from '@/shared/socket-events';
import { IReferenceItem } from '@/types/project/reference-board.types';
import { createBoardHistory } from './board-history';
import { IRemoteItemsChange, rebaseSnapshot } from './board-live-sync';
import { RECONCILE_FALLBACK_MS, useBoardLiveSync } from './useBoardLiveSync';
import { IBoardLiveHandlers, useReferenceBoard } from './useReferenceBoard';

type Handler = (payload: never) => void;

/** A stand-in socket: lets a test deliver server events and drop / restore the connection. */
const createFakeSocket = (id = 'socket-me') => {
  const handlers = new Map<string, Set<Handler>>();
  const fire = (event: string, payload?: unknown) => handlers.get(event)?.forEach(handler => handler(payload as never));
  return {
    id,
    connected: true,
    emit: vi.fn(),
    on: vi.fn((event: string, handler: Handler) => {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event)?.add(handler);
    }),
    off: vi.fn((event: string, handler: Handler) => handlers.get(event)?.delete(handler)),
    deliver: (event: SocketEvents, payload: unknown) => fire(event.toString(), payload),
    fire,
  };
};

let fakeSocket: ReturnType<typeof createFakeSocket> | null = null;
vi.mock('@/socket/socketContext', () => ({ useOptionalSocket: () => fakeSocket }));

vi.mock('@/api/projects/project-reference-board.api.service', () => ({
  default: {
    get: vi.fn(),
    createItems: vi.fn(),
    updateItems: vi.fn(),
    deleteItems: vi.fn(),
    createComment: vi.fn(),
    updateComment: vi.fn(),
    deleteComment: vi.fn(),
  },
}));

const mockedGet = vi.mocked(api.get);
const mockedUpdate = vi.mocked(api.updateItems);
const mockedCreate = vi.mocked(api.createItems);
const mockedDelete = vi.mocked(api.deleteItems);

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

const remoteImage = item('img-1', {
  type: 'image',
  x: 5000,
  y: 5000,
  data: { image_id: 'file-1' },
  created_by: 'u2',
  created_by_name: 'Mona',
  created_by_avatar: 'mona.png',
});

const serverBoard = (items: IReferenceItem[]) =>
  mockedGet.mockResolvedValue({ done: true, body: { items, comments: [] } } as never);

const change = (payload: Record<string, unknown>) => ({ project_id: 'p1', sender_socket_id: 'socket-other', ...payload });

/** The board state with live sync, as the board screen wires them (busy items and undo history included). */
const renderBoard = (isEnabled = true) => {
  const busy = new Set<string>();
  const history = createBoardHistory<IReferenceItem[]>();
  const changes: IRemoteItemsChange[] = [];
  const hook = renderHook(() => {
    const live = useRef<IBoardLiveHandlers>({});
    live.current = {
      isItemBusy: id => busy.has(id),
      onRemoteChange: remote => {
        changes.push(remote);
        history.rebase(snapshot => rebaseSnapshot(snapshot, remote));
      },
    };
    const board = useReferenceBoard('p1', () => undefined, null, live);
    useBoardLiveSync({ projectId: 'p1', isEnabled, applyRemoteChange: board.applyRemoteChange, reconcile: board.reconcile });
    return board;
  });
  return { ...hook, busy, history, changes };
};

const load = async (board: ReturnType<typeof renderBoard>) => {
  await act(async () => {
    await board.result.current.reload();
  });
};

const ids = (board: ReturnType<typeof renderBoard>) => board.result.current.items.map(i => i.id);

describe('reference board live sync', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fakeSocket = createFakeSocket();
    mockedUpdate.mockResolvedValue({ done: true, body: { updated: 1 } } as never);
    mockedCreate.mockResolvedValue({ done: true, body: [] } as never);
    mockedDelete.mockResolvedValue({ done: true, body: { deleted: 1 } } as never);
  });
  afterEach(() => {
    vi.useRealTimers();
    fakeSocket = null;
  });

  it('shows an image another person uploaded, without a reload', async () => {
    serverBoard([item('a')]);
    const board = renderBoard();
    await load(board);
    expect(mockedGet).toHaveBeenCalledTimes(1);

    act(() => fakeSocket?.deliver(SocketEvents.REFERENCE_BOARD_CHANGE, change({ type: 'items_created', items: [remoteImage] })));

    expect(ids(board)).toEqual(['a', 'img-1']);
    // The uploader label has what it needs; the picture itself loads through the usual image endpoint.
    expect(board.result.current.items[1]).toMatchObject({ created_by_name: 'Mona', created_by_avatar: 'mona.png', data: { image_id: 'file-1' } });
    // Applied from the message: the board was not fetched again and nothing was written.
    expect(mockedGet).toHaveBeenCalledTimes(1);
    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('applies remote updates and deletes to the board', async () => {
    serverBoard([item('a'), item('b')]);
    const board = renderBoard();
    await load(board);
    const untouched = board.result.current.items[0];

    act(() => fakeSocket?.deliver(SocketEvents.REFERENCE_BOARD_CHANGE, change({ type: 'items_updated', items: [item('b', { x: 250, z_index: 9, data: { text: 'b', locked: true } })] })));
    expect(board.result.current.items[1]).toMatchObject({ x: 250, z_index: 9, data: { locked: true } });
    expect(board.result.current.items[0]).toBe(untouched);

    act(() => fakeSocket?.deliver(SocketEvents.REFERENCE_BOARD_CHANGE, change({ type: 'items_deleted', ids: ['a'] })));
    expect(ids(board)).toEqual(['b']);
    expect(mockedUpdate).not.toHaveBeenCalled();
    expect(mockedDelete).not.toHaveBeenCalled();
  });

  it('ignores its own echo, other boards and a "View as" session', async () => {
    serverBoard([item('a')]);
    const board = renderBoard();
    await load(board);

    act(() => {
      // Own save sent back (same socket id).
      fakeSocket?.deliver(SocketEvents.REFERENCE_BOARD_CHANGE, { project_id: 'p1', sender_socket_id: 'socket-me', type: 'items_updated', items: [item('a', { x: 999 })] });
      // Another project's board.
      fakeSocket?.deliver(SocketEvents.REFERENCE_BOARD_CHANGE, { project_id: 'p2', sender_socket_id: 'socket-other', type: 'items_deleted', ids: ['a'] });
    });

    expect(board.result.current.items[0].x).toBe(0);
    expect(ids(board)).toEqual(['a']);
    expect(board.changes).toEqual([]);

    board.unmount();
    const viewAs = renderBoard(false);
    await load(viewAs);
    act(() => fakeSocket?.deliver(SocketEvents.REFERENCE_BOARD_CHANGE, change({ type: 'items_deleted', ids: ['a'] })));
    expect(ids(viewAs)).toEqual(['a']);
  });

  it('names its socket on writes while connected', async () => {
    serverBoard([]);
    const board = renderBoard();
    expect(boardWriteHeaders()).toEqual({ 'X-Board-Socket-Id': 'socket-me' });
    act(() => fakeSocket?.fire('disconnect'));
    expect(boardWriteHeaders()).toEqual({});
    board.unmount();
  });

  it('queues a remote update to the item being dragged and applies it when the drag ends', async () => {
    serverBoard([item('a'), item('b')]);
    const board = renderBoard();
    await load(board);

    // The local user drags A (unsaved moves), somebody else recolours A and moves B.
    board.busy.add('a');
    act(() => board.result.current.patchItems([{ id: 'a', x: 40 }], false));
    act(() =>
      fakeSocket?.deliver(
        SocketEvents.REFERENCE_BOARD_CHANGE,
        change({ type: 'items_updated', items: [item('a', { x: 700, data: { text: 'a', fill: 'red' } }), item('b', { x: 80 })] })
      )
    );

    // A is untouched under the pointer; B changed at once.
    expect(board.result.current.items[0]).toMatchObject({ x: 40, data: { text: 'a' } });
    expect(board.result.current.items[1].x).toBe(80);

    // The drag ends: the waiting row goes in first, then the drag's own result is saved on top.
    act(() => {
      board.result.current.releaseHeld(['a']);
      board.busy.delete('a');
      board.result.current.patchItems([{ id: 'a', x: 60 }]);
    });

    expect(board.result.current.items[0]).toMatchObject({ x: 60, data: { fill: 'red' } });
  });

  it('a remote delete during a drag wins: the drag’s later moves and save do nothing', async () => {
    serverBoard([item('a'), item('b')]);
    const board = renderBoard();
    await load(board);

    board.busy.add('a');
    act(() => board.result.current.patchItems([{ id: 'a', x: 40 }], false));
    act(() => fakeSocket?.deliver(SocketEvents.REFERENCE_BOARD_CHANGE, change({ type: 'items_deleted', ids: ['a'] })));
    expect(board.changes.at(-1)?.deletedIds).toEqual(['a']);

    vi.useFakeTimers();
    act(() => {
      board.result.current.patchItems([{ id: 'a', x: 60 }]);
      vi.advanceTimersByTime(1000);
    });

    expect(ids(board)).toEqual(['b']);
    expect(mockedUpdate).not.toHaveBeenCalled();
  });

  it('a local change that is still being saved is not overwritten by a remote row', async () => {
    serverBoard([item('a')]);
    const board = renderBoard();
    await load(board);

    act(() => board.result.current.patchItems([{ id: 'a', x: 123 }]));
    act(() => fakeSocket?.deliver(SocketEvents.REFERENCE_BOARD_CHANGE, change({ type: 'items_updated', items: [item('a', { x: 5, y: 77 })] })));

    // x is this user's unsaved change (it will be the last write); y is the other person's.
    expect(board.result.current.items[0]).toMatchObject({ x: 123, y: 77 });
  });

  it('does not bring back an item deleted here when a late remote update for it arrives', async () => {
    serverBoard([item('a'), item('b')]);
    const board = renderBoard();
    await load(board);

    act(() => board.result.current.removeItems(['a']));
    act(() => fakeSocket?.deliver(SocketEvents.REFERENCE_BOARD_CHANGE, change({ type: 'items_updated', items: [item('a', { x: 5 })] })));

    expect(ids(board)).toEqual(['b']);
  });

  it('undo is unaffected: remote changes are no undo steps and undo neither removes nor restores them', async () => {
    serverBoard([item('a'), item('b')]);
    const board = renderBoard();
    await load(board);

    // Local step: move A.
    board.history.push(board.result.current.itemsRef.current);
    act(() => board.result.current.patchItems([{ id: 'a', x: 100 }]));
    // Meanwhile somebody else adds an image and deletes B.
    act(() => {
      fakeSocket?.deliver(SocketEvents.REFERENCE_BOARD_CHANGE, change({ type: 'items_created', items: [remoteImage] }));
      fakeSocket?.deliver(SocketEvents.REFERENCE_BOARD_CHANGE, change({ type: 'items_deleted', ids: ['b'] }));
    });
    expect(ids(board)).toEqual(['a', 'img-1']);

    // Undo the move.
    const target = board.history.undo(board.result.current.itemsRef.current);
    act(() => board.result.current.replaceItems(target as IReferenceItem[]));

    expect(ids(board)).toEqual(['a', 'img-1']);
    expect(board.result.current.items[0].x).toBe(0);
    // Nothing of the others was deleted or created again by the undo.
    expect(mockedDelete).not.toHaveBeenCalled();
    expect(mockedCreate).not.toHaveBeenCalled();
    expect(board.history.canUndo()).toBe(false);

    // Undoing a step whose item was deleted by somebody else fails gracefully: nothing happens.
    board.history.push(board.result.current.itemsRef.current);
    act(() => board.result.current.patchItems([{ id: 'a', x: 300 }]));
    act(() => fakeSocket?.deliver(SocketEvents.REFERENCE_BOARD_CHANGE, change({ type: 'items_deleted', ids: ['a'] })));
    const afterDelete = board.history.undo(board.result.current.itemsRef.current);
    act(() => board.result.current.replaceItems(afterDelete as IReferenceItem[]));
    expect(ids(board)).toEqual(['img-1']);
    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('after a reconnect, fetches the board once and reconciles without duplicates', async () => {
    serverBoard([item('a'), item('b')]);
    const board = renderBoard();
    await load(board);
    // First join confirmed by the server: one catch-up fetch for the gap between load and join.
    await act(async () => {
      fakeSocket?.deliver(SocketEvents.REFERENCE_BOARD_PRESENCE, { project_id: 'p1', users: [] });
    });
    await waitFor(() => expect(mockedGet).toHaveBeenCalledTimes(2));
    const before = board.result.current.items;
    expect(ids(board)).toEqual(['a', 'b']);
    // Nothing differed: the same objects, so nothing re-renders.
    expect(board.result.current.items).toBe(before);

    // The connection drops; meanwhile B is deleted, A moves and an image is added.
    act(() => fakeSocket?.fire('disconnect'));
    serverBoard([item('a', { x: 400 }), remoteImage]);
    act(() => fakeSocket?.fire('connect'));
    // Not before the room is joined again...
    expect(mockedGet).toHaveBeenCalledTimes(2);
    await act(async () => {
      fakeSocket?.deliver(SocketEvents.REFERENCE_BOARD_PRESENCE, { project_id: 'p1', users: [] });
    });
    await waitFor(() => expect(ids(board)).toEqual(['a', 'img-1']));
    expect(mockedGet).toHaveBeenCalledTimes(3);
    expect(board.result.current.items[0].x).toBe(400);

    // ...and only once: more presence messages (people coming and going) fetch nothing.
    await act(async () => {
      fakeSocket?.deliver(SocketEvents.REFERENCE_BOARD_PRESENCE, { project_id: 'p1', users: [] });
    });
    expect(mockedGet).toHaveBeenCalledTimes(3);
    // The image that also arrives live afterwards is not added twice.
    act(() => fakeSocket?.deliver(SocketEvents.REFERENCE_BOARD_CHANGE, change({ type: 'items_created', items: [remoteImage] })));
    expect(ids(board)).toEqual(['a', 'img-1']);
  });

  it('reconciles after a reconnect even when the room confirmation never comes', async () => {
    serverBoard([item('a')]);
    const board = renderBoard();
    await load(board);
    vi.useFakeTimers();
    act(() => fakeSocket?.fire('connect'));
    expect(mockedGet).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RECONCILE_FALLBACK_MS + 10);
    });
    expect(mockedGet).toHaveBeenCalledTimes(2);
  });

  it('reconciles once when the tab is shown again after being hidden', async () => {
    serverBoard([item('a')]);
    const board = renderBoard();
    await load(board);
    const setVisibility = (state: string) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      document.dispatchEvent(new Event('visibilitychange'));
    };

    serverBoard([item('a'), remoteImage]);
    await act(async () => setVisibility('hidden'));
    expect(mockedGet).toHaveBeenCalledTimes(1);
    await act(async () => setVisibility('visible'));
    await waitFor(() => expect(ids(board)).toEqual(['a', 'img-1']));
    expect(mockedGet).toHaveBeenCalledTimes(2);
    // Shown again without having been hidden: nothing to do.
    await act(async () => setVisibility('visible'));
    expect(mockedGet).toHaveBeenCalledTimes(2);
  });

  it('a reconcile keeps what was added here while it was fetching', async () => {
    serverBoard([item('a')]);
    const board = renderBoard();
    await load(board);

    let answer: (value: unknown) => void = () => undefined;
    mockedGet.mockReturnValue(new Promise(resolve => (answer = resolve)) as never);
    let done: Promise<void> = Promise.resolve();
    await act(async () => {
      done = board.result.current.reconcile() as Promise<void>;
      // Let the reconcile reach its fetch.
      await Promise.resolve();
      await Promise.resolve();
    });
    // Added while the (older) copy is on its way.
    await act(async () => {
      void board.result.current.addItems([item('fresh')]);
    });
    await act(async () => {
      answer({ done: true, body: { items: [item('a')], comments: [] } });
      await done;
    });

    expect(ids(board)).toEqual(['a', 'fresh']);
  });

  it('two people fill different slots of one layout at the same time: both pictures stay', async () => {
    const slots = (...ids: (string | null)[]) => ids.map(id => (id ? { image_id: id } : {}));
    const layout = (ids: (string | null)[]): IReferenceItem =>
      item('layout', { type: 'layout', data: { layout: { preset: 'grid', cols: [1, 1], rows: [1, 1], slots: slots(...ids), gap: 0, padding: 0, radius: 0 } } });
    const shown = () => board.result.current.items[0].data.layout?.slots.map(slot => slot.image_id ?? null);
    serverBoard([layout([null, null, null, null])]);
    const board = renderBoard();
    await load(board);
    vi.useFakeTimers();

    // This user fills the first slot (not saved yet); the other person's fill of the third arrives.
    act(() => board.result.current.patchItems([{ id: 'layout', data: layout(['mine', null, null, null]).data }]));
    act(() => fakeSocket?.deliver(SocketEvents.REFERENCE_BOARD_CHANGE, change({ type: 'items_updated', items: [layout([null, null, 'theirs', null])] })));
    expect(shown()).toEqual(['mine', null, 'theirs', null]);

    // What is saved is the merged layout, so the other person's picture is not overwritten.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    const saved = mockedUpdate.mock.calls.flatMap(([, patches]) => patches).pop();
    expect(saved?.data?.layout?.slots.map(slot => slot.image_id ?? null)).toEqual(['mine', null, 'theirs', null]);

    // With nothing unsaved here, the other person's next change is taken as it is.
    act(() => fakeSocket?.deliver(SocketEvents.REFERENCE_BOARD_CHANGE, change({ type: 'items_updated', items: [layout(['mine', 'more', 'theirs', null])] })));
    expect(shown()).toEqual(['mine', 'more', 'theirs', null]);

    // Both changed the same slot: the local change is the last write and wins.
    act(() => board.result.current.patchItems([{ id: 'layout', data: layout(['mine', 'more', 'theirs', 'mine-4']).data }]));
    act(() => fakeSocket?.deliver(SocketEvents.REFERENCE_BOARD_CHANGE, change({ type: 'items_updated', items: [layout(['mine', 'more', 'theirs', 'theirs-4'])] })));
    expect(shown()).toEqual(['mine', 'more', 'theirs', 'mine-4']);
  });
});
