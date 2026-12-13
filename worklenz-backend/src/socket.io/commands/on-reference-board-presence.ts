import { Server, Socket } from "socket.io";

import db from "../../config/db";
import { SocketEvents } from "../events";
import { getLoggedInUserIdFromSocket, log_error } from "../util";
import { logUnauthorizedSocketAccess, verifyNonGuestProjectAccessSocket } from "../authorization";
import { ACCESS_OVERRIDE_LEVELS, resolveUserOverrideLevel } from "../../shared/project-access-overrides";

/**
 * Live presence on a project's reference board (like Miro): who has the board open and where their
 * pointers are. Cursor positions are in board coordinates, relayed to the others on the same board
 * and never stored. A socket joins one room per board after an access check; cursor events are
 * only relayed for boards the socket joined, never back to the sender, and at most about 33 a
 * second per socket. "View as" sessions never reach these handlers (view-as-guard.ts drops their
 * events).
 */

export const REFERENCE_BOARD_ROOM_PREFIX = "reference-board:";
/** Cursor updates closer together than this (per socket and board) are dropped. */
export const CURSOR_MIN_INTERVAL_MS = 30;
const MAX_COORDINATE = 1e9;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const referenceBoardRoom = (projectId: string): string => `${REFERENCE_BOARD_ROOM_PREFIX}${projectId}`;

interface IBoardUser {
  id: string;
  name: string | null;
  avatar_url: string | null;
}

/** What this feature keeps on a socket (`socket.data`). */
interface IReferenceBoardSocketData {
  referenceBoardUser?: IBoardUser;
  /** When the last cursor update was relayed, per board. */
  referenceBoardCursorAt?: Record<string, number>;
}

const boardData = (socket: { data: unknown }): IReferenceBoardSocketData => {
  if (!socket.data || typeof socket.data !== "object") (socket as { data: unknown }).data = {};
  return socket.data as IReferenceBoardSocketData;
};

const parseProjectId = (data: unknown): string | null => {
  const projectId = (data as { project_id?: unknown } | null)?.project_id;
  return typeof projectId === "string" && UUID_RE.test(projectId) ? projectId : null;
};

const isCoordinate = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE;

/**
 * Whether the user may take part in a board's live presence. The board holds the whole project, so
 * this is the board API's own gate (non-guest of the project's team with View project, see the
 * reference board router) plus the project access rules: Owners and Admins always; an access
 * override of 'none' shuts everyone else out, project members included; otherwise project members
 * and people given 'whole_project' access. Phase-only or task-only access (phase assignees,
 * 'phases' / 'tasks' overrides) does not cover the board.
 */
export async function canUseReferenceBoardLive(socket: Socket, projectId: string): Promise<boolean> {
  const userId = getLoggedInUserIdFromSocket(socket);
  if (!userId || !projectId) return false;
  try {
    if (!(await verifyNonGuestProjectAccessSocket(socket, projectId))) return false;

    const result = await db.query(
      `SELECT (COALESCE(r.owner, FALSE) OR (COALESCE(r.admin_role, FALSE) AND r.name <> 'Team Lead')) AS is_admin,
              EXISTS (
                SELECT 1 FROM project_members pm
                WHERE pm.project_id = p.id AND pm.team_member_id = tm.id
              ) AS is_member
       FROM projects p
       JOIN team_members tm ON tm.team_id = p.team_id AND tm.user_id = $2::UUID AND tm.active = TRUE
       JOIN roles r ON r.id = tm.role_id
       WHERE p.id = $1::UUID
         AND p.deleted_at IS NULL
       LIMIT 1`,
      [projectId, userId]
    );
    const row = result.rows[0] as { is_admin: boolean; is_member: boolean } | undefined;
    if (!row) return false;
    if (row.is_admin) return true;

    const override = await resolveUserOverrideLevel(userId, projectId);
    if (override === ACCESS_OVERRIDE_LEVELS.NONE) return false;
    return row.is_member || override === ACCESS_OVERRIDE_LEVELS.WHOLE_PROJECT;
  } catch (error) {
    log_error(error);
    return false;
  }
}

/** Sends everyone on the board the list of people on it (one entry per person). */
async function emitPresence(io: Server, projectId: string, leavingSocketId?: string): Promise<void> {
  const room = referenceBoardRoom(projectId);
  const sockets = await io.in(room).fetchSockets();
  const users = new Map<string, IBoardUser>();
  for (const peer of sockets) {
    if (peer.id === leavingSocketId) continue;
    const user = boardData(peer).referenceBoardUser;
    if (user && !users.has(user.id)) users.set(user.id, user);
  }
  io.to(room).emit(SocketEvents.REFERENCE_BOARD_PRESENCE.toString(), {
    project_id: projectId,
    users: [...users.values()].map(user => ({ user_id: user.id, name: user.name, avatar_url: user.avatar_url })),
  });
}

export async function on_reference_board_join(io: Server, socket: Socket, data: unknown): Promise<void> {
  const projectId = parseProjectId(data);
  const userId = getLoggedInUserIdFromSocket(socket);
  if (!projectId || !userId) return;
  try {
    if (!(await canUseReferenceBoardLive(socket, projectId))) {
      logUnauthorizedSocketAccess(socket, "REFERENCE_BOARD_JOIN", "project", projectId);
      return;
    }
    const store = boardData(socket);
    if (store.referenceBoardUser?.id !== userId) {
      const result = await db.query(`SELECT name, avatar_url FROM users WHERE id = $1::UUID`, [userId]);
      const row = result.rows[0] as { name: string | null; avatar_url: string | null } | undefined;
      store.referenceBoardUser = { id: userId, name: row?.name ?? null, avatar_url: row?.avatar_url ?? null };
    }
    await socket.join(referenceBoardRoom(projectId));
    await emitPresence(io, projectId);
  } catch (error) {
    log_error(error);
  }
}

export async function on_reference_board_leave(io: Server, socket: Socket, data: unknown): Promise<void> {
  const projectId = parseProjectId(data);
  if (!projectId) return;
  const room = referenceBoardRoom(projectId);
  if (!socket.rooms.has(room)) return;
  try {
    await socket.leave(room);
    delete boardData(socket).referenceBoardCursorAt?.[projectId];
    socket.to(room).emit(SocketEvents.REFERENCE_BOARD_CURSOR_LEAVE.toString(), {
      project_id: projectId,
      socket_id: socket.id,
    });
    await emitPresence(io, projectId);
  } catch (error) {
    log_error(error);
  }
}

/**
 * A cursor position (board coordinates) or `hidden: true` when the pointer left the board. Relayed
 * only for a board this socket joined (its access was checked then), to everyone else on it.
 */
export function on_reference_board_cursor(_io: Server, socket: Socket, data: unknown): void {
  const projectId = parseProjectId(data);
  if (!projectId) return;
  const room = referenceBoardRoom(projectId);
  const store = boardData(socket);
  const user = store.referenceBoardUser;
  if (!user || !socket.rooms.has(room)) return;
  const payload = data as { x?: unknown; y?: unknown; hidden?: unknown };

  if (payload.hidden === true) {
    socket.to(room).emit(SocketEvents.REFERENCE_BOARD_CURSOR_LEAVE.toString(), {
      project_id: projectId,
      socket_id: socket.id,
    });
    return;
  }
  if (!isCoordinate(payload.x) || !isCoordinate(payload.y)) return;

  const now = Date.now();
  const sentAt = (store.referenceBoardCursorAt ??= {});
  if (now - (sentAt[projectId] ?? 0) < CURSOR_MIN_INTERVAL_MS) return;
  sentAt[projectId] = now;

  socket.to(room).emit(SocketEvents.REFERENCE_BOARD_CURSOR.toString(), {
    project_id: projectId,
    socket_id: socket.id,
    user_id: user.id,
    name: user.name,
    avatar_url: user.avatar_url,
    x: payload.x,
    y: payload.y,
  });
}

/** A closing socket: its cursor goes away and the boards it was on get the new list of people. */
export async function on_reference_board_disconnecting(io: Server, socket: Socket): Promise<void> {
  const boards = [...socket.rooms]
    .filter(room => room.startsWith(REFERENCE_BOARD_ROOM_PREFIX))
    .map(room => room.slice(REFERENCE_BOARD_ROOM_PREFIX.length));
  for (const projectId of boards) {
    try {
      socket.to(referenceBoardRoom(projectId)).emit(SocketEvents.REFERENCE_BOARD_CURSOR_LEAVE.toString(), {
        project_id: projectId,
        socket_id: socket.id,
      });
      await emitPresence(io, projectId, socket.id);
    } catch (error) {
      log_error(error);
    }
  }
}
