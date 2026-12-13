import {
  CURSOR_MIN_INTERVAL_MS,
  canUseReferenceBoardLive,
  on_reference_board_cursor,
  on_reference_board_disconnecting,
  on_reference_board_join,
  on_reference_board_leave,
  referenceBoardRoom,
} from "../socket.io/commands/on-reference-board-presence";
import { logUnauthorizedSocketAccess, verifyNonGuestProjectAccessSocket } from "../socket.io/authorization";
import { getLoggedInUserIdFromSocket } from "../socket.io/util";
import { resolveUserOverrideLevel } from "../shared/project-access-overrides";
import { registerViewAsSocketGuard, VIEW_AS_RECHECK_MS } from "../socket.io/view-as-guard";
import { SocketEvents } from "../socket.io/events";
import db from "../config/db";

jest.mock("../socket.io/authorization", () => ({
  verifyNonGuestProjectAccessSocket: jest.fn(),
  logUnauthorizedSocketAccess: jest.fn(),
}));

jest.mock("../socket.io/util", () => ({
  getLoggedInUserIdFromSocket: jest.fn(),
  log_error: jest.fn(),
}));

jest.mock("../shared/project-access-overrides", () => ({
  ACCESS_OVERRIDE_LEVELS: { WHOLE_PROJECT: "whole_project", PHASES: "phases", TASKS: "tasks", NONE: "none" },
  resolveUserOverrideLevel: jest.fn(),
}));

jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn() },
}));

const mockVerify = verifyNonGuestProjectAccessSocket as jest.MockedFunction<typeof verifyNonGuestProjectAccessSocket>;
const mockUserId = getLoggedInUserIdFromSocket as jest.MockedFunction<typeof getLoggedInUserIdFromSocket>;
const mockOverride = resolveUserOverrideLevel as jest.MockedFunction<typeof resolveUserOverrideLevel>;
const mockQuery = db.query as jest.MockedFunction<typeof db.query>;

const PROJECT = "11111111-1111-4111-8111-111111111111";
const ROOM = referenceBoardRoom(PROJECT);
const CURSOR = SocketEvents.REFERENCE_BOARD_CURSOR.toString();
const CURSOR_LEAVE = SocketEvents.REFERENCE_BOARD_CURSOR_LEAVE.toString();
const PRESENCE = SocketEvents.REFERENCE_BOARD_PRESENCE.toString();

interface IFakeSocket {
  id: string;
  rooms: Set<string>;
  data: Record<string, unknown>;
  request: Record<string, unknown>;
  join: jest.Mock;
  leave: jest.Mock;
  /** Broadcast to the room except this socket: what socket.to(room).emit sends. */
  toRoom: jest.Mock;
  to: jest.Mock;
}

const fakeSocket = (id: string): IFakeSocket => {
  const toRoom = jest.fn();
  const socket: IFakeSocket = {
    id,
    rooms: new Set([id]),
    data: {},
    request: {},
    join: jest.fn(async (room: string) => {
      socket.rooms.add(room);
    }),
    leave: jest.fn(async (room: string) => {
      socket.rooms.delete(room);
    }),
    toRoom,
    to: jest.fn((room: string) => ({ emit: (event: string, payload: unknown) => toRoom(room, event, payload) })),
  };
  return socket;
};

/** A server whose rooms hold the given sockets; `toAll` records io.to(room).emit (everyone in the room). */
const fakeIo = (members: () => IFakeSocket[]) => {
  const toAll = jest.fn();
  return {
    toAll,
    in: jest.fn(() => ({ fetchSockets: async () => members().filter(s => s.rooms.has(ROOM)) })),
    to: jest.fn((room: string) => ({ emit: (event: string, payload: unknown) => toAll(room, event, payload) })),
  };
};

/** Membership row for the access check: role flags and project membership. */
const membership = (row: { is_admin: boolean; is_member: boolean } | null) => {
  mockQuery.mockImplementation(async (sql: string) => {
    if (/FROM users/.test(sql)) return { rows: [{ name: "Omar", avatar_url: null }] } as never;
    return { rows: row ? [row] : [] } as never;
  });
};

describe("reference board live presence (sockets)", () => {
  let now = 1_000_000;
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Date, "now").mockImplementation(() => now);
    mockUserId.mockReturnValue("u1");
    mockVerify.mockResolvedValue(true);
    mockOverride.mockResolvedValue(null);
    membership({ is_admin: false, is_member: true });
  });
  afterEach(() => jest.restoreAllMocks());

  describe("access check", () => {
    const socket = fakeSocket("s1");

    it("lets project members, Owners/Admins and 'whole project' overrides in", async () => {
      expect(await canUseReferenceBoardLive(socket as never, PROJECT)).toBe(true);
      membership({ is_admin: true, is_member: false });
      mockOverride.mockClear();
      mockOverride.mockResolvedValue("none");
      // Overrides never limit Owners and Admins (not even looked up).
      expect(await canUseReferenceBoardLive(socket as never, PROJECT)).toBe(true);
      expect(mockOverride).not.toHaveBeenCalled();
      membership({ is_admin: false, is_member: false });
      mockOverride.mockResolvedValue("whole_project");
      expect(await canUseReferenceBoardLive(socket as never, PROJECT)).toBe(true);
    });

    it("keeps out guests, people without the project, a 'none' override and phase- or task-only access", async () => {
      mockVerify.mockResolvedValueOnce(false);
      expect(await canUseReferenceBoardLive(socket as never, PROJECT)).toBe(false);

      mockOverride.mockResolvedValue("none");
      expect(await canUseReferenceBoardLive(socket as never, PROJECT)).toBe(false);

      membership({ is_admin: false, is_member: false });
      for (const level of [null, "phases", "tasks"] as const) {
        mockOverride.mockResolvedValue(level);
        expect(await canUseReferenceBoardLive(socket as never, PROJECT)).toBe(false);
      }

      membership(null);
      mockOverride.mockResolvedValue(null);
      expect(await canUseReferenceBoardLive(socket as never, PROJECT)).toBe(false);
      mockUserId.mockReturnValue(null);
      expect(await canUseReferenceBoardLive(socket as never, PROJECT)).toBe(false);
    });

    it("refuses to join, and logs it, without access", async () => {
      mockVerify.mockResolvedValue(false);
      const io = fakeIo(() => [socket]);
      await on_reference_board_join(io as never, socket as never, { project_id: PROJECT });
      expect(socket.join).not.toHaveBeenCalled();
      expect(logUnauthorizedSocketAccess).toHaveBeenCalledWith(socket, "REFERENCE_BOARD_JOIN", "project", PROJECT);
      expect(io.toAll).not.toHaveBeenCalled();
    });

    it("ignores a join without a valid project id", async () => {
      const io = fakeIo(() => [socket]);
      await on_reference_board_join(io as never, socket as never, { project_id: "not-a-uuid" });
      await on_reference_board_join(io as never, socket as never, null);
      expect(mockVerify).not.toHaveBeenCalled();
      expect(socket.join).not.toHaveBeenCalled();
    });
  });

  describe("cursors", () => {
    let sender: IFakeSocket;
    let other: IFakeSocket;
    let io: ReturnType<typeof fakeIo>;

    beforeEach(async () => {
      sender = fakeSocket("s1");
      other = fakeSocket("s2");
      io = fakeIo(() => [sender, other]);
      await on_reference_board_join(io as never, sender as never, { project_id: PROJECT });
    });

    it("joins the board's room and tells everyone on it who is there", async () => {
      expect(sender.rooms.has(ROOM)).toBe(true);
      expect(io.toAll).toHaveBeenLastCalledWith(ROOM, PRESENCE, {
        project_id: PROJECT,
        users: [{ user_id: "u1", name: "Omar", avatar_url: null }],
      });
    });

    it("relays a position to the others on the board only, never back to the sender", () => {
      on_reference_board_cursor(io as never, sender as never, { project_id: PROJECT, x: 120.5, y: -40 });
      expect(sender.to).toHaveBeenCalledWith(ROOM);
      expect(sender.toRoom).toHaveBeenCalledWith(ROOM, CURSOR, {
        project_id: PROJECT,
        socket_id: "s1",
        user_id: "u1",
        name: "Omar",
        avatar_url: null,
        x: 120.5,
        y: -40,
      });
      // Nothing goes through io.to(room), which would include the sender.
      expect(io.toAll).not.toHaveBeenCalledWith(ROOM, CURSOR, expect.anything());
    });

    it("drops updates sent faster than the limit", () => {
      on_reference_board_cursor(io as never, sender as never, { project_id: PROJECT, x: 1, y: 1 });
      now += CURSOR_MIN_INTERVAL_MS - 1;
      on_reference_board_cursor(io as never, sender as never, { project_id: PROJECT, x: 2, y: 2 });
      expect(sender.toRoom).toHaveBeenCalledTimes(1);
      now += 1;
      on_reference_board_cursor(io as never, sender as never, { project_id: PROJECT, x: 3, y: 3 });
      expect(sender.toRoom).toHaveBeenCalledTimes(2);
      expect(sender.toRoom).toHaveBeenLastCalledWith(ROOM, CURSOR, expect.objectContaining({ x: 3, y: 3 }));
    });

    it("relays nothing for a board the socket did not join, or for a bad position", () => {
      on_reference_board_cursor(io as never, other as never, { project_id: PROJECT, x: 1, y: 1 });
      expect(other.toRoom).not.toHaveBeenCalled();
      for (const bad of [{ x: "1", y: 2 }, { x: Number.NaN, y: 2 }, { x: 1e12, y: 2 }, {}]) {
        now += 100;
        on_reference_board_cursor(io as never, sender as never, { project_id: PROJECT, ...bad });
      }
      expect(sender.toRoom).not.toHaveBeenCalled();
    });

    it("hides the cursor when the pointer leaves the board", () => {
      on_reference_board_cursor(io as never, sender as never, { project_id: PROJECT, hidden: true });
      expect(sender.toRoom).toHaveBeenCalledWith(ROOM, CURSOR_LEAVE, { project_id: PROJECT, socket_id: "s1" });
    });

    it("removes the cursor and updates the list when someone leaves or disconnects", async () => {
      await on_reference_board_join(io as never, other as never, { project_id: PROJECT });
      mockQuery.mockClear();

      await on_reference_board_leave(io as never, other as never, { project_id: PROJECT });
      expect(other.rooms.has(ROOM)).toBe(false);
      expect(other.toRoom).toHaveBeenCalledWith(ROOM, CURSOR_LEAVE, { project_id: PROJECT, socket_id: "s2" });
      expect(io.toAll).toHaveBeenLastCalledWith(ROOM, PRESENCE, expect.objectContaining({ users: [expect.objectContaining({ user_id: "u1" })] }));

      // Closing the tab: still in the room while disconnecting, but left out of the list.
      await on_reference_board_disconnecting(io as never, sender as never);
      expect(sender.toRoom).toHaveBeenCalledWith(ROOM, CURSOR_LEAVE, { project_id: PROJECT, socket_id: "s1" });
      expect(io.toAll).toHaveBeenLastCalledWith(ROOM, PRESENCE, { project_id: PROJECT, users: [] });
      // Cursors are never written anywhere.
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it("only reads from the database (cursors are never stored)", () => {
      mockQuery.mock.calls.forEach(([sql]) => expect(String(sql).trim().toUpperCase().startsWith("SELECT")).toBe(true));
    });
  });

  describe("View as guard for cursor moves", () => {
    const guardedSocket = (viewAs: boolean) => {
      const session = { viewAs: viewAs ? { target: "x" } : undefined, reload: jest.fn((done: () => void) => done()) };
      const middlewares: Array<(packet: unknown[], next: () => void) => void> = [];
      const socket = { request: { session }, use: jest.fn(fn => middlewares.push(fn)) };
      registerViewAsSocketGuard(socket as never);
      return { session, run: (event: string) => new Promise<boolean>(resolve => {
        let passed = false;
        middlewares[0]([event, {}], () => {
          passed = true;
        });
        setImmediate(() => resolve(passed));
      }) };
    };

    it("drops cursor moves in a View as session", async () => {
      const { run } = guardedSocket(true);
      expect(await run(CURSOR)).toBe(false);
      expect(await run(CURSOR)).toBe(false);
    });

    it("reads the session for cursor moves at most every few seconds, and for other events every time", async () => {
      const { session, run } = guardedSocket(false);
      expect(await run(CURSOR)).toBe(true);
      expect(await run(CURSOR)).toBe(true);
      expect(session.reload).toHaveBeenCalledTimes(1);
      expect(await run(SocketEvents.TASK_NAME_CHANGE.toString())).toBe(true);
      expect(session.reload).toHaveBeenCalledTimes(2);
      now += VIEW_AS_RECHECK_MS;
      expect(await run(CURSOR)).toBe(true);
      expect(session.reload).toHaveBeenCalledTimes(3);
    });
  });
});
