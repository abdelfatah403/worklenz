import { act, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SocketEvents } from '@/shared/socket-events';
import { BoardCursorsLayer, BoardPresenceAvatars } from './BoardPresence';
import {
  CURSOR_IDLE_MS,
  CURSOR_SEND_INTERVAL_MS,
  IBoardCursor,
  createThrottle,
  cursorColor,
  dropIdleCursors,
  useBoardPresence,
} from './useBoardPresence';

type Handler = (payload: never) => void;

/** A stand-in socket: records what is sent and lets a test deliver server events. */
const createFakeSocket = () => {
  const handlers = new Map<string, Set<Handler>>();
  return {
    connected: true,
    emit: vi.fn(),
    on: vi.fn((event: string, handler: Handler) => {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event)?.add(handler);
    }),
    off: vi.fn((event: string, handler: Handler) => handlers.get(event)?.delete(handler)),
    deliver: (event: SocketEvents, payload: unknown) =>
      handlers.get(event.toString())?.forEach(handler => handler(payload as never)),
    listenerCount: (event: SocketEvents) => handlers.get(event.toString())?.size ?? 0,
  };
};

let fakeSocket: ReturnType<typeof createFakeSocket> | null = null;
vi.mock('@/socket/socketContext', () => ({
  useOptionalSocket: () => fakeSocket,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, string>) =>
      (opts?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
        String(opts?.[name] ?? '')
      ),
  }),
}));

const cursorMessage = (patch: Record<string, unknown> = {}) => ({
  project_id: 'p1',
  socket_id: 's2',
  user_id: 'u2',
  name: 'Omar',
  avatar_url: null,
  x: 120,
  y: 80,
  ...patch,
});

describe('createThrottle', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('sends at most one value per interval, the latest one last', () => {
    const sent: number[] = [];
    // Fake timers also drive Date.now, the throttle's clock.
    const throttle = createThrottle<number>(40, value => sent.push(value));
    throttle.push(1);
    vi.advanceTimersByTime(10);
    throttle.push(2);
    vi.advanceTimersByTime(10);
    throttle.push(3);
    expect(sent).toEqual([1]);
    vi.advanceTimersByTime(20);
    expect(sent).toEqual([1, 3]);
    // 100 moves in one second go out as about 25.
    sent.length = 0;
    for (let i = 0; i < 100; i++) {
      throttle.push(i);
      vi.advanceTimersByTime(10);
    }
    vi.advanceTimersByTime(40);
    expect(sent.length).toBeGreaterThanOrEqual(24);
    expect(sent.length).toBeLessThanOrEqual(26);
    expect(sent[sent.length - 1]).toBe(99);
  });

  it('drops a waiting value when cancelled', () => {
    let now = 0;
    const sent: number[] = [];
    const throttle = createThrottle<number>(
      40,
      value => sent.push(value),
      () => now
    );
    throttle.push(1);
    throttle.push(2);
    throttle.cancel();
    now = 100;
    vi.advanceTimersByTime(100);
    expect(sent).toEqual([1]);
  });
});

describe('presence helpers', () => {
  it('gives each person a stable colour', () => {
    expect(cursorColor('user-a')).toBe(cursorColor('user-a'));
    expect(cursorColor('user-a')).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('drops cursors that stopped moving', () => {
    const cursor = (id: string, updatedAt: number): IBoardCursor => ({
      id,
      userId: id,
      name: id,
      avatarUrl: null,
      color: '#000000',
      x: 0,
      y: 0,
      updatedAt,
    });
    const cursors = { a: cursor('a', 0), b: cursor('b', 4000) };
    expect(Object.keys(dropIdleCursors(cursors, CURSOR_IDLE_MS + 1))).toEqual(['b']);
    expect(dropIdleCursors(cursors, 100)).toBe(cursors);
  });
});

describe('useBoardPresence', () => {
  beforeEach(() => {
    fakeSocket = createFakeSocket();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    fakeSocket = null;
  });

  const renderPresence = (isEnabled = true) =>
    renderHook(() =>
      useBoardPresence({
        projectId: 'p1',
        currentUserId: 'u1',
        isEnabled,
        unknownName: 'Unknown user',
      })
    );

  it('joins the board, shows the others’ cursors, and leaves on close', () => {
    const { result, unmount } = renderPresence();
    expect(fakeSocket?.emit).toHaveBeenCalledWith(SocketEvents.REFERENCE_BOARD_JOIN.toString(), {
      project_id: 'p1',
    });

    act(() => fakeSocket?.deliver(SocketEvents.REFERENCE_BOARD_CURSOR, cursorMessage()));
    expect(result.current.cursors).toMatchObject([
      { id: 's2', name: 'Omar', x: 120, y: 80, color: cursorColor('u2') },
    ]);

    // Another board, the user's own other tab, and broken positions are ignored.
    act(() => {
      fakeSocket?.deliver(
        SocketEvents.REFERENCE_BOARD_CURSOR,
        cursorMessage({ project_id: 'p2', socket_id: 's3' })
      );
      fakeSocket?.deliver(
        SocketEvents.REFERENCE_BOARD_CURSOR,
        cursorMessage({ user_id: 'u1', socket_id: 's4' })
      );
      fakeSocket?.deliver(
        SocketEvents.REFERENCE_BOARD_CURSOR,
        cursorMessage({ socket_id: 's5', x: Number.NaN })
      );
    });
    expect(result.current.cursors.map(cursor => cursor.id)).toEqual(['s2']);

    act(() =>
      fakeSocket?.deliver(SocketEvents.REFERENCE_BOARD_CURSOR_LEAVE, {
        project_id: 'p1',
        socket_id: 's2',
      })
    );
    expect(result.current.cursors).toEqual([]);

    act(() =>
      fakeSocket?.deliver(SocketEvents.REFERENCE_BOARD_PRESENCE, {
        project_id: 'p1',
        users: [
          { user_id: 'u1', name: 'Me', avatar_url: null },
          { user_id: 'u2', name: null, avatar_url: null },
        ],
      })
    );
    expect(result.current.peers.map(peer => peer.name)).toEqual(['Me', 'Unknown user']);

    unmount();
    expect(fakeSocket?.emit).toHaveBeenCalledWith(SocketEvents.REFERENCE_BOARD_LEAVE.toString(), {
      project_id: 'p1',
    });
    expect(fakeSocket?.listenerCount(SocketEvents.REFERENCE_BOARD_CURSOR)).toBe(0);
  });

  it('hides a cursor that has not moved for a few seconds', () => {
    const { result } = renderPresence();
    act(() => fakeSocket?.deliver(SocketEvents.REFERENCE_BOARD_CURSOR, cursorMessage()));
    act(() => vi.advanceTimersByTime(CURSOR_IDLE_MS + 1000));
    expect(result.current.cursors).toEqual([]);
  });

  it('sends this pointer throttled, in board coordinates, and hides it on leaving', () => {
    const { result } = renderPresence();
    fakeSocket?.emit.mockClear();
    act(() => {
      result.current.sendCursor({ x: 1, y: 2 });
      result.current.sendCursor({ x: 3, y: 4 });
      result.current.sendCursor({ x: 5, y: 6 });
    });
    const cursorEvent = SocketEvents.REFERENCE_BOARD_CURSOR.toString();
    expect(fakeSocket?.emit.mock.calls.filter(([event]) => event === cursorEvent)).toEqual([
      [cursorEvent, { project_id: 'p1', x: 1, y: 2 }],
    ]);
    act(() => vi.advanceTimersByTime(CURSOR_SEND_INTERVAL_MS));
    expect(fakeSocket?.emit).toHaveBeenLastCalledWith(cursorEvent, {
      project_id: 'p1',
      x: 5,
      y: 6,
    });
    act(() => result.current.hideCursor());
    expect(fakeSocket?.emit).toHaveBeenLastCalledWith(cursorEvent, {
      project_id: 'p1',
      hidden: true,
    });
  });

  it('neither joins nor sends anything in a read-only "View as" session', () => {
    const { result } = renderPresence(false);
    act(() => result.current.sendCursor({ x: 1, y: 2 }));
    act(() => vi.advanceTimersByTime(100));
    expect(fakeSocket?.emit).not.toHaveBeenCalled();
  });
});

describe('BoardCursorsLayer and BoardPresenceAvatars', () => {
  it('places a named cursor with this viewer’s zoom and pan', () => {
    render(
      <BoardCursorsLayer
        view={{ x: 10, y: 20, scale: 2 }}
        cursors={[
          {
            id: 's2',
            userId: 'u2',
            name: 'Omar',
            avatarUrl: null,
            color: '#e53935',
            x: 100,
            y: 50,
            updatedAt: 0,
          },
        ]}
      />
    );
    const label = screen.getByText('Omar');
    const cursor = label.closest('[data-board-cursor]') as HTMLElement;
    expect(cursor.style.transform).toBe('translate(210px, 120px)');
  });

  it('lists who is on the board once someone else is there', () => {
    const me = { userId: 'u1', name: 'Mona Adel', avatarUrl: null, color: '#e53935' };
    const { rerender } = render(<BoardPresenceAvatars peers={[me]} currentUserId="u1" />);
    expect(screen.queryByRole('group', { name: 'On this board now' })).toBeNull();
    rerender(
      <BoardPresenceAvatars
        peers={[{ userId: 'u2', name: 'Omar Said', avatarUrl: null, color: '#3949ab' }, me]}
        currentUserId="u1"
      />
    );
    expect(screen.getByRole('group', { name: 'On this board now' })).toBeTruthy();
    expect(screen.getByText('OS')).toBeTruthy();
    expect(screen.getByText('MA')).toBeTruthy();
  });
});
