import { Socket } from "socket.io";
import { Session, SessionData } from "express-session";
import { VIEW_AS_CODES, VIEW_AS_READ_ONLY_MESSAGE } from "../shared/view-as";
import { SocketEvents } from "./events";

type SocketSession = Session & Partial<SessionData>;

interface IViewAsSocketRequest {
  session?: SocketSession;
}

/** Re-reads the session from the store so View as started or ended after the handshake counts. */
const reloadSession = (session: SocketSession): Promise<SocketSession> =>
  new Promise((resolve) => {
    // On a store error the session keeps the data read at the handshake.
    session.reload(() => resolve(session));
  });

export const isViewAsActiveOnSocket = async (socket: Socket): Promise<boolean> => {
  const { session } = socket.request as unknown as IViewAsSocketRequest;
  if (!session) return false;
  if (typeof session.reload !== "function") return !!session.viewAs;
  const fresh = await reloadSession(session);
  return !!fresh.viewAs;
};

/**
 * Events sent many times a second (live board cursors) re-use the last answer for this long instead
 * of reading the session store for each one. They change nothing; View as reloads the app (and so
 * opens a new socket) when it starts, so at most this window of cursor moves could pass.
 */
export const VIEW_AS_RECHECK_MS = 2000;
const HIGH_FREQUENCY_EVENTS = new Set([SocketEvents.REFERENCE_BOARD_CURSOR.toString()]);

/**
 * "View as" (shared/view-as.ts) is read-only: while the admin's session holds a View as state, every
 * Socket.IO event from their sockets is dropped (task edits, timers, room joins...). The session is
 * re-read from the store for each event (live cursor moves: at most every VIEW_AS_RECHECK_MS), so
 * the rule applies to sockets opened before View as started. A pending acknowledgement callback
 * receives the read-only error.
 */
export const registerViewAsSocketGuard = (socket: Socket): void => {
  let lastCheck: { at: number; isActive: boolean } | null = null;
  const checkViewAs = (event: unknown): Promise<boolean> => {
    const now = Date.now();
    if (lastCheck && HIGH_FREQUENCY_EVENTS.has(String(event)) && now - lastCheck.at < VIEW_AS_RECHECK_MS) {
      return Promise.resolve(lastCheck.isActive);
    }
    return isViewAsActiveOnSocket(socket).then((isActive) => {
      lastCheck = { at: now, isActive };
      return isActive;
    });
  };
  socket.use((packet, next) => {
    checkViewAs(packet[0])
      .then((isActive) => {
        if (!isActive) return next();
        const acknowledge = packet[packet.length - 1];
        if (typeof acknowledge === "function") {
          acknowledge({ done: false, message: VIEW_AS_READ_ONLY_MESSAGE, code: VIEW_AS_CODES.READ_ONLY });
        }
        // The packet is dropped: no handler runs.
      })
      .catch(() => {
        const { session } = socket.request as unknown as IViewAsSocketRequest;
        if (!session?.viewAs) next();
      });
  });
};
