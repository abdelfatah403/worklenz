/**
 * "View as": every query of a View as request runs in a READ ONLY transaction (config/db.ts), so a
 * GET handler with a side effect cannot write activity logs, notifications or task changes.
 */

const mockClientQuery = jest.fn();
const mockClientRelease = jest.fn();
const mockPoolQuery = jest.fn();

jest.mock("pg", () => {
  class Pool {
    query = (...args: unknown[]) => mockPoolQuery(...args);
    on = jest.fn();
    connect = jest.fn(async () => ({ query: mockClientQuery, release: mockClientRelease }));
  }
  return { __esModule: true, default: { Pool, types: { setTypeParser: jest.fn() }, native: null } };
});

import db from "../config/db";
import { runInViewAsContext } from "../shared/view-as-context";

const CONTEXT = { actorUserId: "a", targetUserId: "t", targetTeamMemberId: "tm" };

describe("read-only database while viewing as someone", () => {
  beforeEach(() => {
    mockClientQuery.mockImplementation(async (sql: string) => ({ rows: sql === "SELECT 1" ? [{ ok: 1 }] : [] }));
    mockPoolQuery.mockResolvedValue({ rows: [{ ok: 1 }] });
  });

  it("uses the pool directly outside View as", async () => {
    await db.query("SELECT 1");
    expect(mockPoolQuery).toHaveBeenCalledWith("SELECT 1", undefined);
    expect(mockClientQuery).not.toHaveBeenCalled();
  });

  it("wraps each query in BEGIN TRANSACTION READ ONLY ... COMMIT inside View as", async () => {
    const result = await runInViewAsContext(CONTEXT, () => db.query("SELECT 1"));
    expect(result.rows).toEqual([{ ok: 1 }]);
    expect(mockPoolQuery).not.toHaveBeenCalled();
    expect(mockClientQuery.mock.calls.map(([sql]) => sql)).toEqual(["BEGIN TRANSACTION READ ONLY", "SELECT 1", "COMMIT"]);
    expect(mockClientRelease).toHaveBeenCalledWith(false);
  });

  it("rolls back and rethrows when the statement tries to write", async () => {
    mockClientQuery.mockImplementation(async (sql: string) => {
      if (sql.startsWith("INSERT")) throw new Error("cannot execute INSERT in a read-only transaction");
      return { rows: [] };
    });
    await expect(runInViewAsContext(CONTEXT, () => db.query("INSERT INTO x VALUES (1)"))).rejects.toThrow("read-only");
    expect(mockClientQuery.mock.calls.map(([sql]) => sql)).toEqual([
      "BEGIN TRANSACTION READ ONLY",
      "INSERT INTO x VALUES (1)",
      "ROLLBACK",
    ]);
  });

  it("makes pooled clients read-only until they are released", async () => {
    const client = await runInViewAsContext(CONTEXT, () => db.connect());
    expect(mockClientQuery).toHaveBeenCalledWith("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    client.release();
    await new Promise((resolve) => setImmediate(resolve));
    expect(mockClientQuery).toHaveBeenLastCalledWith("SET SESSION CHARACTERISTICS AS TRANSACTION READ WRITE");
    expect(mockClientRelease).toHaveBeenCalled();
  });
});
