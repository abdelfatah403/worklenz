import { Socket } from "socket.io";
import { Session, SessionData } from "express-session";
import { VIEW_AS_CODES, VIEW_AS_READ_ONLY_MESSAGE } from "../shared/view-as";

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
 * "View as" (shared/view-as.ts) is read-only: while the admin's session holds a View as state, every
 * Socket.IO event from their sockets is dropped (task edits, timers, room joins...). The session is
 * re-read from the store for each event, so the rule applies to sockets opened before View as
 * started. A pending acknowledgement callback receives the read-only error.
 */
export const registerViewAsSocketGuard = (socket: Socket): void => {
  socket.use((packet, next) => {
    isViewAsActiveOnSocket(socket)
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
