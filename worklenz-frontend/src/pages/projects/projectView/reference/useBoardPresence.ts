import { useEffect, useMemo, useRef, useState } from 'react';

import { useOptionalSocket } from '@/socket/socketContext';
import { SocketEvents } from '@/shared/socket-events';

/**
 * Live presence on a project's reference board, like Miro: everyone who has the board open sees
 * the others' cursors move (in board coordinates, so each person's zoom and pan are respected)
 * and who is on the board. Cursors go only through Socket.IO, never to the database.
 */

/** At most one cursor update per this many ms (25 a second); the server drops faster ones. */
export const CURSOR_SEND_INTERVAL_MS = 40;
/** A cursor that has not moved for this long is hidden (its owner left or went idle). */
export const CURSOR_IDLE_MS = 5000;

/** Saturated colours that read on light and dark boards; a person always gets the same one. */
export const CURSOR_COLORS = [
  '#e53935',
  '#8e24aa',
  '#3949ab',
  '#039be5',
  '#00897b',
  '#43a047',
  '#f4511e',
  '#d81b60',
  '#6d4c41',
  '#5e35b1',
];

export const cursorColor = (userId: string): string => {
  let hash = 0;
  for (let i = 0; i < userId.length; i++) hash = (hash * 31 + userId.charCodeAt(i)) | 0;
  return CURSOR_COLORS[Math.abs(hash) % CURSOR_COLORS.length];
};

export interface IBoardPeer {
  userId: string;
  name: string;
  avatarUrl: string | null;
  color: string;
}

export interface IBoardCursor extends IBoardPeer {
  /** One cursor per open board (socket), so the same person in two tabs shows twice. */
  id: string;
  x: number;
  y: number;
  updatedAt: number;
}

/** Cursor message from the server (another person's pointer on the board). */
export interface IBoardCursorMessage {
  project_id: string;
  socket_id: string;
  user_id: string;
  name: string | null;
  avatar_url: string | null;
  x: number;
  y: number;
}

export interface IBoardPresenceMessage {
  project_id: string;
  users: { user_id: string; name: string | null; avatar_url: string | null }[];
}

export interface IThrottle<T> {
  push: (value: T) => void;
  /** Sends a waiting value now (or nothing) and stops the timer. */
  flush: () => void;
  cancel: () => void;
}

/**
 * Passes on at most one value per `intervalMs`: the first at once, then the latest one at the end
 * of each interval, so the last position is never lost.
 */
export const createThrottle = <T>(
  intervalMs: number,
  send: (value: T) => void,
  now: () => number = Date.now
): IThrottle<T> => {
  let lastSent = -Infinity;
  let pending: { value: T } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const fire = () => {
    timer = null;
    if (!pending) return;
    const { value } = pending;
    pending = null;
    lastSent = now();
    send(value);
  };

  return {
    push: value => {
      pending = { value };
      const wait = lastSent + intervalMs - now();
      if (wait <= 0) {
        if (timer) clearTimeout(timer);
        fire();
      } else if (!timer) {
        timer = setTimeout(fire, wait);
      }
    },
    flush: () => {
      if (timer) clearTimeout(timer);
      fire();
    },
    cancel: () => {
      if (timer) clearTimeout(timer);
      timer = null;
      pending = null;
    },
  };
};

/** Cursors still moving: the others are dropped after CURSOR_IDLE_MS. */
export const dropIdleCursors = (
  cursors: Record<string, IBoardCursor>,
  now: number
): Record<string, IBoardCursor> => {
  const kept = Object.entries(cursors).filter(
    ([, cursor]) => now - cursor.updatedAt < CURSOR_IDLE_MS
  );
  return kept.length === Object.keys(cursors).length ? cursors : Object.fromEntries(kept);
};

interface IUseBoardPresenceOptions {
  projectId: string | null;
  currentUserId?: string;
  /** False in a read-only "View as" session: nothing is sent or joined. */
  isEnabled: boolean;
  /** Fallback name for people without one. */
  unknownName: string;
}

export const useBoardPresence = ({
  projectId,
  currentUserId,
  isEnabled,
  unknownName,
}: IUseBoardPresenceOptions) => {
  const socket = useOptionalSocket();
  const [cursors, setCursors] = useState<Record<string, IBoardCursor>>({});
  const [peers, setPeers] = useState<IBoardPeer[]>([]);
  const unknownNameRef = useRef(unknownName);
  useEffect(() => {
    unknownNameRef.current = unknownName;
  }, [unknownName]);
  const isActive = Boolean(socket && projectId && isEnabled);

  useEffect(() => {
    if (!socket || !projectId || !isEnabled) return;
    const join = () =>
      socket.emit(SocketEvents.REFERENCE_BOARD_JOIN.toString(), { project_id: projectId });

    const onCursor = (message: IBoardCursorMessage) => {
      if (!message || message.project_id !== projectId || message.user_id === currentUserId) return;
      if (!Number.isFinite(message.x) || !Number.isFinite(message.y)) return;
      setCursors(prev => ({
        ...prev,
        [message.socket_id]: {
          id: message.socket_id,
          userId: message.user_id,
          name: message.name || unknownNameRef.current,
          avatarUrl: message.avatar_url,
          color: cursorColor(message.user_id),
          x: message.x,
          y: message.y,
          updatedAt: Date.now(),
        },
      }));
    };
    const onCursorLeave = (message: { project_id: string; socket_id: string }) => {
      if (!message || message.project_id !== projectId) return;
      setCursors(prev => {
        if (!prev[message.socket_id]) return prev;
        const next = { ...prev };
        delete next[message.socket_id];
        return next;
      });
    };
    const onPresence = (message: IBoardPresenceMessage) => {
      if (!message || message.project_id !== projectId || !Array.isArray(message.users)) return;
      setPeers(
        message.users.map(user => ({
          userId: user.user_id,
          name: user.name || unknownNameRef.current,
          avatarUrl: user.avatar_url,
          color: cursorColor(user.user_id),
        }))
      );
    };

    socket.on(SocketEvents.REFERENCE_BOARD_CURSOR.toString(), onCursor);
    socket.on(SocketEvents.REFERENCE_BOARD_CURSOR_LEAVE.toString(), onCursorLeave);
    socket.on(SocketEvents.REFERENCE_BOARD_PRESENCE.toString(), onPresence);
    // Join now and again after every reconnect (the server forgets rooms on disconnect).
    socket.on('connect', join);
    if (socket.connected) join();
    const idleTimer = setInterval(
      () => setCursors(prev => dropIdleCursors(prev, Date.now())),
      1000
    );

    return () => {
      clearInterval(idleTimer);
      socket.off(SocketEvents.REFERENCE_BOARD_CURSOR.toString(), onCursor);
      socket.off(SocketEvents.REFERENCE_BOARD_CURSOR_LEAVE.toString(), onCursorLeave);
      socket.off(SocketEvents.REFERENCE_BOARD_PRESENCE.toString(), onPresence);
      socket.off('connect', join);
      socket.emit(SocketEvents.REFERENCE_BOARD_LEAVE.toString(), { project_id: projectId });
      setCursors({});
      setPeers([]);
    };
  }, [socket, projectId, isEnabled, currentUserId]);

  const throttle = useMemo(
    () =>
      createThrottle<{ x: number; y: number }>(CURSOR_SEND_INTERVAL_MS, point => {
        if (!socket || !projectId || !isEnabled) return;
        socket.emit(SocketEvents.REFERENCE_BOARD_CURSOR.toString(), {
          project_id: projectId,
          x: point.x,
          y: point.y,
        });
      }),
    [socket, projectId, isEnabled]
  );
  useEffect(() => () => throttle.cancel(), [throttle]);

  return useMemo(
    () => ({
      cursors: Object.values(cursors),
      peers,
      /** Shares this pointer's board position (throttled). */
      sendCursor: (point: { x: number; y: number }) => {
        if (isActive) throttle.push(point);
      },
      /** Hides this pointer for the others (it left the board). */
      hideCursor: () => {
        if (!isActive || !socket) return;
        throttle.cancel();
        socket.emit(SocketEvents.REFERENCE_BOARD_CURSOR.toString(), {
          project_id: projectId,
          hidden: true,
        });
      },
    }),
    [cursors, peers, isActive, throttle, socket, projectId]
  );
};
