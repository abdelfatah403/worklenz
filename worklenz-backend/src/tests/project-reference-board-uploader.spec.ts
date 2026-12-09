import { AddressInfo } from "net";
import { Server } from "http";
import express from "express";

import db from "../config/db";
import projectReferenceBoardApiRouter from "../routes/apis/project-reference-board-api-router";

jest.mock("../config/db", () => ({ query: jest.fn() }));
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
jest.mock("../middlewares/verify-project-access", () => ({
  verifyNonGuestProjectAccess: () => (_req: unknown, _res: unknown, next: express.NextFunction) => next(),
}));

const mockQuery = db.query as jest.Mock;

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const ITEM_ID = "44444444-4444-4444-8444-444444444444";

const itemRow = (overrides: Record<string, unknown> = {}) => ({
  id: ITEM_ID,
  type: "image",
  x: 0,
  y: 0,
  width: 320,
  height: 240,
  z_index: 1,
  data: { image_id: "55555555-5555-4555-8555-555555555555" },
  created_by: USER_ID,
  created_at: "2026-12-09T08:00:00.000Z",
  updated_at: "2026-12-09T08:00:00.000Z",
  created_by_name: "Kareem Salah",
  created_by_avatar: "https://example.test/avatar.png",
  ...overrides,
});

/** The queries a request ran, found by what they read or write. */
const queriesMatching = (pattern: RegExp) =>
  mockQuery.mock.calls.filter(([sql]) => typeof sql === "string" && pattern.test(sql));

describe("reference board items carry who added them", () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as unknown as { user: { id: string } }).user = { id: USER_ID };
      next();
    });
    app.use("/projects/:projectId/reference-board", projectReferenceBoardApiRouter);
    server = app.listen(0);
    await new Promise(resolve => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/projects/${PROJECT_ID}/reference-board`;
  });

  afterAll(async () => {
    await new Promise(resolve => server.close(resolve));
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("returns the uploader's name and avatar with every item, read with one join", async () => {
    const gone = itemRow({
      id: "66666666-6666-4666-8666-666666666666",
      created_by: null,
      created_by_name: null,
      created_by_avatar: null,
    });
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("SELECT") && sql.includes("created_by_name")) return { rowCount: 2, rows: [itemRow(), gone] };
      return { rowCount: 0, rows: [] };
    });

    const res = await fetch(baseUrl);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.body.items).toEqual([itemRow(), gone]);
    expect(body.body.items[0]).toMatchObject({ created_by_name: "Kareem Salah", created_by_avatar: "https://example.test/avatar.png" });
    expect(body.body.items[1]).toMatchObject({ created_by_name: null, created_by_avatar: null });

    // One query for all items (no query per item), joining the users table.
    const itemQueries = queriesMatching(/SELECT[\s\S]*FROM project_reference_items i\s+LEFT JOIN/);
    expect(itemQueries).toHaveLength(1);
    // The whole request: the clean-up of unused files, the items and the comments, whatever the item count.
    expect(mockQuery).toHaveBeenCalledTimes(3);
    const [sql, params] = itemQueries[0];
    expect(sql).toMatch(/LEFT JOIN users u ON u\.id = i\.created_by/);
    expect(sql).toMatch(/u\.name AS created_by_name/);
    expect(sql).toMatch(/u\.avatar_url AS created_by_avatar/);
    expect(sql).toMatch(/ORDER BY i\.z_index, i\.created_at/);
    expect(params).toEqual([PROJECT_ID]);
  });

  it("returns the new items with the uploader's name and avatar", async () => {
    mockQuery.mockResolvedValue({ rowCount: 1, rows: [itemRow()] });

    const res = await fetch(`${baseUrl}/items`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: [{ id: ITEM_ID, type: "image", x: 0, y: 0, width: 320, height: 240, z_index: 1, data: {} }],
      }),
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.body).toEqual([itemRow()]);
    expect(mockQuery).toHaveBeenCalledTimes(1);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO project_reference_items/);
    expect(sql).toMatch(/LEFT JOIN users u ON u\.id = ins\.created_by/);
    expect(sql).toMatch(/u\.name AS created_by_name/);
    // The uploader is the signed-in user, never a value from the request body.
    expect(params[2]).toBe(USER_ID);
  });
});
