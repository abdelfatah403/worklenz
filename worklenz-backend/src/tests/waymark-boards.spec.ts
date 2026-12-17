/**
 * Waymark project tab: the access list and the board save rules (revision lock, no-op save,
 * ownership by project). The database is mocked; the same rules were also run against a real
 * Postgres during development.
 */

jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn(), pool: { connect: jest.fn() } },
}));

jest.mock("../shared/utils", () => ({ log_error: jest.fn() }));

import db from "../config/db";
import ProjectWaymarkController from "../controllers/project-waymark-controller";
import { canManageWaymarkAccess, hasWaymarkAccess, requireWaymarkAccess } from "../shared/waymark/waymark-access";
import { createMockRequest, createMockResponse } from "./utils/express-mock";
import { createQueryResult } from "./utils/db-mock";

const mockedQuery = db.query as jest.Mock;

const PROJECT = "00000000-0000-4000-8000-0000000000a1";
const BOARD = "00000000-0000-4000-8000-0000000000b1";
const EMPTY_BOARD = { version: 1, title: "One Day Pack", nodes: [], edges: [] };

const row = (revision: number, board: unknown = EMPTY_BOARD) => ({
  id: BOARD,
  revision,
  updated_at: new Date("2026-12-17T10:00:00Z"),
  board,
});

const request = (body: Record<string, unknown>) =>
  createMockRequest({ params: { projectId: PROJECT, boardId: BOARD }, body });

describe("Waymark access list", () => {
  it("lets only a listed member in", async () => {
    mockedQuery.mockResolvedValueOnce(createQueryResult([{ "?column?": 1 }]));
    await expect(hasWaymarkAccess({ team_id: "t", team_member_id: "m" })).resolves.toBe(true);

    mockedQuery.mockResolvedValueOnce(createQueryResult([]));
    await expect(hasWaymarkAccess({ team_id: "t", team_member_id: "m" })).resolves.toBe(false);
  });

  it("denies without asking the database when the session has no team member", async () => {
    await expect(hasWaymarkAccess({ team_id: "t" })).resolves.toBe(false);
    await expect(hasWaymarkAccess(undefined)).resolves.toBe(false);
    expect(mockedQuery).not.toHaveBeenCalled();
  });

  it("only an owner or an admin may edit the list", () => {
    expect(canManageWaymarkAccess({ owner: true })).toBe(true);
    expect(canManageWaymarkAccess({ is_admin: true })).toBe(true);
    expect(canManageWaymarkAccess({})).toBe(false);
    expect(canManageWaymarkAccess(undefined)).toBe(false);
  });

  it("answers 403 to a member who is not listed", async () => {
    mockedQuery.mockResolvedValueOnce(createQueryResult([]));
    const res = createMockResponse();
    const next = jest.fn();
    await requireWaymarkAccess(
      createMockRequest({ user: { team_id: "t", team_member_id: "m" } }),
      res,
      next
    );
    expect(res.statusCode).toBe(403);
    expect(next).not.toHaveBeenCalled();
  });
});

describe("Waymark board save", () => {
  it("saves with the current revision and bumps it", async () => {
    const next = { ...EMPTY_BOARD, nodes: [] , title: "Renamed" };
    mockedQuery
      .mockResolvedValueOnce(createQueryResult([row(3)]))
      .mockResolvedValueOnce(createQueryResult([row(4, next)]));
    const res = createMockResponse();
    await ProjectWaymarkController.save(request({ revision: 3, board: next }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.body.revision).toBe(4);
  });

  it("answers 409 when the caller holds an older revision", async () => {
    mockedQuery.mockResolvedValueOnce(createQueryResult([row(5)]));
    const res = createMockResponse();
    await ProjectWaymarkController.save(request({ revision: 3, board: { ...EMPTY_BOARD, title: "Other" } }), res);
    expect(res.statusCode).toBe(409);
    expect(mockedQuery).toHaveBeenCalledTimes(1);
  });

  it("answers 409 when another save wins between the read and the update", async () => {
    mockedQuery
      .mockResolvedValueOnce(createQueryResult([row(3)]))
      .mockResolvedValueOnce(createQueryResult([]));
    const res = createMockResponse();
    await ProjectWaymarkController.save(request({ revision: 3, board: { ...EMPTY_BOARD, title: "Other" } }), res);
    expect(res.statusCode).toBe(409);
  });

  it("changes nothing when the stored board is saved again, even with a stale revision", async () => {
    mockedQuery.mockResolvedValueOnce(createQueryResult([row(7)]));
    const res = createMockResponse();
    await ProjectWaymarkController.save(request({ revision: 1, board: EMPTY_BOARD }), res);
    expect(res.statusCode).toBe(200);
    expect(res.body.body.revision).toBe(7);
    expect(mockedQuery).toHaveBeenCalledTimes(1);
  });

  it("looks the board up inside the project of the URL, so another project's board is a 404", async () => {
    mockedQuery.mockResolvedValueOnce(createQueryResult([]));
    const res = createMockResponse();
    await ProjectWaymarkController.save(request({ revision: 1, board: EMPTY_BOARD }), res);
    expect(res.statusCode).toBe(404);
    expect(mockedQuery.mock.calls[0][1]).toEqual([BOARD, PROJECT]);
  });

  it("refuses an invalid board and a malformed id before touching the database", async () => {
    const bad = createMockResponse();
    await ProjectWaymarkController.save(request({ revision: 1, board: { nope: true } }), bad);
    expect(bad.statusCode).toBe(400);

    const badId = createMockResponse();
    await ProjectWaymarkController.save(
      createMockRequest({ params: { projectId: PROJECT, boardId: "../x" }, body: { revision: 1, board: EMPTY_BOARD } }),
      badId
    );
    expect(badId.statusCode).toBe(404);
    expect(mockedQuery).not.toHaveBeenCalled();
  });
});

describe("Waymark board delete", () => {
  it("needs the current revision", async () => {
    const res = createMockResponse();
    await ProjectWaymarkController.remove(request({}), res);
    expect(res.statusCode).toBe(400);
  });

  it("answers 409 when the board changed since the caller saw it", async () => {
    mockedQuery
      .mockResolvedValueOnce(createQueryResult([]))
      .mockResolvedValueOnce(createQueryResult([{ "?column?": 1 }]));
    const res = createMockResponse();
    await ProjectWaymarkController.remove(request({ revision: 2 }), res);
    expect(res.statusCode).toBe(409);
  });
});
