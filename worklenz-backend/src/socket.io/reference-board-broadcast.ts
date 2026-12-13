import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IO } from "../shared/io";
import { log_error } from "../shared/utils";
import { SocketEvents } from "./events";
import { referenceBoardRoom } from "./commands/on-reference-board-presence";
import { getLoggedInUserIdFromSocket } from "./util";

/**
 * Live content of a project's reference board. After the board API saved a change, everyone else
 * who has that board open is told about it, so it shows without a refresh.
 *
 * - Only the server sends these, and only after the write succeeded, with the rows as saved
 *   (never file bytes: the others load an image or video through the usual endpoints).
 * - They go to the board's presence room only. A socket is in that room because it passed the
 *   board's access check when it joined (on-reference-board-presence.ts), so nothing reaches other
 *   projects or teams. "View as" sessions cannot write (view-as-middleware.ts) and so never send.
 * - The browser that made the change is left out: it names its socket in the
 *   `X-Board-Socket-Id` header. The same id is also in the message, so a client can drop its own
 *   change should it receive it anyway.
 */

/** Header in which the board client names its own socket, so that socket is not told about its own change. */
export const BOARD_SOCKET_ID_HEADER = "x-board-socket-id";
const MAX_SOCKET_ID_LENGTH = 64;

export type ReferenceBoardChange =
  | { type: "items_created"; items: unknown[] }
  | { type: "items_updated"; items: unknown[] }
  | { type: "items_deleted"; ids: string[] }
  | { type: "comment_saved"; comment: unknown }
  | { type: "comment_deleted"; id: string };

/**
 * The sender's socket, when the request names one that really is this user's socket on this board.
 * Anything else is ignored, so the header cannot be used to keep a change from somebody else.
 */
export function resolveSenderSocketId(req: IWorkLenzRequest, projectId: string): string | null {
  const header = req.headers?.[BOARD_SOCKET_ID_HEADER];
  if (typeof header !== "string" || !header || header.length > MAX_SOCKET_ID_LENGTH) return null;
  const socket = IO.getSocketById(header);
  if (!socket || !socket.rooms.has(referenceBoardRoom(projectId))) return null;
  const userId = getLoggedInUserIdFromSocket(socket);
  return userId && userId === req.user?.id ? header : null;
}

/** Tells the others on the board about a saved change. Never throws: the write already succeeded. */
export function broadcastReferenceBoardChange(
  req: IWorkLenzRequest,
  projectId: string,
  change: ReferenceBoardChange
): void {
  try {
    const io = IO.getInstance();
    // A read-only "View as" request never gets here (its writes are refused); checked all the same.
    if (!io || !projectId || req.viewAsActor) return;
    const senderSocketId = resolveSenderSocketId(req, projectId);
    const room = io.to(referenceBoardRoom(projectId));
    (senderSocketId ? room.except(senderSocketId) : room).emit(SocketEvents.REFERENCE_BOARD_CHANGE.toString(), {
      project_id: projectId,
      sender_socket_id: senderSocketId,
      ...change,
    });
  } catch (error) {
    log_error(error);
  }
}
