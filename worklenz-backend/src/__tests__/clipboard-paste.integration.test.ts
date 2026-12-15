/**
 * Clipboard (copy / cut / paste of tasks, phases and projects) and undo, against a real, fully
 * migrated PostgreSQL database: the services and the shared access helpers run their real SQL.
 * Skipped unless TEST_CLIPBOARD_DATABASE_URL points at a DISPOSABLE database with every migration
 * applied (the test seeds its own team, with unique names, and leaves it behind).
 *
 *   TEST_CLIPBOARD_DATABASE_URL=postgres://user@host:port/db npx jest clipboard-paste.integration
 */

jest.mock("../config/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Pool } = require("pg");
  const url = process.env.TEST_CLIPBOARD_DATABASE_URL;
  return {
    __esModule: true,
    default: url ? new Pool({ connectionString: url, max: 4 }) : { query: jest.fn(), connect: jest.fn() },
  };
});
jest.mock("../shared/storage", () => ({
  __esModule: true,
  copyObject: jest.fn(async () => true),
  deleteObject: jest.fn(async () => true),
  getKey: (team: string, project: string, id: string, type: string) => `${team}/${project}/${id}.${type}`,
  getTaskAttachmentKey: (...parts: string[]) => parts.join("/"),
}));
jest.mock("../services/activity-logging.service", () => ({
  __esModule: true,
  ActivityLoggingService: { logProjectCreated: jest.fn(async () => undefined) },
}));

import { randomUUID } from "crypto";
import db from "../config/db";
import { IPassportSession } from "../interfaces/passport-session";
import ProjectCopyService, { ICopyProjectResult } from "../services/project-copy.service";
import TaskClipboardService, { IPastePhaseResult, IPasteTasksResult } from "../services/task-clipboard.service";
import TaskUndoService from "../services/task-undo.service";
import { trashTasks } from "../services/trash-service";
import { DEFAULT_COPY_PROJECT_OPTIONS, IPasteTasksPayload } from "../shared/clipboard-utils";
import * as storage from "../shared/storage";

const integration = process.env.TEST_CLIPBOARD_DATABASE_URL ? describe : describe.skip;

type PersonKey = "OWNER" | "ADMIN" | "PM" | "MEM" | "MEM_A" | "OUT" | "PH" | "SCOPED" | "GUEST";

const suffix = randomUUID().slice(0, 8);
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> =>
  (await db.query(sql, params)).rows as T[];
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T> =>
  (await q<T>(sql, params))[0];
const count = async (sql: string, params: unknown[] = []): Promise<number> =>
  Number((await one<{ count: string }>(`SELECT COUNT(*) AS count FROM (${sql}) x`, params)).count);

interface IWorld {
  teamId: string;
  roles: Record<string, string>;
  sessions: Record<PersonKey, IPassportSession>;
  A: string;
  B: string;
  phases: { A1: string; A2: string; B1: string };
  statuses: { aTodo: string; aReview: string; aDone: string; bTodo: string; bDone: string };
  tasks: { t1: string; t1s: string; t1ss: string; t2: string; t3: string };
  columns: { aK1: string; aK2: string; bK1: string };
  label: string;
  otherTeamProject: string;
  otherTeamTask: string;
}
let w: IWorld;
let sortOrder = 0;

const registerTeam = async (label: string) => {
  const result = await one<{ result: { id: string; team_id: string } }>("SELECT register_user($1::json) AS result", [
    JSON.stringify({ name: `${label} Owner`, email: `cb-owner-${label}-${suffix}@example.test`, password: "x", team_name: `${label} ${suffix}`, timezone: "UTC" }),
  ]);
  const teamId = result.result.team_id;
  const roles = Object.fromEntries(
    (await q<{ name: string; id: string }>("SELECT name, id FROM roles WHERE team_id = $1", [teamId])).map((r) => [r.name, r.id])
  );
  const ownerTm = await one<{ id: string }>("SELECT id FROM team_members WHERE team_id = $1 AND user_id = $2", [teamId, result.result.id]);
  return { teamId, roles, ownerUserId: result.result.id, ownerTeamMemberId: ownerTm.id };
};

const addPerson = async (teamId: string, roleId: string, roleName: string, name: string, isGuest = false): Promise<IPassportSession> => {
  const user = await one<{ id: string }>(
    "INSERT INTO users (name, email, timezone_id) VALUES ($1, $2, (SELECT id FROM timezones LIMIT 1)) RETURNING id",
    [name, `cb-${name.toLowerCase().replace(/\s/g, ".")}-${suffix}@example.test`]
  );
  const tm = await one<{ id: string }>(
    "INSERT INTO team_members (user_id, team_id, role_id, is_guest, active) VALUES ($1, $2, $3, $4, TRUE) RETURNING id",
    [user.id, teamId, roleId, isGuest]
  );
  return {
    id: user.id, team_id: teamId, team_member_id: tm.id, name, role_name: roleName,
    owner: false, is_admin: roleName === "Admin", is_guest: isGuest,
  } as IPassportSession;
};

const addProject = async (teamId: string, ownerId: string, name: string, key: string) =>
  (await one<{ id: string }>(
    `INSERT INTO projects (name, key, team_id, owner_id, status_id, priority_id)
     VALUES ($1, $2, $3, $4, (SELECT id FROM sys_project_statuses LIMIT 1), (SELECT id FROM sys_project_priorities LIMIT 1)) RETURNING id`,
    [name, key, teamId, ownerId]
  )).id;

const addStatus = async (projectId: string, teamId: string, name: string, category: "is_todo" | "is_doing" | "is_done", sort: number) =>
  (await one<{ id: string }>(
    `INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order)
     VALUES ($1, $2, $3, (SELECT id FROM sys_task_status_categories WHERE ${category} LIMIT 1), $4) RETURNING id`,
    [name, projectId, teamId, sort]
  )).id;

const addPhase = async (projectId: string, name: string, sort: number) =>
  (await one<{ id: string }>(
    "INSERT INTO project_phases (name, color_code, project_id, sort_index) VALUES ($1, '#4c9aff', $2, $3) RETURNING id",
    [name, projectId, sort]
  )).id;

const addTask = async (projectId: string, reporterId: string, name: string, statusId: string, parentId: string | null = null) =>
  (await one<{ id: string }>(
    `INSERT INTO tasks (name, description, project_id, reporter_id, status_id, priority_id, parent_task_id, sort_order, total_minutes)
     VALUES ($1, 'desc', $2, $3, $4, (SELECT id FROM task_priorities ORDER BY value LIMIT 1), $5, $6, 90) RETURNING id`,
    [name, projectId, reporterId, statusId, parentId, ++sortOrder]
  )).id;

const addProjectMember = async (projectId: string, teamMemberId: string | undefined, roleId: string, accessKey = "MEMBER") =>
  (await one<{ id: string }>(
    `INSERT INTO project_members (team_member_id, project_access_level_id, project_id, role_id)
     VALUES ($1, (SELECT id FROM project_access_levels WHERE key = $4), $2, $3) RETURNING id`,
    [teamMemberId, projectId, roleId, accessKey]
  )).id;

const addColumn = async (projectId: string, key: string) =>
  (await one<{ id: string }>(
    "INSERT INTO cc_custom_columns (project_id, name, key, field_type) VALUES ($1, $2, $2, 'text') RETURNING id",
    [projectId, key]
  )).id;

const seed = async (): Promise<IWorld> => {
  const team = await registerTeam("Clip");
  const { teamId, roles, ownerUserId } = team;
  const owner = { id: ownerUserId, team_id: teamId, team_member_id: team.ownerTeamMemberId, owner: true, is_admin: true, role_name: "Owner", is_guest: false } as IPassportSession;
  const sessions: Record<PersonKey, IPassportSession> = {
    OWNER: owner,
    ADMIN: await addPerson(teamId, roles.Admin, "Admin", `Admin Ann ${suffix}`),
    PM: await addPerson(teamId, roles.Member, "Member", `Pm Pat ${suffix}`),
    MEM: await addPerson(teamId, roles.Member, "Member", `Member Mona ${suffix}`),
    MEM_A: await addPerson(teamId, roles.Member, "Member", `Member Adam ${suffix}`),
    OUT: await addPerson(teamId, roles.Member, "Member", `Outsider Omar ${suffix}`),
    PH: await addPerson(teamId, roles.Member, "Member", `Phase Pia ${suffix}`),
    SCOPED: await addPerson(teamId, roles.Member, "Member", `Scoped Sam ${suffix}`),
    GUEST: await addPerson(teamId, roles.Member, "Member", `Guest Gina ${suffix}`, true),
  };
  const A = await addProject(teamId, ownerUserId, `Clip A ${suffix}`, `CA${suffix.slice(0, 3)}`);
  const B = await addProject(teamId, ownerUserId, `Clip B ${suffix}`, `CB${suffix.slice(0, 3)}`);
  // A uses phase assignees (as VOOM projects do): phase-only access and the completion guard apply there.
  await q("UPDATE projects SET phase_assignees_enabled = TRUE WHERE id = $1", [A]);
  const statuses = {
    aTodo: await addStatus(A, teamId, "To do", "is_todo", 0),
    aReview: await addStatus(A, teamId, "Review", "is_doing", 1),
    aDone: await addStatus(A, teamId, "Done", "is_done", 2),
    bTodo: await addStatus(B, teamId, "To do", "is_todo", 0),
    bDone: await addStatus(B, teamId, "Finished", "is_done", 1),
  };
  const phases = { A1: await addPhase(A, "Design", 0), A2: await addPhase(A, "Build", 1), B1: await addPhase(B, "Design", 0) };
  const t1 = await addTask(A, ownerUserId, "t1", statuses.aReview);
  const t1s = await addTask(A, ownerUserId, "t1 sub", statuses.aTodo, t1);
  const tasks = {
    t1, t1s,
    t1ss: await addTask(A, ownerUserId, "t1 sub sub", statuses.aTodo, t1s),
    t2: await addTask(A, ownerUserId, "t2", statuses.aDone),
    t3: await addTask(A, ownerUserId, "t3", statuses.aTodo),
  };
  await q("UPDATE tasks SET completed_at = NOW() - INTERVAL '3 days', done = TRUE WHERE id = $1", [tasks.t2]);
  for (const [task, phase] of [[tasks.t1, phases.A1], [tasks.t2, phases.A1], [tasks.t3, phases.A2]]) {
    await q("INSERT INTO task_phase (task_id, phase_id) VALUES ($1, $2)", [task, phase]);
  }
  await addProjectMember(A, sessions.ADMIN.team_member_id, roles.Admin);
  await addProjectMember(A, sessions.PM.team_member_id, roles.Member, "PROJECT_MANAGER");
  await addProjectMember(B, sessions.PM.team_member_id, roles.Member, "PROJECT_MANAGER");
  const memA = await addProjectMember(A, sessions.MEM.team_member_id, roles.Member);
  await addProjectMember(B, sessions.MEM.team_member_id, roles.Member);
  const memAOnly = await addProjectMember(A, sessions.MEM_A.team_member_id, roles.Member);
  await addProjectMember(A, sessions.SCOPED.team_member_id, roles.Member);
  await addProjectMember(A, sessions.GUEST.team_member_id, roles.Member, "GUEST");
  await addProjectMember(B, sessions.GUEST.team_member_id, roles.Member, "GUEST");
  for (const [pm, tm] of [[memA, sessions.MEM.team_member_id], [memAOnly, sessions.MEM_A.team_member_id]]) {
    await q("INSERT INTO tasks_assignees (task_id, project_member_id, team_member_id, assigned_by) VALUES ($1, $2, $3, $4)", [tasks.t1, pm, tm, ownerUserId]);
  }
  await q("INSERT INTO project_phase_assignees (phase_id, team_member_id) VALUES ($1, $2)", [phases.A1, sessions.PH.team_member_id]);
  await q("INSERT INTO project_access_overrides (project_id, team_member_id, level) VALUES ($1, $2, 'phases')", [A, sessions.SCOPED.team_member_id]);
  await q("INSERT INTO project_access_phase_grants (project_id, team_member_id, phase_id) VALUES ($1, $2, $3)", [A, sessions.SCOPED.team_member_id, phases.A1]);

  const columns = { aK1: await addColumn(A, "k1"), aK2: await addColumn(A, "k2"), bK1: await addColumn(B, "k1") };
  await q("INSERT INTO cc_column_values (task_id, column_id, text_value) VALUES ($1, $2, 'one'), ($1, $3, 'two')", [tasks.t1, columns.aK1, columns.aK2]);
  const label = (await one<{ id: string }>("INSERT INTO team_labels (name, color_code, team_id) VALUES ($1, '#ff0000', $2) RETURNING id", [`L ${suffix}`, teamId])).id;
  await q("INSERT INTO task_labels (task_id, label_id) VALUES ($1, $2)", [tasks.t1, label]);
  await q("INSERT INTO task_dependencies (task_id, related_task_id, dependency_type) VALUES ($1, $2, 'blocked_by'), ($1, $3, 'blocked_by')", [tasks.t1, tasks.t2, tasks.t3]);
  await q("INSERT INTO task_comments (user_id, team_member_id, task_id) VALUES ($1, $2, $3)", [ownerUserId, team.ownerTeamMemberId, tasks.t1]);
  await q("INSERT INTO task_work_log (time_spent, task_id, user_id) VALUES (600, $1, $2)", [tasks.t1, ownerUserId]);

  const other = await registerTeam("ClipOther");
  const otherTeamProject = await addProject(other.teamId, other.ownerUserId, `Clip Other ${suffix}`, `CO${suffix.slice(0, 3)}`);
  const otherStatus = await addStatus(otherTeamProject, other.teamId, "To do", "is_todo", 0);
  const otherTeamTask = await addTask(otherTeamProject, other.ownerUserId, "other", otherStatus);

  return { teamId, roles, sessions, A, B, phases, statuses, tasks, columns, label, otherTeamProject, otherTeamTask };
};

const paste = async (who: PersonKey, payload: Partial<IPasteTasksPayload> & { task_ids: string[]; target_project_id: string }) => {
  const result = await TaskClipboardService.pasteTasks(
    { mode: "copy", target_phase_id: null, target_group: null, ...payload },
    w.sessions[who]
  );
  if (process.env.CLIPBOARD_TEST_DEBUG && result.status !== 200) console.warn(who, result.status, result.response.message);
  return { status: result.status, body: result.response.body as IPasteTasksResult, message: result.response.message };
};
const undo = async (who: PersonKey, token: string | null) => {
  const result = await TaskClipboardService.undoPaste(token as string, w.sessions[who]);
  return { status: result.status, code: (result.response.body as { code?: string } | null)?.code };
};
const taskRow = (id: string) => one<{ project_id: string; status_id: string; parent_task_id: string | null; task_no: string; name: string; reporter_id: string; completed_at: string | null; sort_order: number; total_minutes: string; description: string }>(
  "SELECT project_id, status_id, parent_task_id, task_no::TEXT, name, reporter_id, completed_at, sort_order, total_minutes::TEXT, description FROM tasks WHERE id = $1", [id]);
const phaseOf = async (id: string) => (await q<{ phase_id: string }>("SELECT phase_id FROM task_phase WHERE task_id = $1", [id]))[0]?.phase_id ?? null;
const assigneesOf = async (id: string) => (await q<{ team_member_id: string }>("SELECT team_member_id FROM tasks_assignees WHERE task_id = $1 ORDER BY 1", [id])).map((r) => r.team_member_id);

integration("clipboard paste and undo (real database)", () => {
  beforeAll(async () => {
    w = await seed();
  }, 120000);
  afterAll(async () => {
    await (db as unknown as { end: () => Promise<void> }).end();
  });
  beforeEach(() => {
    (storage.copyObject as jest.Mock).mockImplementation(async () => true);
  });

  describe("copy tasks", () => {
    it("copies a task with its subtasks into another phase of the same project, and undo removes the copies", async () => {
      const res = await paste("ADMIN", { task_ids: [w.tasks.t1, w.tasks.t1s], target_project_id: w.A, target_phase_id: w.phases.A2 });
      expect(res.status).toBe(200);
      // t1s is selected together with its parent: it is pasted once, as part of t1.
      expect(res.body).toMatchObject({ mode: "copy", count: 1, total_count: 3, noop: false });
      expect(res.body.skipped).toEqual({ assignees_removed: 0, custom_columns_skipped: 0, dependencies_removed: 0, statuses_reset: 0 });
      const [newId] = res.body.task_ids;
      expect(newId).not.toBe(w.tasks.t1);

      const copy = await taskRow(newId);
      const original = await taskRow(w.tasks.t1);
      expect(copy).toMatchObject({ name: "t1", description: "desc", project_id: w.A, status_id: w.statuses.aReview, parent_task_id: null, total_minutes: original.total_minutes });
      expect(copy.reporter_id).toBe(w.sessions.ADMIN.id);
      expect(Number(copy.task_no)).toBeGreaterThan(Number(original.task_no));
      expect(await phaseOf(newId)).toBe(w.phases.A2);
      expect(await assigneesOf(newId)).toEqual(await assigneesOf(w.tasks.t1));
      expect(await count("SELECT 1 FROM task_labels WHERE task_id = $1 AND label_id = $2", [newId, w.label])).toBe(1);
      expect(await count("SELECT 1 FROM cc_column_values WHERE task_id = $1", [newId])).toBe(2);
      // subtasks, two levels deep
      const sub = await one<{ id: string }>("SELECT id FROM tasks WHERE parent_task_id = $1", [newId]);
      expect(await count("SELECT 1 FROM tasks WHERE parent_task_id = $1 AND name = 't1 sub sub'", [sub.id])).toBe(1);
      // never copied: comments, time logs, dependencies to tasks outside the copy
      expect(await count("SELECT 1 FROM task_comments WHERE task_id = $1", [newId])).toBe(0);
      expect(await count("SELECT 1 FROM task_work_log WHERE task_id = $1", [newId])).toBe(0);
      expect(await count("SELECT 1 FROM task_dependencies WHERE task_id = $1", [newId])).toBe(0);
      // the original is untouched
      expect(await phaseOf(w.tasks.t1)).toBe(w.phases.A1);

      // someone else cannot use the token
      expect((await undo("PM", res.body.undo_token)).status).toBe(404);
      expect((await undo("ADMIN", res.body.undo_token)).status).toBe(200);
      expect(await count("SELECT 1 FROM tasks WHERE id = $1 OR parent_task_id = $1", [newId])).toBe(0);
      // single use
      expect((await undo("ADMIN", res.body.undo_token)).status).toBe(404);
    });

    it("remaps status, assignees, custom columns and keeps inner dependencies across projects", async () => {
      const res = await paste("PM", { task_ids: [w.tasks.t1, w.tasks.t2], target_project_id: w.B, target_phase_id: w.phases.B1 });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ count: 2, total_count: 4 });
      expect(res.body.skipped).toMatchObject({ assignees_removed: 1, custom_columns_skipped: 1 });
      const [c1, c2] = res.body.task_ids;
      // "Review" (doing) has no match in B by name or category: first status. "Done" maps by category to "Finished".
      expect((await taskRow(c1)).status_id).toBe(w.statuses.bTodo);
      const done = await taskRow(c2);
      expect(done.status_id).toBe(w.statuses.bDone);
      expect(done.completed_at).not.toBeNull();
      expect(await assigneesOf(c1)).toEqual([w.sessions.MEM.team_member_id]);
      expect(await q("SELECT column_id, text_value FROM cc_column_values WHERE task_id = $1", [c1])).toEqual([{ column_id: w.columns.bK1, text_value: "one" }]);
      expect(await q("SELECT related_task_id FROM task_dependencies WHERE task_id = $1", [c1])).toEqual([{ related_task_id: c2 }]);
      expect(await phaseOf(c1)).toBe(w.phases.B1);
      // subtasks land in the target project too
      expect(await count("SELECT 1 FROM tasks WHERE parent_task_id = $1 AND project_id = $2", [c1, w.B])).toBe(1);
      expect((await undo("PM", res.body.undo_token)).status).toBe(200);
      expect(await count("SELECT 1 FROM tasks WHERE project_id = $1", [w.B])).toBe(0);
    });

    it("pastes into a status or priority group, and keeps each task's phase with 'Paste here' in the same project", async () => {
      const high = await one<{ id: string }>("SELECT id FROM task_priorities ORDER BY value DESC LIMIT 1");
      const byStatus = await paste("ADMIN", { task_ids: [w.tasks.t3], target_project_id: w.A, target_group: { type: "status", id: w.statuses.aReview } });
      expect((await taskRow(byStatus.body.task_ids[0])).status_id).toBe(w.statuses.aReview);
      expect(await phaseOf(byStatus.body.task_ids[0])).toBe(w.phases.A2);
      const byPriority = await paste("ADMIN", { task_ids: [w.tasks.t3], target_project_id: w.A, target_group: { type: "priority", id: high.id } });
      expect(await count("SELECT 1 FROM tasks WHERE id = $1 AND priority_id = $2", [byPriority.body.task_ids[0], high.id])).toBe(1);
      // into another project without a phase: no phase
      const plain = await paste("ADMIN", { task_ids: [w.tasks.t3], target_project_id: w.B });
      expect(await phaseOf(plain.body.task_ids[0])).toBeNull();
      for (const r of [byStatus, byPriority, plain]) expect((await undo("ADMIN", r.body.undo_token)).status).toBe(200);
      // a status of another project is refused
      expect((await paste("ADMIN", { task_ids: [w.tasks.t3], target_project_id: w.A, target_group: { type: "status", id: w.statuses.bTodo } })).status).toBe(400);
      expect((await paste("ADMIN", { task_ids: [w.tasks.t3], target_project_id: w.A, target_phase_id: w.phases.B1 })).status).toBe(400);
    });

    it("copies attachments as new rows and copies the files after the commit", async () => {
      const att = await one<{ id: string }>(
        "INSERT INTO task_attachments (name, size, type, task_id, team_id, project_id, uploaded_by) VALUES ('a.png', 10, 'png', $1, $2, $3, $4) RETURNING id",
        [w.tasks.t3, w.teamId, w.A, w.sessions.OWNER.id]
      );
      (storage.copyObject as jest.Mock).mockClear();
      const res = await paste("ADMIN", { task_ids: [w.tasks.t3], target_project_id: w.B });
      expect(res.body.attachments_copied).toBe(1);
      const copied = await one<{ id: string; project_id: string }>("SELECT id, project_id FROM task_attachments WHERE task_id = $1", [res.body.task_ids[0]]);
      expect(copied.project_id).toBe(w.B);
      expect(storage.copyObject).toHaveBeenCalledWith(`${w.teamId}/${w.A}/${att.id}.png`, `${w.teamId}/${w.B}/${copied.id}.png`);
      expect((await undo("ADMIN", res.body.undo_token)).status).toBe(200);
      expect(await count("SELECT 1 FROM task_attachments WHERE id = $1", [copied.id])).toBe(0);
      expect(await count("SELECT 1 FROM task_attachments WHERE id = $1", [att.id])).toBe(1);
      await q("DELETE FROM task_attachments WHERE id = $1", [att.id]);
    });
  });

  describe("cut tasks", () => {
    it("moves inside a project (phase change) and undo puts the phase back", async () => {
      const res = await paste("ADMIN", { mode: "cut", task_ids: [w.tasks.t1], target_project_id: w.A, target_phase_id: w.phases.A2 });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ mode: "cut", task_ids: [w.tasks.t1], noop: false });
      expect(await phaseOf(w.tasks.t1)).toBe(w.phases.A2);
      expect(await count("SELECT 1 FROM task_comments WHERE task_id = $1", [w.tasks.t1])).toBe(1);
      expect((await undo("ADMIN", res.body.undo_token)).status).toBe(200);
      expect(await phaseOf(w.tasks.t1)).toBe(w.phases.A1);
      // "Paste here" in the same project has nothing to do
      const noop = await paste("ADMIN", { mode: "cut", task_ids: [w.tasks.t1], target_project_id: w.A });
      expect(noop.body).toMatchObject({ noop: true, undo_token: null });
    });

    it("moves the same rows to another project and undo restores everything", async () => {
      const before = { t1: await taskRow(w.tasks.t1), t1s: await taskRow(w.tasks.t1s), assignees: await assigneesOf(w.tasks.t1) };
      const res = await paste("PM", { mode: "cut", task_ids: [w.tasks.t1], target_project_id: w.B, target_phase_id: w.phases.B1 });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ mode: "cut", count: 1, total_count: 3, task_ids: [w.tasks.t1] });
      expect(res.body.skipped).toMatchObject({ assignees_removed: 1, custom_columns_skipped: 1, dependencies_removed: 2 });

      const moved = await taskRow(w.tasks.t1);
      expect(moved).toMatchObject({ project_id: w.B, status_id: w.statuses.bTodo, parent_task_id: null });
      expect((await taskRow(w.tasks.t1s)).project_id).toBe(w.B);
      expect((await taskRow(w.tasks.t1s)).parent_task_id).toBe(w.tasks.t1);
      expect((await taskRow(w.tasks.t1ss)).project_id).toBe(w.B);
      expect(await phaseOf(w.tasks.t1)).toBe(w.phases.B1);
      // comments, time logs and history travel with the task
      expect(await count("SELECT 1 FROM task_comments WHERE task_id = $1", [w.tasks.t1])).toBe(1);
      expect(await count("SELECT 1 FROM task_work_log WHERE task_id = $1", [w.tasks.t1])).toBe(1);
      expect(await count("SELECT 1 FROM task_activity_logs WHERE task_id = $1 AND project_id <> $2", [w.tasks.t1, w.B])).toBe(0);
      expect(await assigneesOf(w.tasks.t1)).toEqual([w.sessions.MEM.team_member_id]);
      expect(await q("SELECT column_id FROM cc_column_values WHERE task_id = $1", [w.tasks.t1])).toEqual([{ column_id: w.columns.bK1 }]);
      expect(await count("SELECT 1 FROM task_dependencies WHERE task_id = $1", [w.tasks.t1])).toBe(0);
      // task numbers are unique in the destination
      expect(await count("SELECT task_no FROM tasks WHERE project_id = $1 GROUP BY task_no HAVING COUNT(*) > 1", [w.B])).toBe(0);

      expect((await undo("PM", res.body.undo_token)).status).toBe(200);
      expect(await taskRow(w.tasks.t1)).toMatchObject({ project_id: w.A, status_id: before.t1.status_id, task_no: before.t1.task_no, sort_order: before.t1.sort_order });
      expect(await taskRow(w.tasks.t1s)).toMatchObject({ project_id: w.A, parent_task_id: w.tasks.t1, task_no: before.t1s.task_no });
      expect(await phaseOf(w.tasks.t1)).toBe(w.phases.A1);
      expect(await assigneesOf(w.tasks.t1)).toEqual(before.assignees);
      expect(await count("SELECT 1 FROM cc_column_values WHERE task_id = $1 AND column_id = ANY($2::UUID[])", [w.tasks.t1, [w.columns.aK1, w.columns.aK2]])).toBe(2);
      expect(await count("SELECT 1 FROM task_dependencies WHERE task_id = $1", [w.tasks.t1])).toBe(2);
      expect(await count("SELECT 1 FROM tasks WHERE project_id = $1", [w.B])).toBe(0);
    });

    it("keeps the completion day of a done task and rolls everything back when a file cannot be copied", async () => {
      const before = await taskRow(w.tasks.t2);
      const att = await one<{ id: string }>(
        "INSERT INTO task_attachments (name, size, type, task_id, team_id, project_id, uploaded_by) VALUES ('b.png', 10, 'png', $1, $2, $3, $4) RETURNING id",
        [w.tasks.t2, w.teamId, w.A, w.sessions.OWNER.id]
      );
      (storage.copyObject as jest.Mock).mockImplementation(async () => false);
      await expect(paste("ADMIN", { mode: "cut", task_ids: [w.tasks.t2], target_project_id: w.B })).rejects.toThrow(/Failed to copy/);
      expect(await taskRow(w.tasks.t2)).toEqual(before);
      expect(await phaseOf(w.tasks.t2)).toBe(w.phases.A1);
      expect(await count("SELECT 1 FROM task_attachments WHERE id = $1 AND project_id = $2", [att.id, w.A])).toBe(1);
      expect(await count("SELECT 1 FROM task_undo_entries WHERE user_id = $1", [w.sessions.ADMIN.id])).toBe(0);

      (storage.copyObject as jest.Mock).mockImplementation(async () => true);
      const res = await paste("ADMIN", { mode: "cut", task_ids: [w.tasks.t2], target_project_id: w.B });
      const moved = await taskRow(w.tasks.t2);
      expect(moved.status_id).toBe(w.statuses.bDone);
      expect(new Date(moved.completed_at as string).getTime()).toBe(new Date(before.completed_at as string).getTime());
      expect(await count("SELECT 1 FROM task_attachments WHERE id = $1 AND project_id = $2", [att.id, w.B])).toBe(1);
      expect((await undo("ADMIN", res.body.undo_token)).status).toBe(200);
      expect((await taskRow(w.tasks.t2)).project_id).toBe(w.A);
      expect(await count("SELECT 1 FROM task_attachments WHERE id = $1 AND project_id = $2", [att.id, w.A])).toBe(1);
      await q("DELETE FROM task_attachments WHERE id = $1", [att.id]);
    });

    it("refuses an undo that can no longer be applied cleanly, changes nothing and drops the entry", async () => {
      const res = await paste("ADMIN", { mode: "cut", task_ids: [w.tasks.t3], target_project_id: w.B });
      const copy = await paste("ADMIN", { task_ids: [w.tasks.t1], target_project_id: w.B });
      // someone moves the cut task to the trash, and deletes one of the copies
      await q("UPDATE tasks SET project_id = $2, sort_order = 90001, status_id = $3 WHERE id = $1", [w.tasks.t3, w.A, w.statuses.aTodo]);
      const stale = await undo("ADMIN", res.body.undo_token);
      expect(stale).toEqual({ status: 409, code: "UNDO_STALE" });
      expect(await count("SELECT 1 FROM task_undo_entries WHERE id = $1", [res.body.undo_token])).toBe(0);
      await q("INSERT INTO task_phase (task_id, phase_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [w.tasks.t3, w.phases.A2]);
      await q("INSERT INTO task_dependencies (task_id, related_task_id, dependency_type) VALUES ($1, $2, 'blocked_by') ON CONFLICT DO NOTHING", [w.tasks.t1, w.tasks.t3]);

      const child = await one<{ id: string }>("SELECT id FROM tasks WHERE parent_task_id = $1", [copy.body.task_ids[0]]);
      await q("DELETE FROM tasks WHERE id = $1", [child.id]);
      expect(await undo("ADMIN", copy.body.undo_token)).toEqual({ status: 409, code: "UNDO_STALE" });
      expect(await count("SELECT 1 FROM tasks WHERE id = $1", [copy.body.task_ids[0]])).toBe(1);
      await q("DELETE FROM tasks WHERE project_id = $1", [w.B]);
    });
  });

  describe("permissions", () => {
    const copyT1 = (who: PersonKey, target: string, phase: string | null = null) =>
      paste(who, { task_ids: [w.tasks.t1], target_project_id: target, target_phase_id: phase });
    const cleanup = async (res: { body: IPasteTasksResult }, who: PersonKey) => {
      if (res.body?.undo_token) expect((await undo(who, res.body.undo_token)).status).toBe(200);
    };

    it("needs to see the source tasks", async () => {
      expect((await copyT1("OUT", w.A)).status).toBe(403);
      // another team's task or project
      expect((await paste("ADMIN", { task_ids: [w.otherTeamTask], target_project_id: w.A })).status).toBe(403);
      expect((await copyT1("ADMIN", w.otherTeamProject)).status).toBe(404);
      // phase-only assignee of A1: t3 (A2) is not theirs
      expect((await paste("PH", { task_ids: [w.tasks.t3], target_project_id: w.A })).status).toBe(403);
      // 'phases' override limited to A1
      expect((await paste("SCOPED", { task_ids: [w.tasks.t3], target_project_id: w.A, target_phase_id: w.phases.A1 })).status).toBe(403);
    });

    it("needs to be able to create tasks in the destination", async () => {
      // member of A only
      expect((await copyT1("MEM_A", w.B)).status).toBe(403);
      // guests never paste
      expect((await copyT1("GUEST", w.A, w.phases.A1)).status).toBe(403);
      // phase-only access sees t1 but does not create tasks at project level
      expect((await copyT1("PH", w.A, w.phases.A1)).status).toBe(403);
      // limited to phases by an access override: like phase-only access, no task creation at project level
      expect((await copyT1("SCOPED", w.A, w.phases.A2)).status).toBe(403);
      expect((await copyT1("SCOPED", w.A, w.phases.A1)).status).toBe(403);
      // Members do not create tasks by default (permission scheme): a plain member cannot paste copies
      expect((await copyT1("MEM", w.B)).status).toBe(403);
      // the Project Manager of both projects can
      const pm = await copyT1("PM", w.B);
      expect(pm.status).toBe(200);
      await cleanup(pm, "PM");
      expect(await count("SELECT 1 FROM tasks WHERE project_id = $1", [w.B])).toBe(0);
    });

    it("respects an access override of 'none' and restricted task creation on the destination", async () => {
      await q("INSERT INTO project_access_overrides (project_id, team_member_id, level) VALUES ($1, $2, 'none')", [w.B, w.sessions.MEM.team_member_id]);
      await q("INSERT INTO project_access_overrides (project_id, team_member_id, level) VALUES ($1, $2, 'none')", [w.B, w.sessions.PM.team_member_id]);
      expect((await copyT1("PM", w.B)).status).toBe(403);
      await q("DELETE FROM project_access_overrides WHERE project_id = $1 AND team_member_id = ANY($2::UUID[])", [w.B, [w.sessions.MEM.team_member_id, w.sessions.PM.team_member_id]]);
      await q("UPDATE projects SET restrict_task_creation = TRUE WHERE id = $1", [w.B]);
      const restricted = await copyT1("PM", w.B);
      await q("UPDATE projects SET restrict_task_creation = FALSE WHERE id = $1", [w.B]);
      // restrict_task_creation only bites on plans that have the feature; either way nothing may be left behind on a refusal
      if (restricted.status === 200) await cleanup(restricted, "PM");
      else expect(restricted.status).toBe(403);
      expect(await count("SELECT 1 FROM tasks WHERE project_id = $1", [w.B])).toBe(0);
    });

    it("cut needs edit rights on the source: a guest or an outsider cannot cut", async () => {
      expect((await paste("GUEST", { mode: "cut", task_ids: [w.tasks.t1], target_project_id: w.A, target_phase_id: w.phases.A2 })).status).toBe(403);
      expect((await paste("OUT", { mode: "cut", task_ids: [w.tasks.t1], target_project_id: w.B })).status).toBe(403);
      expect((await paste("MEM_A", { mode: "cut", task_ids: [w.tasks.t1], target_project_id: w.B })).status).toBe(403);
      expect((await taskRow(w.tasks.t1)).project_id).toBe(w.A);
      expect(await phaseOf(w.tasks.t1)).toBe(w.phases.A1);
    });
  });

  describe("phase rules", () => {
    it("a copy landing in a guarded phase starts as To Do, and phase assignees are not auto-assigned", async () => {
      await q("INSERT INTO project_phase_assignees (phase_id, team_member_id) VALUES ($1, $2)", [w.phases.A2, w.sessions.MEM_A.team_member_id]);
      // the PM is not an assignee of A2: the done task t2 is pasted as To Do
      const guarded = await paste("PM", { task_ids: [w.tasks.t2], target_project_id: w.A, target_phase_id: w.phases.A2 });
      expect(guarded.status).toBe(200);
      expect(guarded.body.skipped.statuses_reset).toBe(1);
      expect((await taskRow(guarded.body.task_ids[0])).status_id).toBe(w.statuses.aTodo);
      // a phase assignee is not added as an assignee of the tasks pasted into the phase
      expect(await assigneesOf(guarded.body.task_ids[0])).toEqual([]);
      // an Admin is not limited by the guard
      const admin = await paste("ADMIN", { task_ids: [w.tasks.t2], target_project_id: w.A, target_phase_id: w.phases.A2 });
      expect(admin.body.skipped.statuses_reset).toBe(0);
      expect((await taskRow(admin.body.task_ids[0])).status_id).toBe(w.statuses.aDone);
      // cut into a "done" status group: blocked like a normal status change by someone who is not the phase assignee
      const blocked = await paste("PM", { mode: "cut", task_ids: [w.tasks.t3], target_project_id: w.A, target_group: { type: "status", id: w.statuses.aDone } });
      expect(blocked.status).toBe(403);
      expect((await taskRow(w.tasks.t3)).status_id).toBe(w.statuses.aTodo);
      expect((await undo("PM", guarded.body.undo_token)).status).toBe(200);
      expect((await undo("ADMIN", admin.body.undo_token)).status).toBe(200);
      await q("DELETE FROM project_phase_assignees WHERE phase_id = $1", [w.phases.A2]);
    });
  });

  describe("phases", () => {
    const pastePhase = async (who: PersonKey, mode: "copy" | "cut", phaseId: string, target: string) => {
      const result = await TaskClipboardService.pastePhase({ mode, phase_id: phaseId, target_project_id: target }, w.sessions[who]);
      if (process.env.CLIPBOARD_TEST_DEBUG && result.status !== 200) console.warn(who, result.status, result.response.message);
      return { status: result.status, body: result.response.body as IPastePhaseResult };
    };

    it("copies a phase with its tasks (name gets ' (copy)' when taken) and undo removes it", async () => {
      const res = await pastePhase("ADMIN", "copy", w.phases.A1, w.A);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ phase_name: "Design (copy)", renamed: true, noop: false });
      expect(res.body.tasks).toMatchObject({ count: 2, total_count: 4 });
      expect(await count("SELECT 1 FROM task_phase WHERE phase_id = $1", [res.body.phase_id])).toBe(4);
      expect(await count("SELECT 1 FROM task_phase WHERE phase_id = $1", [w.phases.A1])).toBe(2);
      const phase = await one<{ sort_index: number; color_code: string }>("SELECT sort_index, color_code FROM project_phases WHERE id = $1", [res.body.phase_id]);
      expect(phase).toEqual({ sort_index: 2, color_code: "#4c9aff" });
      expect((await undo("ADMIN", res.body.undo_token)).status).toBe(200);
      expect(await count("SELECT 1 FROM project_phases WHERE id = $1", [res.body.phase_id])).toBe(0);
      expect(await count("SELECT 1 FROM tasks WHERE id = ANY($1::UUID[])", [res.body.tasks?.task_ids])).toBe(0);

      // into another project that has a "Design" phase too
      const cross = await pastePhase("ADMIN", "copy", w.phases.A1, w.B);
      expect(cross.body.phase_name).toBe("Design (copy)");
      expect(await count("SELECT 1 FROM tasks WHERE project_id = $1", [w.B])).toBe(4);
      // tasks were added to the pasted phase meanwhile: the undo refuses and removes nothing
      const extra = await addTask(w.B, w.sessions.OWNER.id as string, "extra", w.statuses.bTodo);
      await q("INSERT INTO task_phase (task_id, phase_id) VALUES ($1, $2)", [extra, cross.body.phase_id]);
      expect(await undo("ADMIN", cross.body.undo_token)).toEqual({ status: 409, code: "UNDO_STALE" });
      expect(await count("SELECT 1 FROM tasks WHERE project_id = $1", [w.B])).toBe(5);
      await q("DELETE FROM tasks WHERE project_id = $1", [w.B]);
      await q("DELETE FROM project_phases WHERE id = $1", [cross.body.phase_id]);
    });

    it("cut moves the phase and its tasks to another project, and undo moves them back", async () => {
      const same = await pastePhase("ADMIN", "cut", w.phases.A2, w.A);
      expect(same.body).toMatchObject({ noop: true, undo_token: null });

      const res = await pastePhase("ADMIN", "cut", w.phases.A2, w.B);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ phase_id: w.phases.A2, phase_name: "Build", renamed: false });
      expect(await one("SELECT project_id FROM project_phases WHERE id = $1", [w.phases.A2])).toEqual({ project_id: w.B });
      expect((await taskRow(w.tasks.t3)).project_id).toBe(w.B);
      expect(await phaseOf(w.tasks.t3)).toBe(w.phases.A2);
      expect((await undo("ADMIN", res.body.undo_token)).status).toBe(200);
      expect(await one("SELECT project_id, name, sort_index FROM project_phases WHERE id = $1", [w.phases.A2])).toEqual({ project_id: w.A, name: "Build", sort_index: 1 });
      expect((await taskRow(w.tasks.t3)).project_id).toBe(w.A);
      expect(await phaseOf(w.tasks.t3)).toBe(w.phases.A2);
    });

    it("needs 'manage phases' on the destination (and the source for a cut)", async () => {
      expect((await pastePhase("OUT", "copy", w.phases.A1, w.A)).status).toBe(403);
      expect((await pastePhase("GUEST", "copy", w.phases.A1, w.A)).status).toBe(403);
      expect((await pastePhase("MEM_A", "cut", w.phases.A1, w.B)).status).toBe(403);
      expect((await pastePhase("PH", "copy", w.phases.A1, w.A)).status).toBe(403);
      expect(await count("SELECT 1 FROM project_phases WHERE project_id = ANY($1::UUID[])", [[w.A, w.B]])).toBe(3);
    });
  });

  describe("project copy", () => {
    const copyProject = async (who: PersonKey, name: string, options = {}) => {
      const result = await ProjectCopyService.copyProject(w.A, { name, options: { ...DEFAULT_COPY_PROJECT_OPTIONS, ...options } }, w.sessions[who]);
      return { status: result.status, body: result.response.body as ICopyProjectResult & { code?: string } };
    };

    it("creates a duplicate with statuses, phases, custom columns, members and tasks", async () => {
      const res = await copyProject("PM", `Clip A copy ${suffix}`, { reference_board: true });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ tasks_copied: 5, phases_copied: 2, statuses_copied: 3, custom_columns_copied: 2 });
      const id = res.body.id;
      expect((await q<{ name: string }>("SELECT name FROM task_statuses WHERE project_id = $1 ORDER BY sort_order", [id])).map((r) => r.name)).toEqual(["To do", "Review", "Done"]);
      expect((await q<{ name: string }>("SELECT name FROM project_phases WHERE project_id = $1 ORDER BY sort_index", [id])).map((r) => r.name)).toEqual(["Design", "Build"]);
      expect(await count("SELECT 1 FROM project_members WHERE project_id = $1", [id])).toBe(await count("SELECT 1 FROM project_members WHERE project_id = $1", [w.A]));
      const t1 = await one<{ id: string; status: string; phase: string }>(
        `SELECT t.id, ts.name AS status, pp.name AS phase FROM tasks t
         JOIN task_statuses ts ON ts.id = t.status_id
         LEFT JOIN task_phase tp ON tp.task_id = t.id LEFT JOIN project_phases pp ON pp.id = tp.phase_id
         WHERE t.project_id = $1 AND t.name = 't1'`, [id]);
      expect(t1).toMatchObject({ status: "Review", phase: "Design" });
      expect((await assigneesOf(t1.id)).length).toBe(2);
      expect(await count("SELECT 1 FROM cc_column_values WHERE task_id = $1", [t1.id])).toBe(2);
      expect(await count("SELECT 1 FROM task_dependencies WHERE task_id = $1", [t1.id])).toBe(2);
      expect(await count("SELECT 1 FROM project_phase_assignees ppa JOIN project_phases pp ON pp.id = ppa.phase_id WHERE pp.project_id = $1", [id])).toBe(1);
      expect(await count("SELECT 1 FROM task_comments c JOIN tasks t ON t.id = c.task_id WHERE t.project_id = $1", [id])).toBe(0);
      // same name again
      expect(await copyProject("PM", `Clip A copy ${suffix}`)).toMatchObject({ status: 409, body: { code: "NAME_TAKEN" } });
    });

    it("can leave parts out", async () => {
      const res = await copyProject("ADMIN", `Clip A bare ${suffix}`, { tasks: false, phases: false, statuses: false, custom_columns: false, members: false, phase_assignees: false });
      expect(res.body).toMatchObject({ tasks_copied: 0, phases_copied: 0, statuses_copied: 0, members_copied: 0 });
      expect(await count("SELECT 1 FROM tasks WHERE project_id = $1", [res.body.id])).toBe(0);
      expect(await count("SELECT 1 FROM project_members WHERE project_id = $1", [res.body.id])).toBe(1);
      expect(await count("SELECT 1 FROM task_statuses WHERE project_id = $1", [res.body.id])).toBe(3);
    });

    it("only an Owner, Admin or the Project Manager can copy", async () => {
      for (const who of ["MEM", "OUT", "GUEST", "PH"] as PersonKey[]) {
        expect((await copyProject(who, `Clip A ${who} ${suffix}`)).status).toBe(403);
      }
      expect(await count("SELECT 1 FROM projects WHERE team_id = $1", [w.teamId])).toBe(4);
    });

    it("moves a project to another category", async () => {
      const category = await one<{ id: string }>("INSERT INTO project_categories (name, team_id, created_by) VALUES ($1, $2, $3) RETURNING id", [`Cat ${suffix}`, w.teamId, w.sessions.OWNER.id]);
      const moved = await ProjectCopyService.moveToCategory(w.A, category.id, w.sessions.ADMIN);
      expect(moved.response.body).toMatchObject({ category_id: category.id, previous_category_id: null });
      expect((await ProjectCopyService.moveToCategory(w.A, randomUUID(), w.sessions.ADMIN)).status).toBe(404);
      expect((await ProjectCopyService.moveToCategory(w.otherTeamProject, null, w.sessions.ADMIN)).status).toBe(404);
      await ProjectCopyService.moveToCategory(w.A, null, w.sessions.ADMIN);
    });
  });

  describe("undo of bulk actions", () => {
    it("restores tasks the user just deleted, all or nothing", async () => {
      await trashTasks([w.tasks.t1, w.tasks.t3], w.teamId, w.sessions.ADMIN.id as string);
      expect(await count("SELECT 1 FROM tasks WHERE id = ANY($1::UUID[]) AND deleted_at IS NOT NULL", [[w.tasks.t1, w.tasks.t1s, w.tasks.t3]])).toBe(3);
      // someone else cannot undo it
      expect((await TaskUndoService.restoreDeletedTasks([w.tasks.t1, w.tasks.t3], w.sessions.PM)).status).toBe(409);
      // one of them is not in the trash: nothing is restored
      expect((await TaskUndoService.restoreDeletedTasks([w.tasks.t1, w.tasks.t2], w.sessions.ADMIN)).status).toBe(409);
      expect(await count("SELECT 1 FROM tasks WHERE id = $1 AND deleted_at IS NOT NULL", [w.tasks.t1])).toBe(1);
      expect((await TaskUndoService.restoreDeletedTasks([w.tasks.t1, w.tasks.t3], w.sessions.ADMIN)).status).toBe(200);
      expect(await count("SELECT 1 FROM tasks WHERE id = ANY($1::UUID[]) AND (deleted_at IS NOT NULL OR archived)", [[w.tasks.t1, w.tasks.t1s, w.tasks.t1ss, w.tasks.t3]])).toBe(0);
    });

    it("puts back previous status, priority, phase, dates and assignees", async () => {
      const before = { assignees: await assigneesOf(w.tasks.t1), row: await taskRow(w.tasks.t1) };
      // the picture the task list takes before a bulk change
      const snapshot = await TaskUndoService.snapshotValues([w.tasks.t1, w.tasks.t3], w.sessions.ADMIN);
      const snapRows = snapshot.response.body as Array<{ id: string; status_id: string; phase_id: string | null; assignees: string[] }>;
      expect(snapRows.find((row) => row.id === w.tasks.t1)).toMatchObject({ status_id: w.statuses.aReview, phase_id: w.phases.A1 });
      expect([...(snapRows.find((row) => row.id === w.tasks.t1)?.assignees || [])].sort()).toEqual(before.assignees);
      expect((await TaskUndoService.snapshotValues([w.tasks.t1], w.sessions.OUT)).status).toBe(403);
      expect((await TaskUndoService.snapshotValues([w.otherTeamTask], w.sessions.ADMIN)).status).toBe(404);
      await q("UPDATE tasks SET status_id = $2, end_date = NOW() WHERE id = $1", [w.tasks.t1, w.statuses.aTodo]);
      await q("UPDATE task_phase SET phase_id = $2 WHERE task_id = $1", [w.tasks.t1, w.phases.A2]);
      await q("DELETE FROM tasks_assignees WHERE task_id = $1", [w.tasks.t1]);
      const payload = { project_id: w.A, tasks: [
        { id: w.tasks.t1, status_id: w.statuses.aReview, phase_id: w.phases.A1, end_date: null, assignees: before.assignees },
        { id: w.tasks.t3, phase_id: null },
      ] };
      expect((await TaskUndoService.restoreValues(payload, w.sessions.OUT)).status).toBe(403);
      expect((await TaskUndoService.restoreValues(payload, w.sessions.GUEST)).status).toBe(403);
      // a status of another project: nothing is applied
      const bad = { project_id: w.A, tasks: [{ id: w.tasks.t3, phase_id: null }, { id: w.tasks.t1, status_id: w.statuses.bTodo }] };
      expect((await TaskUndoService.restoreValues(bad, w.sessions.ADMIN)).status).toBe(409);
      expect(await phaseOf(w.tasks.t3)).toBe(w.phases.A2);

      expect((await TaskUndoService.restoreValues(payload, w.sessions.ADMIN)).status).toBe(200);
      expect((await taskRow(w.tasks.t1)).status_id).toBe(before.row.status_id);
      expect(await phaseOf(w.tasks.t1)).toBe(w.phases.A1);
      expect(await phaseOf(w.tasks.t3)).toBeNull();
      expect(await assigneesOf(w.tasks.t1)).toEqual(before.assignees);
      expect(await count("SELECT 1 FROM tasks WHERE id = $1 AND end_date IS NULL", [w.tasks.t1])).toBe(1);
      await q("INSERT INTO task_phase (task_id, phase_id) VALUES ($1, $2)", [w.tasks.t3, w.phases.A2]);
    });
  });
});
