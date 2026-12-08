jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
    pool: { connect: jest.fn() },
  },
}));

jest.mock("../shared/storage", () => ({
  __esModule: true,
  deleteObject: jest.fn(),
  getProjectFileStorageKey: jest.fn(() => "key"),
}));

jest.mock("../shared/project-file-versions", () => ({
  __esModule: true,
  getAllReplacementObjectKeys: jest.fn(async () => []),
}));

import db from "../config/db";
import {
  isTrashItemType,
  listTrash,
  purgeItem,
  restoreItem,
  trashClient,
  trashProject,
  trashProjectFile,
  trashTasks,
} from "../services/trash-service";
import { createQueryResult } from "./utils/db-mock";

const mockedQuery = db.query as jest.Mock;
const mockedConnect = (db as unknown as { pool: { connect: jest.Mock } }).pool.connect;

/** A pg client whose query() answers from `answers` in order (BEGIN/COMMIT/ROLLBACK answer themselves). */
const mockTransaction = (answers: unknown[]) => {
  const queue = [...answers];
  const client = {
    query: jest.fn(async (sql: string) => {
      if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql)) return createQueryResult([]);
      const next = queue.shift();
      if (next instanceof Error) throw next;
      return next ?? createQueryResult([]);
    }),
    release: jest.fn(),
  };
  mockedConnect.mockResolvedValueOnce(client);
  return client;
};

describe("trash-service", () => {
  beforeEach(() => {
    mockedQuery.mockReset();
    mockedConnect.mockReset();
  });

  it("only accepts the five known item types", () => {
    ["project", "task", "client", "document", "file"].forEach(type => expect(isTrashItemType(type)).toBe(true));
    ["", "projects", "users", undefined, null, 5].forEach(type => expect(isTrashItemType(type)).toBe(false));
  });

  describe("trashProject", () => {
    it("archives the project for every team member, remembers the previous archive state and stamps it", async () => {
      const client = mockTransaction([
        createQueryResult([{ archived_for_team: false, archived_user_ids: ["u9"] }]),
        createQueryResult([]),
        createQueryResult([]),
      ]);

      await expect(trashProject("p1", "t1", "u1")).resolves.toBe(true);

      const sql = client.query.mock.calls.map(call => String(call[0]));
      expect(sql.some(text => /INSERT INTO archived_projects/.test(text))).toBe(true);
      const stamp = client.query.mock.calls.find(call => /SET deleted_at = NOW\(\)/.test(String(call[0])));
      expect(stamp?.[1]).toEqual(["p1", "t1", "u1", false, ["u9"]]);
      expect(client.release).toHaveBeenCalled();
    });

    it("does nothing for a project that is missing, in another team, or already in the trash", async () => {
      const client = mockTransaction([createQueryResult([])]);

      await expect(trashProject("p1", "t1", "u1")).resolves.toBe(false);
      expect(client.query.mock.calls.map(call => String(call[0])).some(text => /UPDATE projects/.test(text))).toBe(false);
    });
  });

  describe("trashTasks", () => {
    it("returns early without touching the database when there is nothing to delete", async () => {
      await expect(trashTasks([], "t1", "u1")).resolves.toEqual([]);
      expect(mockedQuery).not.toHaveBeenCalled();
    });

    it("archives the tasks and their subtasks, scoped to the team, and returns the moved ids", async () => {
      mockedQuery.mockResolvedValueOnce(createQueryResult([{ id: "a" }, { id: "b" }]));

      await expect(trashTasks(["a"], "t1", "u1")).resolves.toEqual(["a", "b"]);

      const [sql, params] = mockedQuery.mock.calls[0];
      expect(String(sql)).toMatch(/WITH RECURSIVE subtree/);
      expect(String(sql)).toMatch(/trashed_prev_archived = archived/);
      expect(params).toEqual([["a"], "t1", "u1"]);
    });
  });

  it("trashClient and trashProjectFile report whether a live row was moved", async () => {
    mockedQuery.mockResolvedValueOnce(createQueryResult([{ id: "c1" }])).mockResolvedValueOnce(createQueryResult([]));

    await expect(trashClient("c1", "t1", "u1")).resolves.toBe(true);
    await expect(trashProjectFile("f1", "p1", "t1", "u1")).resolves.toBe(false);
    expect(String(mockedQuery.mock.calls[1][0])).toMatch(/status = 'trashed'/);
  });

  describe("restoreItem", () => {
    it("puts a project's archive state back exactly as it was before it was trashed", async () => {
      const client = mockTransaction([
        createQueryResult([{ prev_for_team: false, prev_user_ids: ["u9"] }]),
        createQueryResult([]),
        createQueryResult([]),
      ]);

      await expect(restoreItem("project", "p1", "t1")).resolves.toEqual({ outcome: "ok" });

      const unarchive = client.query.mock.calls.find(call => /DELETE FROM archived_projects/.test(String(call[0])));
      expect(unarchive?.[1]).toEqual(["p1", ["u9"]]);
    });

    it("answers a conflict when another active project took the name meanwhile", async () => {
      mockTransaction([
        createQueryResult([{ prev_for_team: false, prev_user_ids: [] }]),
        createQueryResult([]),
        Object.assign(new Error("duplicate"), { code: "23505" }),
      ]);

      await expect(restoreItem("project", "p1", "t1")).resolves.toEqual({ outcome: "conflict", code: "NAME_TAKEN" });
    });

    it("refuses to restore a task while its project is still in the trash", async () => {
      mockTransaction([
        createQueryResult([{ deleted_at: "2026-01-01", parent_task_id: null, project_deleted_at: "2026-01-02", parent_deleted_at: null }]),
      ]);

      await expect(restoreItem("task", "t-1", "t1")).resolves.toEqual({ outcome: "blocked", code: "PROJECT_IN_TRASH" });
    });

    it("refuses to restore a subtask while its parent task is still in the trash", async () => {
      mockTransaction([
        createQueryResult([{ deleted_at: "2026-01-01", parent_task_id: "parent", project_deleted_at: null, parent_deleted_at: "2026-01-01" }]),
      ]);

      await expect(restoreItem("task", "t-1", "t1")).resolves.toEqual({ outcome: "blocked", code: "PARENT_IN_TRASH" });
    });

    it("answers not_found for an id that is not in the trash (or belongs to another team)", async () => {
      mockedQuery.mockResolvedValueOnce(createQueryResult([]));

      await expect(restoreItem("client", "c1", "t1")).resolves.toEqual({ outcome: "not_found" });
    });
  });

  describe("purgeItem", () => {
    it("tells the user a client that is still referenced cannot be deleted, instead of failing with a 500", async () => {
      mockedQuery.mockRejectedValueOnce(Object.assign(new Error("fk"), { code: "23503" }));

      await expect(purgeItem("client", "c1", "t1")).resolves.toEqual({ outcome: "conflict", code: "IN_USE" });
    });

    it("only ever deletes rows that are already in the trash", async () => {
      mockedQuery.mockResolvedValueOnce(createQueryResult([]));

      await expect(purgeItem("client", "c1", "t1")).resolves.toEqual({ outcome: "not_found" });
      expect(String(mockedQuery.mock.calls[0][0])).toMatch(/deleted_at IS NOT NULL/);
    });
  });

  it("listTrash scopes to the team, clamps the page size and escapes LIKE wildcards in the search", async () => {
    mockedQuery.mockResolvedValueOnce(createQueryResult([])).mockResolvedValueOnce(createQueryResult([{ total: 0 }]));

    await listTrash({ teamId: "t1", type: "task", search: "50%_off", page: 0, size: 5000 });

    const [, params] = mockedQuery.mock.calls[0];
    expect(params.slice(0, 3)).toEqual(["t1", "task", "%50\\%\\_off%"]);
    expect(params.slice(-2)).toEqual([100, 0]);
  });
});
