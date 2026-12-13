jest.mock("../config/db", () => ({
  __esModule: true,
  default: { connect: jest.fn(), query: jest.fn() },
}));

import db from "../config/db";
import ClipboardController from "../controllers/clipboard-controller";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import TaskClipboardService, { ClipboardError } from "../services/task-clipboard.service";
import { parseRestoreValuesPayload, parseTaskIds } from "../services/task-undo.service";
import {
  DEFAULT_COPY_PROJECT_OPTIONS,
  MAX_PASTE_ROOT_TASKS,
  allocateCopiedName,
  orderTreeParentsFirst,
  parseCopyProjectPayload,
  parsePastePhasePayload,
  parsePasteTasksPayload,
  pickRootTaskIds,
} from "../shared/clipboard-utils";

const id = (n: number) => `${String(n).padStart(8, "0")}-1111-4111-8111-111111111111`;

describe("clipboard payloads", () => {
  const base = { mode: "copy", task_ids: [id(1), id(2), id(1)], target_project_id: id(9) };

  it("accepts a paste, de-duplicates ids and defaults the optional targets", () => {
    const parsed = parsePasteTasksPayload(base);
    expect(parsed).toEqual({
      ok: true,
      value: { mode: "copy", task_ids: [id(1), id(2)], target_project_id: id(9), target_phase_id: null, target_group: null },
    });
  });

  it("treats a phase group as the target phase and keeps status / priority groups", () => {
    const phase = parsePasteTasksPayload({ ...base, target_group: { type: "phase", id: id(5) } });
    expect(phase.ok && phase.value).toMatchObject({ target_phase_id: id(5), target_group: null });
    const status = parsePasteTasksPayload({ ...base, mode: "cut", target_phase_id: id(5), target_group: { type: "status", id: id(6) } });
    expect(status.ok && status.value).toMatchObject({ mode: "cut", target_phase_id: id(5), target_group: { type: "status", id: id(6) } });
  });

  it.each([
    [{ ...base, mode: "move" }],
    [{ ...base, task_ids: [] }],
    [{ ...base, task_ids: ["x"] }],
    [{ ...base, task_ids: "all" }],
    [{ ...base, target_project_id: "x" }],
    [{ ...base, target_phase_id: "x" }],
    [{ ...base, target_group: { type: "assignee", id: id(1) } }],
    [{ ...base, target_group: { type: "status", id: "x" } }],
    [{ ...base, target_phase_id: id(4), target_group: { type: "phase", id: id(5) } }],
    [{ ...base, task_ids: Array.from({ length: MAX_PASTE_ROOT_TASKS + 1 }, (_, i) => id(i)) }],
    [null],
    ["copy"],
  ])("rejects an invalid paste %#", (body) => {
    expect(parsePasteTasksPayload(body).ok).toBe(false);
  });

  it("validates a phase paste", () => {
    expect(parsePastePhasePayload({ mode: "cut", phase_id: id(1), target_project_id: id(2) }).ok).toBe(true);
    expect(parsePastePhasePayload({ mode: "cut", phase_id: "1", target_project_id: id(2) }).ok).toBe(false);
    expect(parsePastePhasePayload({ mode: "x", phase_id: id(1), target_project_id: id(2) }).ok).toBe(false);
    expect(parsePastePhasePayload({ mode: "copy", phase_id: id(1) }).ok).toBe(false);
  });

  it("validates a project copy: trimmed name, defaults, and no phase assignees without phases", () => {
    expect(parseCopyProjectPayload({ name: "  New  " })).toEqual({ ok: true, value: { name: "New", options: DEFAULT_COPY_PROJECT_OPTIONS } });
    const parsed = parseCopyProjectPayload({ name: "New", options: { phases: false, tasks: false, unknown: true } });
    expect(parsed.ok && parsed.value.options).toMatchObject({ phases: false, phase_assignees: false, tasks: false, members: true });
    expect(parseCopyProjectPayload({ name: "  " }).ok).toBe(false);
    expect(parseCopyProjectPayload({ name: "x".repeat(101) }).ok).toBe(false);
    expect(parseCopyProjectPayload({ name: "New", options: { tasks: "yes" } }).ok).toBe(false);
  });

  it("validates undo payloads", () => {
    expect(parseTaskIds({ task_ids: [id(1), id(1)] })).toEqual({ ok: true, value: [id(1)] });
    expect(parseTaskIds({ task_ids: [] }).ok).toBe(false);
    expect(parseTaskIds({ task_ids: ["x"] }).ok).toBe(false);

    const ok = parseRestoreValuesPayload({ project_id: id(9), tasks: [{ id: id(1), status_id: id(2), phase_id: null, end_date: "2026-12-01T00:00:00Z", assignees: [id(3), id(3)] }] });
    expect(ok).toEqual({ ok: true, value: { project_id: id(9), tasks: [{ id: id(1), status_id: id(2), phase_id: null, end_date: "2026-12-01T00:00:00Z", assignees: [id(3)] }] } });
    for (const tasks of [
      [], [{ id: id(1) }], [{ id: "x", status_id: id(2) }], [{ id: id(1), status_id: "x" }], [{ id: id(1), phase_id: 5 }],
      [{ id: id(1), start_date: "not a date" }], [{ id: id(1), assignees: ["x"] }],
      [{ id: id(1), status_id: id(2) }, { id: id(1), status_id: id(2) }],
    ]) {
      expect(parseRestoreValuesPayload({ project_id: id(9), tasks }).ok).toBe(false);
    }
    expect(parseRestoreValuesPayload({ tasks: [{ id: id(1), status_id: id(2) }] }).ok).toBe(false);
  });
});

describe("task tree helpers", () => {
  const rows = [
    { id: "a", parent_task_id: null },
    { id: "a1", parent_task_id: "a" },
    { id: "a1x", parent_task_id: "a1" },
    { id: "b", parent_task_id: null },
    { id: "c1", parent_task_id: "c" },
    { id: "c", parent_task_id: null },
  ];

  it("drops a selected task whose ancestor is selected too", () => {
    expect(pickRootTaskIds(["a", "a1x", "b"], rows)).toEqual(["a", "b"]);
    // a subtask alone (its parent is not selected) is pasted on its own
    expect(pickRootTaskIds(["a1", "c1"], rows)).toEqual(["a1", "c1"]);
    expect(pickRootTaskIds(["a1x", "a1"], rows)).toEqual(["a1"]);
  });

  it("survives a parent cycle in bad data", () => {
    expect(pickRootTaskIds(["x"], [{ id: "x", parent_task_id: "y" }, { id: "y", parent_task_id: "x" }])).toEqual(["x"]);
  });

  it("orders a tree parents first, roots in the given order", () => {
    expect(orderTreeParentsFirst(["b", "a"], rows)).toEqual(["b", "a", "a1", "a1x"]);
    expect(orderTreeParentsFirst(["a1"], rows)).toEqual(["a1", "a1x"]);
  });
});

describe("allocateCopiedName", () => {
  it("keeps a free name and adds (copy) / (copy n) when taken, ignoring case", () => {
    expect(allocateCopiedName("Design", ["Build"])).toBe("Design");
    expect(allocateCopiedName("Design", ["design"])).toBe("Design (copy)");
    expect(allocateCopiedName("Design", ["Design", "Design (copy)"])).toBe("Design (copy 2)");
  });

  it("respects a maximum length", () => {
    const name = allocateCopiedName("x".repeat(100), ["x".repeat(100)], 100);
    expect(name).toHaveLength(100);
    expect(name.endsWith(" (copy)")).toBe(true);
  });
});

describe("clipboard service plumbing", () => {
  const makeClient = (failOn?: string) => {
    const calls: string[] = [];
    return {
      calls,
      release: jest.fn(),
      query: jest.fn(async (sql: string) => {
        calls.push(sql);
        if (failOn && sql.includes(failOn)) throw new Error("boom");
        return { rows: [], rowCount: 0 };
      }),
    };
  };

  it("commits when the work succeeds", async () => {
    const client = makeClient();
    (db.connect as jest.Mock).mockResolvedValue(client);
    await expect(TaskClipboardService.inTransaction(async () => 7)).resolves.toBe(7);
    expect(client.calls).toEqual(["BEGIN", "COMMIT"]);
    expect(client.release).toHaveBeenCalledWith(false);
  });

  it("rolls back and rethrows when the work fails", async () => {
    const client = makeClient();
    (db.connect as jest.Mock).mockResolvedValue(client);
    await expect(TaskClipboardService.inTransaction(async (c) => {
      await c.query("UPDATE tasks SET x = 1");
      throw new ClipboardError(409, "stale", "UNDO_STALE");
    })).rejects.toThrow("stale");
    expect(client.calls).toEqual(["BEGIN", "UPDATE tasks SET x = 1", "ROLLBACK"]);
    expect(client.calls).not.toContain("COMMIT");
  });

  it("discards the connection when even the rollback fails", async () => {
    const client = makeClient("ROLLBACK");
    (db.connect as jest.Mock).mockResolvedValue(client);
    await expect(TaskClipboardService.inTransaction(async () => { throw new Error("x"); })).rejects.toThrow("x");
    expect(client.release).toHaveBeenCalledWith(true);
  });

  it("turns a ClipboardError into a response and lets other errors through", () => {
    const response = TaskClipboardService.toResponse(new ClipboardError(409, "stale", "UNDO_STALE"));
    expect(response.status).toBe(409);
    expect(response.response).toMatchObject({ done: false, body: { code: "UNDO_STALE" }, message: "stale" });
    expect(() => TaskClipboardService.toResponse(new Error("db down"))).toThrow("db down");
  });
});

describe("clipboard controller", () => {
  const call = async (handler: (req: IWorkLenzRequest, res: IWorkLenzResponse) => Promise<IWorkLenzResponse>, body: unknown, user: unknown = { id: id(1), team_id: id(2) }) => {
    const out = { status: 200, body: null as unknown };
    const res = { status: (code: number) => { out.status = code; return res; }, send: (payload: unknown) => { out.body = payload; return res; } } as unknown as IWorkLenzResponse;
    await handler({ body, user, params: { id: id(3) } } as unknown as IWorkLenzRequest, res);
    return out;
  };

  it("rejects invalid bodies with 400 before any database work", async () => {
    expect((await call(ClipboardController.pasteTasks, { mode: "copy" })).status).toBe(400);
    expect((await call(ClipboardController.pastePhase, {})).status).toBe(400);
    expect((await call(ClipboardController.undoPaste, { token: "nope" })).status).toBe(400);
    expect((await call(ClipboardController.undoBulkDelete, { task_ids: [] })).status).toBe(400);
    expect((await call(ClipboardController.restoreValues, { project_id: id(1), tasks: [] })).status).toBe(400);
    expect((await call(ClipboardController.copyProject, { name: "" })).status).toBe(400);
    expect((await call(ClipboardController.moveProjectToCategory, { category_id: 5 })).status).toBe(400);
    expect(db.query).not.toHaveBeenCalled();
    expect(db.connect).not.toHaveBeenCalled();
  });

  it("answers 401 without a session", async () => {
    const body = { mode: "copy", task_ids: [id(1)], target_project_id: id(2) };
    expect((await call(ClipboardController.pasteTasks, body, null)).status).toBe(401);
    expect((await call(ClipboardController.undoPaste, { token: id(1) }, null)).status).toBe(401);
    expect((await call(ClipboardController.undoBulkDelete, { task_ids: [id(1)] }, null)).status).toBe(401);
  });
});
