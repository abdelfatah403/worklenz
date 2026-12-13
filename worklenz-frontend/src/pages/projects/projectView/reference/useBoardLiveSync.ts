import { useEffect, useRef } from 'react';

import { setBoardSocketId } from '@/api/projects/project-reference-board-socket';
import { useOptionalSocket } from '@/socket/socketContext';
import { SocketEvents } from '@/shared/socket-events';
import { IBoardChangeMessage } from './board-live-sync';

/** After a reconnect the board is fetched once the server confirmed the room, or after this long. */
export const RECONCILE_FALLBACK_MS = 3000;

interface IUseBoardLiveSyncOptions {
  projectId: string | null;
  /** False in a read-only "View as" session: it is not in the board's room and gets no live changes. */
  isEnabled: boolean;
  /** Applies a change another person saved (useReferenceBoard). */
  applyRemoteChange: (message: IBoardChangeMessage) => void;
  /** Fetches the board once and reconciles (useReferenceBoard). */
  reconcile: () => unknown;
}

/**
 * Live content of a project's reference board: listens for what the others on the board saved and
 * hands it to the board state. The room is the presence room (useBoardPresence joins it, after the
 * server's access check), so only people who may open the board get these messages.
 *
 * The connection can miss messages, so the board is fetched once and reconciled: when the room is
 * first joined (changes between loading the board and joining), after every reconnect, and when
 * the tab is shown again after being hidden. All other changes are applied one by one, never by
 * fetching the whole board.
 */
export const useBoardLiveSync = ({ projectId, isEnabled, applyRemoteChange, reconcile }: IUseBoardLiveSyncOptions) => {
  const socket = useOptionalSocket();
  const applyRef = useRef(applyRemoteChange);
  const reconcileRef = useRef(reconcile);
  useEffect(() => {
    applyRef.current = applyRemoteChange;
    reconcileRef.current = reconcile;
  }, [applyRemoteChange, reconcile]);

  useEffect(() => {
    if (!socket || !projectId || !isEnabled) return;
    // True until the board was reconciled for the current connection's room.
    let needsReconcile = true;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let wasHidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';

    const runReconcile = () => {
      if (fallbackTimer) clearTimeout(fallbackTimer);
      fallbackTimer = null;
      needsReconcile = false;
      void reconcileRef.current();
    };

    const onChange = (message: IBoardChangeMessage) => {
      if (!message || message.project_id !== projectId) return;
      // This browser's own save: already on the board (the server normally does not send it back).
      if (message.sender_socket_id && message.sender_socket_id === socket.id) return;
      applyRef.current(message);
    };
    const onConnect = () => {
      setBoardSocketId(socket.id ?? null);
      // The room is joined again by useBoardPresence; whatever was saved meanwhile was missed.
      needsReconcile = true;
      if (fallbackTimer) clearTimeout(fallbackTimer);
      fallbackTimer = setTimeout(() => needsReconcile && runReconcile(), RECONCILE_FALLBACK_MS);
    };
    const onDisconnect = () => setBoardSocketId(null);
    // The list of people on the board is sent to a socket right after it joined the room: from
    // then on it receives every change, so this is the moment to fetch what it missed.
    const onPresence = (message: { project_id?: string } | null) => {
      if (message?.project_id === projectId && needsReconcile) runReconcile();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        wasHidden = true;
      } else if (wasHidden) {
        wasHidden = false;
        runReconcile();
      }
    };

    socket.on(SocketEvents.REFERENCE_BOARD_CHANGE.toString(), onChange);
    socket.on(SocketEvents.REFERENCE_BOARD_PRESENCE.toString(), onPresence);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    document.addEventListener('visibilitychange', onVisibility);
    if (socket.connected) setBoardSocketId(socket.id ?? null);

    return () => {
      if (fallbackTimer) clearTimeout(fallbackTimer);
      socket.off(SocketEvents.REFERENCE_BOARD_CHANGE.toString(), onChange);
      socket.off(SocketEvents.REFERENCE_BOARD_PRESENCE.toString(), onPresence);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      document.removeEventListener('visibilitychange', onVisibility);
      setBoardSocketId(null);
    };
  }, [socket, projectId, isEnabled]);
};
