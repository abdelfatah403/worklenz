import { AddressInfo } from "net";
import { Server } from "http";
import express from "express";

import db from "../config/db";
import projectReferenceBoardApiRouter from "../routes/apis/project-reference-board-api-router";
import { IO } from "../shared/io";
import { SocketEvents } from "../socket.io/events";
import { referenceBoardRoom } from "../socket.io/commands/on-reference-board-presence";
import { uploadBuffer } from "../shared/storage";

jest.mock("../config/db", () => ({ __esModule: true, default: { query: jest.fn() }, query: jest.fn() }));
jest.mock("../shared/storage", () => ({
  getRootDir: () => "test-root",
  uploadBuffer: jest.fn(),
  uploadFile: jest.fn(),
  deleteObject: jest.fn(),
  getObjectBuffer: jest.fn(),
  getObjectSize: jest.fn(),
  getObjectStream: jest.fn(),
}));
jest.mock("../shared/project-access", () => ({ getProjectAccessForRequest: jest.fn() }));
jest.mock("../shared/utils", () => ({ log_error: jest.fn() }));
jest.mock("../socket.io/authorization", () => ({
  verifyNonGuestProjectAccessSocket: jest.fn(),
  logUnauthorizedSocketAccess: jest.fn(),
}));
jest.mock("../shared/project-access-overrides", () => ({
  ACCESS_OVERRIDE_LEVELS: { WHOLE_PROJECT: "whole_project", PHASES: "phases", TASKS: "tasks", NONE: "none" },
  resolveUserOverrideLevel: jest.fn(),
}));
jest.mock("../middlewares/verify-project-access", () => ({
  verifyNonGuestProjectAccess: () => (_req: unknown, _res: unknown, next: express.NextFunction) => next(),
}));

const mockQuery = (db as unknown as { query: jest.Mock }).query;
const mockUpload = uploadBuffer as jest.Mock;

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_PROJECT_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_USER_ID = "77777777-7777-4777-8777-777777777777";
const ITEM_ID = "44444444-4444-4444-8444-444444444444";
const IMAGE_ID = "55555555-5555-4555-8555-555555555555";
const COMMENT_ID = "88888888-8888-4888-8888-888888888888";
const CHANGE = SocketEvents.REFERENCE_BOARD_CHANGE.toString();
const ROOM = referenceBoardRoom(PROJECT_ID);

const itemRow = (overrides: Record<string, unknown> = {}) => ({
  id: ITEM_ID,
  type: "image",
  x: 10,
  y: 20,
  width: 320,
  height: 240,
  z_index: 1,
  data: { image_id: IMAGE_ID },
  created_by: USER_ID,
  created_at: "2026-12-13T08:00:00.000Z",
  updated_at: "2026-12-13T08:00:00.000Z",
  created_by_name: "Kareem Salah",
  created_by_avatar: "https://example.test/avatar.png",
  ...overrides,
});

interface IFakeSocket {
  id: string;
  rooms: Set<string>;
  request: { session: { passport: { user: { id: string } } } };
  received: { event: string; payload: Record<string, unknown> }[];
}

const fakeSocket = (id: string, userId: string, rooms: string[]): IFakeSocket => ({
  id,
  rooms: new Set([id, ...rooms]),
  request: { session: { passport: { user: { id: userId } } } },
  received: [],
});

/**
 * A stand-in Socket.IO server with real room semantics: `to(room)` reaches the sockets that are in
 * that room, `except(id)` leaves one out. `emits` counts the broadcasts.
 */
const fakeIo = (sockets: IFakeSocket[]) => {
  const emits: { room: string; except: string[]; event: string; payload: Record<string, unknown> }[] = [];
  const operator = (room: string, except: string[]) => ({
    except: (id: string) => operator(room, [...except, id]),
    emit: (event: string, payload: Record<string, unknown>) => {
      emits.push({ room, except, event, payload });
      sockets
        .filter(socket => socket.rooms.has(room) && !except.includes(socket.id))
        .forEach(socket => socket.received.push({ event, payload }));
    },
  });
  return {
    emits,
    server: {
      to: (room: string) => operator(room, []),
      sockets: { sockets: new Map(sockets.map(socket => [socket.id, socket])) },
    },
  };
};

describe("reference board live sync: the server tells the others on a board about saved changes", () => {
  let server: Server;
  let baseUrl: string;
  let isViewAs = false;
  let sender: IFakeSocket;
  let peer: IFakeSocket;
  let sameUserOtherTab: IFakeSocket;
  let otherBoard: IFakeSocket;
  let notJoined: IFakeSocket;
  let io: ReturnType<typeof fakeIo>;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const request = req as unknown as { user: { id: string }; viewAsActor?: { id: string } };
      request.user = { id: USER_ID };
      if (isViewAs) request.viewAsActor = { id: OTHER_USER_ID };
      next();
    });
    app.use("/projects/:projectId/reference-board", projectReferenceBoardApiRouter);
    server = app.listen(0);
    await new Promise(resolve => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/projects/${PROJECT_ID}/reference-board`;
  });

  afterAll(async () => {
    IO.setInstance(null as unknown as Parameters<typeof IO.setInstance>[0]);
    await new Promise(resolve => server.close(resolve));
  });

  beforeEach(() => {
    jest.clearAllMocks();
    isViewAs = false;
    sender = fakeSocket("socket-sender", USER_ID, [ROOM]);
    peer = fakeSocket("socket-peer", OTHER_USER_ID, [ROOM]);
    sameUserOtherTab = fakeSocket("socket-second-tab", USER_ID, [ROOM]);
    otherBoard = fakeSocket("socket-other-board", OTHER_USER_ID, [referenceBoardRoom(OTHER_PROJECT_ID)]);
    // Connected, in the project's task room, but never passed the board's access check.
    notJoined = fakeSocket("socket-not-joined", OTHER_USER_ID, [PROJECT_ID]);
    io = fakeIo([sender, peer, sameUserOtherTab, otherBoard, notJoined]);
    IO.setInstance(io.server as unknown as Parameters<typeof IO.setInstance>[0]);
  });

  const send = (path: string, method: string, body: unknown, socketId: string | null = sender.id) =>
    fetch(`${baseUrl}${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(socketId ? { "X-Board-Socket-Id": socketId } : {}) },
      body: JSON.stringify(body),
    });

  const createBody = { items: [{ id: ITEM_ID, type: "image", x: 10, y: 20, width: 320, height: 240, z_index: 1, data: { image_id: IMAGE_ID } }] };

  it("create: room members get the saved rows (uploader name and avatar, no file bytes); the sender does not", async () => {
    mockQuery.mockResolvedValue({ rowCount: 1, rows: [itemRow()] });

    const res = await send("/items", "POST", createBody);

    expect(res.status).toBe(200);
    expect(io.emits).toHaveLength(1);
    expect(io.emits[0].room).toBe(ROOM);
    const expected = {
      event: CHANGE,
      payload: { project_id: PROJECT_ID, sender_socket_id: sender.id, type: "items_created", items: [itemRow()] },
    };
    expect(peer.received).toEqual([expected]);
    // The same person's other tab is another client: it is told too.
    expect(sameUserOtherTab.received).toEqual([expected]);
    expect(sender.received).toEqual([]);
    const item = (peer.received[0].payload.items as Record<string, unknown>[])[0];
    expect(item).toMatchObject({ created_by_name: "Kareem Salah", created_by_avatar: "https://example.test/avatar.png" });
    expect(item.data).toEqual({ image_id: IMAGE_ID });
  });

  it("only sockets in the board's room receive it: not another board, not a socket that never joined", async () => {
    mockQuery.mockResolvedValue({ rowCount: 1, rows: [itemRow()] });

    await send("/items", "POST", createBody);

    expect(otherBoard.received).toEqual([]);
    expect(notJoined.received).toEqual([]);
    expect(io.emits.every(emit => emit.room === ROOM)).toBe(true);
  });

  it("update: broadcasts the whole saved rows after the write", async () => {
    const saved = itemRow({ x: 500, y: 600, updated_at: "2026-12-13T09:00:00.000Z" });
    mockQuery.mockResolvedValue({ rowCount: 1, rows: [saved] });

    const res = await send("/items", "PUT", { items: [{ id: ITEM_ID, x: 500, y: 600 }] });
    const body = await res.json();

    expect(res.status).toBe(200);
    // The answer to the writer is unchanged.
    expect(body.body).toEqual({ updated: 1 });
    const [sql] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/UPDATE project_reference_items i/);
    expect(sql).toMatch(/LEFT JOIN users u ON u\.id = upd\.created_by/);
    expect(peer.received).toEqual([
      { event: CHANGE, payload: { project_id: PROJECT_ID, sender_socket_id: sender.id, type: "items_updated", items: [saved] } },
    ]);
    expect(sender.received).toEqual([]);
  });

  it("delete (also the eraser's path): broadcasts the ids the database really removed", async () => {
    mockQuery.mockResolvedValue({ rowCount: 1, rows: [{ id: ITEM_ID }] });

    const res = await send("/items/delete", "POST", { ids: [ITEM_ID, "99999999-9999-4999-8999-999999999999"] });

    expect(res.status).toBe(200);
    expect(peer.received).toEqual([
      { event: CHANGE, payload: { project_id: PROJECT_ID, sender_socket_id: sender.id, type: "items_deleted", ids: [ITEM_ID] } },
    ]);
    expect(sender.received).toEqual([]);
  });

  it("upload: the file upload alone tells nobody; the image item created with it does", async () => {
    mockUpload.mockResolvedValue("stored");
    mockQuery.mockImplementation(async (sql: string) =>
      sql.includes("SELECT team_id") ? { rowCount: 1, rows: [{ team_id: "team" }] } : { rowCount: 1, rows: [itemRow()] }
    );
    const form = new FormData();
    // The first bytes of a PNG file.
    form.append("file", new Blob([Buffer.from("89504e470d0a1a0a0000000d49484452", "hex")]), "image");

    const upload = await fetch(`${baseUrl}/images`, { method: "POST", body: form, headers: { "X-Board-Socket-Id": sender.id } });
    expect(upload.status).toBe(200);
    expect(io.emits).toEqual([]);

    await send("/items", "POST", createBody);
    expect(peer.received).toHaveLength(1);
    expect(peer.received[0].payload).toMatchObject({ type: "items_created", items: [{ data: { image_id: IMAGE_ID } }] });
  });

  it("comments: saved and deleted comments are broadcast too", async () => {
    const comment = { id: COMMENT_ID, parent_id: null, x: 1, y: 2, body: "Hi", is_resolved: false, created_by: USER_ID, author_name: "Kareem Salah" };
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO project_reference_comments")) return { rowCount: 1, rows: [{ id: COMMENT_ID }] };
      if (sql.includes("SELECT created_by FROM project_reference_comments")) return { rowCount: 1, rows: [{ created_by: USER_ID }] };
      return { rowCount: 1, rows: [comment] };
    });

    await send("/comments", "POST", { body: "Hi", x: 1, y: 2 });
    await send(`/comments/${COMMENT_ID}`, "PUT", { is_resolved: true });
    await send(`/comments/${COMMENT_ID}`, "DELETE", {});

    expect(peer.received.map(message => message.payload.type)).toEqual(["comment_saved", "comment_saved", "comment_deleted"]);
    expect(peer.received[0].payload.comment).toEqual(comment);
    expect(peer.received[2].payload.id).toBe(COMMENT_ID);
    expect(sender.received).toEqual([]);
  });

  it("no broadcast when the write fails", async () => {
    mockQuery.mockRejectedValue(new Error("database is down"));

    const created = await send("/items", "POST", createBody);
    const updated = await send("/items", "PUT", { items: [{ id: ITEM_ID, x: 1 }] });
    const deleted = await send("/items/delete", "POST", { ids: [ITEM_ID] });

    // The controllers' error handler answers with `done: false`.
    for (const res of [created, updated, deleted]) expect((await res.json()).done).toBe(false);
    expect(io.emits).toEqual([]);
  });

  it("no broadcast for a refused request or one that changed nothing", async () => {
    mockQuery.mockResolvedValue({ rowCount: 0, rows: [] });

    const invalid = await send("/items", "POST", { items: [{ type: "nonsense" }] });
    await send("/items", "PUT", { items: [{ id: ITEM_ID, x: 1 }] });
    await send("/items/delete", "POST", { ids: [ITEM_ID] });

    expect(invalid.status).toBe(400);
    expect(io.emits).toEqual([]);
  });

  it("a socket id that is not the writer's own socket on this board excludes nobody", async () => {
    mockQuery.mockResolvedValue({ rowCount: 1, rows: [itemRow()] });

    // Somebody else's socket, a socket on another board, an unknown one, and none at all.
    for (const socketId of [peer.id, otherBoard.id, "no-such-socket", null]) {
      await send("/items", "POST", createBody, socketId);
    }

    expect(peer.received).toHaveLength(4);
    expect(sender.received).toHaveLength(4);
    expect(peer.received.every(message => message.payload.sender_socket_id === null)).toBe(true);
  });

  it("a read-only View as request never broadcasts", async () => {
    isViewAs = true;
    mockQuery.mockResolvedValue({ rowCount: 1, rows: [itemRow()] });

    await send("/items", "POST", createBody);

    expect(io.emits).toEqual([]);
  });
});
