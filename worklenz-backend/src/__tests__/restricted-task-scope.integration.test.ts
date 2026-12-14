/**
 * "Show only assigned tasks to members" (projects.restrict_tasks_to_assignee) against a real, fully
 * migrated PostgreSQL database: the task list (v3, used by the List and the Board), search and the
 * task-detail check run their real SQL.
 *
 * - Someone assigned to the PROJECT itself (a project member not added only by a task assignment: Member,
 *   Team Lead or Head) sees the whole project, phases included; a Project Manager and a 'whole_project'
 *   override too, while 'tasks' / 'phases' overrides keep restricting.
 * - Someone added to the project only by a task assignment (project_members.added_via_task_assignment)
 *   sees just their task(s): a subtask as its own row (with the parent's name), never the parent.
 * - A phase assignee who is not a project member (phase-only access) sees every task of the phases they
 *   are an assignee of (nested with all their subtasks), when the project has phase assignees on.
 *
 * Skipped unless TEST_ACCESS_OVERRIDES_DATABASE_URL points at a DISPOSABLE migrated database (the
 * test seeds its own team, with unique names, and leaves it behind).
 *
 *   TEST_ACCESS_OVERRIDES_DATABASE_URL=postgres://user@host:port/db npx jest restricted-task-scope
 */

jest.mock("../config/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Pool } = require("pg");
  const url = process.env.TEST_ACCESS_OVERRIDES_DATABASE_URL;
  return {
    __esModule: true,
    default: url ? new Pool({ connectionString: url, max: 4 }) : { query: jest.fn(), connect: jest.fn() },
  };
});

import { randomUUID } from "crypto";
import db from "../config/db";
import TasksControllerV2 from "../controllers/tasks-controller-v2";
import { IPassportSession } from "../interfaces/passport-session";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import {
  canUserAccessTaskDetail,
  canUserEditTask,
  resolveAssigneeTaskScope,
} from "../shared/assignee-task-scope";
import { buildUserCanListProjectSql } from "../shared/phase-only-access";
import { buildActiveMemberRowsSql, buildMemberSession, IMemberSessionRow } from "../shared/view-as";

const integration = process.env.TEST_ACCESS_OVERRIDES_DATABASE_URL ? describe : describe.skip;

type PersonKey = "ADMIN" | "LEAD" | "LR" | "LEAD2" | "LR2" | "HEAD" | "M1" | "M2" | "PM" | "OV" | "MS" | "MP" | "OUT" | "OUT2" | "PL" | "PA";
type TaskKey = "lr" | "m1" | "m2" | "out" | "un" | "p1" | "s1" | "s2" | "p2" | "s3";

const suffix = randomUUID().slice(0, 8);
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> =>
  (await db.query(sql, params)).rows as T[];
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T> =>
  (await q<T>(sql, params))[0];

let teamId = "";
let projectId = "";
let statuses: Record<"todo" | "doing", string>;
let priorities: Record<"low" | "high", string>;
const people = {} as Record<PersonKey, { userId: string; teamMemberId: string }>;
const tasks = {} as Record<TaskKey, string>;
const sessions = new Map<PersonKey, IPassportSession>();
const nameOf = (id: string) => (Object.entries(tasks).find(([, value]) => value === id) || ["?"])[0];

const seed = async () => {
  const reg = await one<{ result: { id: string; team_id: string } }>("SELECT register_user($1::json) AS result", [
    JSON.stringify({ name: "Scope Owner", email: `owner-scope-${suffix}@example.test`, password: "x", team_name: `Scope ${suffix}`, timezone: "UTC" }),
  ]);
  teamId = reg.result.team_id;
  const ownerUserId = reg.result.id;
  const roles = Object.fromEntries(
    (await q<{ name: string; id: string }>("SELECT name, id FROM roles WHERE team_id = $1", [teamId])).map((r) => [r.name, r.id])
  );
  const addPerson = async (key: PersonKey, role: string, reportsTo?: PersonKey) => {
    const user = await one<{ id: string }>(
      "INSERT INTO users (name, email, timezone_id) VALUES ($1, $2, (SELECT id FROM timezones LIMIT 1)) RETURNING id",
      [`${key} ${suffix}`, `${key.toLowerCase()}-${suffix}@example.test`]
    );
    const tm = await one<{ id: string }>(
      `INSERT INTO team_members (user_id, team_id, role_id, active, reports_to_member_id)
       VALUES ($1, $2, $3, TRUE, $4) RETURNING id`,
      [user.id, teamId, roles[role], reportsTo ? people[reportsTo].teamMemberId : null]
    );
    people[key] = { userId: user.id, teamMemberId: tm.id };
  };
  await addPerson("ADMIN", "Admin");
  await addPerson("LEAD", "Team Lead");
  await addPerson("LR", "Member", "LEAD");
  await addPerson("LEAD2", "Team Lead");
  await addPerson("LR2", "Member", "LEAD2");
  // Head: a Member with a two-level chain below them (HEAD <- M1 <- M2).
  await addPerson("HEAD", "Member");
  await addPerson("M1", "Member", "HEAD");
  await addPerson("M2", "Member", "M1");
  await addPerson("PM", "Member");
  await addPerson("OV", "Member");
  await addPerson("MS", "Member");
  await addPerson("MP", "Member");
  await addPerson("OUT", "Member");
  await addPerson("OUT2", "Member");
  // Phase assignees with no tasks of their own, not project members: a Team Lead and a Member.
  await addPerson("PL", "Team Lead");
  await addPerson("PA", "Member");

  projectId = (await one<{ id: string }>(
    `INSERT INTO projects (name, key, team_id, owner_id, status_id, priority_id, restrict_tasks_to_assignee)
     VALUES ($1, 'SC', $2, $3, (SELECT id FROM sys_project_statuses LIMIT 1), (SELECT id FROM sys_project_priorities LIMIT 1), TRUE)
     RETURNING id`,
    [`Scope ${suffix}`, teamId, ownerUserId]
  )).id;
  const addStatus = async (name: string, category: string, sort: number) =>
    (await one<{ id: string }>(
      `INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order)
       VALUES ($1, $2, $3, (SELECT id FROM sys_task_status_categories WHERE ${category} LIMIT 1), $4) RETURNING id`,
      [name, projectId, teamId, sort]
    )).id;
  statuses = { todo: await addStatus("To do", "is_todo", 0), doing: await addStatus("Doing", "is_doing", 1) };
  const priority = async (value: number) => (await one<{ id: string }>("SELECT id FROM task_priorities WHERE value = $1", [value])).id;
  priorities = { low: await priority(0), high: await priority(2) };

  const members = {} as Record<PersonKey, string>;
  // Assigned to the project itself: PM, the Team Leads and the Head. Everyone else with a row was only
  // added to the project by a task assignment. ADMIN, PL and PA are not project members.
  const projectAssignees: PersonKey[] = ["PM", "LEAD", "LEAD2", "HEAD"];
  for (const key of Object.keys(people) as PersonKey[]) {
    if (key === "ADMIN" || key === "PL" || key === "PA" || key === "OUT2") continue;
    members[key] = (await one<{ id: string }>(
      `INSERT INTO project_members (team_member_id, project_access_level_id, project_id, role_id, added_via_task_assignment)
       VALUES ($1, (SELECT id FROM project_access_levels WHERE key = $3), $2, $4, $5) RETURNING id`,
      [people[key].teamMemberId, projectId, key === "PM" ? "PROJECT_MANAGER" : "MEMBER", roles.Member, !projectAssignees.includes(key)]
    )).id;
  }

  let sort = 0;
  const addTask = async (key: TaskKey, status: "todo" | "doing", prio: "low" | "high", assignee: PersonKey | null, parent?: TaskKey) => {
    tasks[key] = (await one<{ id: string }>(
      `INSERT INTO tasks (name, project_id, reporter_id, status_id, priority_id, parent_task_id, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [`task ${key}`, projectId, ownerUserId, statuses[status], priorities[prio], parent ? tasks[parent] : null, ++sort]
    )).id;
    if (assignee) {
      await q("INSERT INTO tasks_assignees (task_id, project_member_id, team_member_id, assigned_by) VALUES ($1, $2, $3, $4)", [
        tasks[key], members[assignee], people[assignee].teamMemberId, ownerUserId,
      ]);
    }
  };
  await addTask("lr", "todo", "low", "LR");
  await addTask("m1", "doing", "high", "M1");
  await addTask("m2", "todo", "high", "M2");
  await addTask("out", "todo", "low", "OUT");
  await addTask("un", "doing", "low", null);
  await addTask("p1", "todo", "low", "MP");
  await addTask("s1", "doing", "high", "MS", "p1");
  await addTask("s2", "todo", "low", "OUT", "p1");
  await addTask("p2", "todo", "low", null);
  await addTask("s3", "doing", "low", "LR2", "p2");
  await q("INSERT INTO project_access_overrides (project_id, team_member_id, level) VALUES ($1, $2, 'whole_project')", [
    projectId, people.OV.teamMemberId,
  ]);

  const adminRow = await one<IMemberSessionRow>(buildActiveMemberRowsSql("AND tm.id = $2::UUID"), [teamId, people.ADMIN.teamMemberId]);
  const actor = {
    id: adminRow.user_id, team_id: teamId, team_member_id: adminRow.team_member_id, is_admin: true, owner: false, role_name: "Admin",
  } as IPassportSession;
  const rows = await q<IMemberSessionRow>(buildActiveMemberRowsSql(), [teamId]);
  for (const key of Object.keys(people) as PersonKey[]) {
    const row = rows.find((r) => r.team_member_id === people[key].teamMemberId) as IMemberSessionRow;
    sessions.set(key, buildMemberSession(actor, row));
  }
};

interface IListTask { id: string; parent_task_id?: string | null; parent_task_name?: string | null; sub_tasks_count?: number }
interface IListGroup { id: string; title: string; tasks: IListTask[]; taskIds: string[] }
interface IListBody { groups: IListGroup[]; allTasks: IListTask[]; totalTasks: number }

/** GET /tasks/list/v3/:id as the person (the List and the Board both read it). */
const list = async (key: PersonKey, group: "status" | "priority" | "phase", extra: Record<string, string> = {}): Promise<IListBody> => {
  let body: IListBody | null = null;
  const req = {
    user: sessions.get(key), params: { id: projectId }, query: { archived: "false", group, ...extra },
  } as unknown as IWorkLenzRequest;
  const res = {
    status: () => res,
    send: (payload: { body: IListBody }) => { body = payload.body; return res; },
  } as unknown as IWorkLenzResponse;
  await TasksControllerV2.getTasksV3(req, res);
  return body as unknown as IListBody;
};
const rowNames = (body: IListBody) => body.allTasks.map((task) => nameOf(task.id)).sort();
/** Group title → the task names in it (only non-empty groups). */
const byGroup = (body: IListBody) =>
  Object.fromEntries(
    body.groups
      .filter((group) => group.tasks.length > 0)
      .map((group) => [group.title.toLowerCase(), group.tasks.map((task) => nameOf(task.id)).sort()])
  );
const subtasksOf = async (key: PersonKey, parent: TaskKey) =>
  rowNames(await list(key, "status", { isSubtasksInclude: "false", parent_task: tasks[parent] }));
const search = async (key: PersonKey, text: string) => {
  const scope = await resolveAssigneeTaskScope(people[key].userId, projectId, sessions.get(key));
  return (await TasksControllerV2.getTasksByName(text, projectId, randomUUID(), scope)).map((row: { value: string }) => nameOf(row.value)).sort();
};

integration("restrict_tasks_to_assignee scope (real database)", () => {
  beforeAll(seed, 60000);
  afterAll(async () => {
    await (db as unknown as { end: () => Promise<void> }).end();
  });

  const ALL_TOP = ["lr", "m1", "m2", "out", "p1", "p2", "un"];
  const ALL_TASKS = ["lr", "m1", "m2", "out", "p1", "p2", "s1", "s2", "s3", "un"];

  describe("assigned to the project itself", () => {
    it.each(["LEAD", "LEAD2", "HEAD"] as PersonKey[])(
      "%s (project member, Team Lead / Head) sees the whole project in Status and Priority grouping",
      async (key) => {
        const status = await list(key, "status");
        expect(rowNames(status)).toEqual(ALL_TOP);
        expect(byGroup(status)).toEqual({ doing: ["m1", "un"], "to do": ["lr", "m2", "out", "p1", "p2"] });
        expect(rowNames(await list(key, "priority"))).toEqual(ALL_TOP);
        for (const group of status.groups) expect(group.taskIds.length).toBe(group.tasks.length);
        expect(status.totalTasks).toBe(ALL_TOP.length);
        // Subtasks stay nested under their parents, whoever they are assigned to.
        expect(await subtasksOf(key, "p1")).toEqual(["s1", "s2"]);
        expect(await search(key, "task")).toEqual(ALL_TASKS);
      }
    );

    it("they can open and edit any task, unassigned ones included", async () => {
      const head = sessions.get("HEAD");
      for (const key of ["un", "m2", "s1", "p2"] as TaskKey[]) {
        expect(await canUserAccessTaskDetail(people.HEAD.userId, tasks[key], head)).toBe(true);
        expect(await canUserEditTask(people.HEAD.userId, tasks[key], head)).toBe(true);
      }
      expect((await resolveAssigneeTaskScope(people.LEAD.userId, projectId, sessions.get("LEAD"))).applyFilter).toBe(false);
    });

    it("the project is in their project list (and so can be opened)", async () => {
      const canList = async (key: PersonKey) =>
        (await one<{ ok: boolean }>(`SELECT ${buildUserCanListProjectSql("$1::UUID", "$2::UUID", "$3::UUID")} AS ok`, [
          projectId, people[key].userId, teamId,
        ])).ok;
      for (const key of ["LEAD", "HEAD", "MS", "PM"] as PersonKey[]) expect(await canList(key)).toBe(true);
      expect(await canList("PL")).toBe(false); // phase-only access needs phase assignees on (see below)
    });

    it("the Project Manager and a whole_project override are unaffected", async () => {
      expect(rowNames(await list("PM", "status"))).toEqual(ALL_TOP);
      expect(rowNames(await list("OV", "priority"))).toEqual(ALL_TOP);
    });

    it("'tasks' and 'phases' overrides keep restricting a project assignee; 'whole_project' restores everything", async () => {
      const setOverride = (level: string) =>
        q(
          `INSERT INTO project_access_overrides (project_id, team_member_id, level) VALUES ($1, $2, $3)
           ON CONFLICT (project_id, team_member_id) DO UPDATE SET level = EXCLUDED.level`,
          [projectId, people.LEAD2.teamMemberId, level]
        );
      try {
        await setOverride("tasks");
        expect(rowNames(await list("LEAD2", "status"))).toEqual([]);
        await setOverride("phases");
        expect(rowNames(await list("LEAD2", "status"))).toEqual([]);
        await setOverride("whole_project");
        expect(rowNames(await list("LEAD2", "status"))).toEqual(ALL_TOP);
        await setOverride("none");
        expect(await canUserAccessTaskDetail(people.LEAD2.userId, tasks.un, sessions.get("LEAD2"))).toBe(false);
      } finally {
        await q("DELETE FROM project_access_overrides WHERE project_id = $1 AND team_member_id = $2", [projectId, people.LEAD2.teamMemberId]);
      }
    });

    it("making a task-only member a project assignee gives them the whole project", async () => {
      expect(rowNames(await list("LR", "status"))).toEqual(["lr"]);
      await q("UPDATE project_members SET added_via_task_assignment = FALSE WHERE team_member_id = $1", [people.LR.teamMemberId]);
      try {
        expect(rowNames(await list("LR", "status"))).toEqual(ALL_TOP);
      } finally {
        await q("UPDATE project_members SET added_via_task_assignment = TRUE WHERE team_member_id = $1", [people.LR.teamMemberId]);
      }
    });

    it("setting OFF → unchanged: everyone sees every top-level task", async () => {
      await q("UPDATE projects SET restrict_tasks_to_assignee = FALSE WHERE id = $1", [projectId]);
      try {
        expect(rowNames(await list("LEAD", "status"))).toEqual(ALL_TOP);
        expect(rowNames(await list("MS", "status"))).toEqual(ALL_TOP);
      } finally {
        await q("UPDATE projects SET restrict_tasks_to_assignee = TRUE WHERE id = $1", [projectId]);
      }
    });

    it("a task assignment creates a task-only membership (trigger); an explicit membership stays a project assignment", async () => {
      const task = (await one<{ id: string }>(
        `INSERT INTO tasks (name, project_id, reporter_id, status_id, priority_id, sort_order)
         VALUES ('task trg', $1, $2, $3, $4, 99) RETURNING id`,
        [projectId, people.ADMIN.userId, statuses.todo, priorities.low]
      )).id;
      try {
        await q("SELECT create_task_assignee($1, $2, $3, $4)", [people.OUT2.teamMemberId, projectId, task, people.ADMIN.userId]);
        const member = await one<{ added_via_task_assignment: boolean }>(
          "SELECT added_via_task_assignment FROM project_members WHERE project_id = $1 AND team_member_id = $2",
          [projectId, people.OUT2.teamMemberId]
        );
        expect(member.added_via_task_assignment).toBe(true);
        // A later assignment of an existing project assignee does not flag them.
        await q("SELECT create_task_assignee($1, $2, $3, $4)", [people.LEAD.teamMemberId, projectId, task, people.ADMIN.userId]);
        const lead = await one<{ added_via_task_assignment: boolean }>(
          "SELECT added_via_task_assignment FROM project_members WHERE project_id = $1 AND team_member_id = $2",
          [projectId, people.LEAD.teamMemberId]
        );
        expect(lead.added_via_task_assignment).toBe(false);
      } finally {
        await q("DELETE FROM tasks_assignees WHERE task_id = $1", [task]);
        await q("DELETE FROM project_members WHERE project_id = $1 AND team_member_id = $2", [projectId, people.OUT2.teamMemberId]);
        await q("DELETE FROM tasks WHERE id = $1", [task]);
      }
    });
  });

  describe("assigned only to a task", () => {
    it("a Head's reports are task-only: each sees just their own task, no team scope", async () => {
      expect(rowNames(await list("M1", "status"))).toEqual(["m1"]);
      expect(rowNames(await list("M2", "status"))).toEqual(["m2"]);
      expect(rowNames(await list("LR", "priority"))).toEqual(["lr"]);
      expect(await canUserAccessTaskDetail(people.M1.userId, tasks.m2, sessions.get("M1"))).toBe(false);
      expect(await canUserAccessTaskDetail(people.M1.userId, tasks.m1, sessions.get("M1"))).toBe(true);
      expect(await search("M1", "task")).toEqual(["m1"]);
    });
  });

  describe("assigned only to a subtask", () => {
    it("a Member sees the subtask as its own row in its own group, with the parent's name, never the parent", async () => {
      const status = await list("MS", "status");
      expect(rowNames(status)).toEqual(["s1"]);
      expect(byGroup(status)).toEqual({ doing: ["s1"] });
      const row = status.allTasks[0];
      expect(row.parent_task_id).toBe(tasks.p1);
      expect(row.parent_task_name).toBe("task p1");
      expect(Object.values(byGroup(await list("MS", "priority"))).flat()).toEqual(["s1"]);
      for (const group of status.groups) expect(group.taskIds.length).toBe(group.tasks.length);
      // The parent is hidden everywhere: detail / deep link and search.
      expect(await canUserAccessTaskDetail(people.MS.userId, tasks.p1, sessions.get("MS"))).toBe(false);
      expect(await canUserAccessTaskDetail(people.MS.userId, tasks.s1, sessions.get("MS"))).toBe(true);
      expect(await search("MS", "task")).toEqual(["s1"]);
    });

    it("in Phase grouping the subtask falls back to its parent's phase", async () => {
      const phase = (await one<{ id: string }>(
        "INSERT INTO project_phases (name, color_code, project_id, sort_index) VALUES ('Exterior', '#4c9aff', $1, 0) RETURNING id",
        [projectId]
      )).id;
      await q("INSERT INTO task_phase (task_id, phase_id) VALUES ($1, $2)", [tasks.p1, phase]);
      try {
        expect(byGroup(await list("MS", "phase"))).toEqual({ exterior: ["s1"] });
      } finally {
        await q("DELETE FROM task_phase WHERE task_id = $1", [tasks.p1]);
        await q("DELETE FROM project_phases WHERE id = $1", [phase]);
      }
    });

    it("in Phase grouping a deeper subtask takes the phase of its nearest ancestor that has one, and that phase is shown", async () => {
      const phase = (await one<{ id: string }>(
        "INSERT INTO project_phases (name, color_code, project_id, sort_index) VALUES ('Exterior', '#4c9aff', $1, 0) RETURNING id",
        [projectId]
      )).id;
      // grandparent (in the phase) <- p1 (no phase of its own) <- s1 (assigned to MS)
      const grandparent = (await one<{ id: string }>(
        `INSERT INTO tasks (name, project_id, reporter_id, status_id, priority_id, sort_order)
         SELECT 'task g', project_id, reporter_id, status_id, priority_id, 99 FROM tasks WHERE id = $1 RETURNING id`,
        [tasks.p1]
      )).id;
      await q("UPDATE tasks SET parent_task_id = $1 WHERE id = $2", [grandparent, tasks.p1]);
      await q("INSERT INTO task_phase (task_id, phase_id) VALUES ($1, $2)", [grandparent, phase]);
      try {
        expect(byGroup(await list("MS", "phase"))).toEqual({ exterior: ["s1"] });
      } finally {
        await q("UPDATE tasks SET parent_task_id = NULL WHERE id = $1", [tasks.p1]);
        await q("DELETE FROM task_phase WHERE task_id = $1", [grandparent]);
        await q("DELETE FROM tasks WHERE id = $1", [grandparent]);
        await q("DELETE FROM project_phases WHERE id = $1", [phase]);
      }
    });

    it("in Phase grouping an assigned task or subtask with no phase lands in Backlog instead of disappearing", async () => {
      const phase = (await one<{ id: string }>(
        "INSERT INTO project_phases (name, color_code, project_id, sort_index) VALUES ('Exterior', '#4c9aff', $1, 0) RETURNING id",
        [projectId]
      )).id;
      await q("INSERT INTO task_phase (task_id, phase_id) VALUES ($1, $2)", [tasks.p1, phase]);
      try {
        // m2 (task) and s3 (subtask of a phase-less parent) are in no phase; the other phase exists.
        expect(byGroup(await list("M2", "phase"))).toEqual({ unmapped: ["m2"] });
        expect(byGroup(await list("LR2", "phase"))).toEqual({ unmapped: ["s3"] });
      } finally {
        await q("DELETE FROM task_phase WHERE task_id = $1", [tasks.p1]);
        await q("DELETE FROM project_phases WHERE id = $1", [phase]);
      }
    });

    it("a Member assigned to the parent keeps the nested view (sibling subtasks they don't own stay hidden)", async () => {
      expect(rowNames(await list("MP", "status"))).toEqual(["p1"]);
      expect(await subtasksOf("MP", "p1")).toEqual([]);
      expect(await subtasksOf("MS", "p1")).toEqual(["s1"]);
    });

    it("a task-only member with just a subtask sees that subtask as a row, not its parent", async () => {
      const status = await list("LR2", "status");
      expect(rowNames(status)).toEqual(["s3"]);
      expect(byGroup(status)).toEqual({ doing: ["s3"] });
      expect(await canUserAccessTaskDetail(people.LR2.userId, tasks.p2, sessions.get("LR2"))).toBe(false);
    });
  });

  describe("phase assignees", () => {
    const phases = {} as Record<"ext" | "int" | "empty", string>;
    const addPhase = async (name: string, sort: number) =>
      (await one<{ id: string }>(
        "INSERT INTO project_phases (name, color_code, project_id, sort_index) VALUES ($1, '#4c9aff', $2, $3) RETURNING id",
        [name, projectId, sort]
      )).id;

    beforeAll(async () => {
      await q("UPDATE projects SET phase_assignees_enabled = TRUE WHERE id = $1", [projectId]);
      phases.ext = await addPhase("Exterior", 0);
      phases.int = await addPhase("Interior", 1);
      phases.empty = await addPhase("Empty", 2);
      await q("INSERT INTO task_phase (task_id, phase_id) VALUES ($1, $3), ($2, $3), ($4, $5)", [
        tasks.p1, tasks.un, phases.ext, tasks.lr, phases.int,
      ]);
      // PL through project_phase_assignees (not the owner), PA through the legacy default assignee.
      await q("INSERT INTO project_phase_assignees (phase_id, team_member_id, is_owner) VALUES ($1, $2, FALSE), ($3, $2, TRUE)", [
        phases.ext, people.PL.teamMemberId, phases.empty,
      ]);
      await q("UPDATE project_phases SET default_assignee_id = $2 WHERE id = $1", [phases.ext, people.PA.teamMemberId]);
    });
    afterAll(async () => {
      await q("DELETE FROM task_phase WHERE phase_id = ANY($1::UUID[])", [Object.values(phases)]);
      await q("DELETE FROM project_phases WHERE id = ANY($1::UUID[])", [Object.values(phases)]);
      await q("UPDATE projects SET phase_assignees_enabled = FALSE WHERE id = $1", [projectId]);
    });

    it.each(["PL", "PA"] as PersonKey[])(
      "%s (no own tasks) sees every task of their phase, nested, in Status grouping; counts match",
      async (key) => {
        const status = await list(key, "status");
        expect(rowNames(status)).toEqual(["p1", "un"]);
        expect(byGroup(status)).toEqual({ doing: ["un"], "to do": ["p1"] });
        for (const group of status.groups) expect(group.taskIds.length).toBe(group.tasks.length);
        expect(status.totalTasks).toBe(2);
        expect(status.allTasks.every((task) => !task.parent_task_id)).toBe(true);
        // The parent's subtasks (whoever they are assigned to) stay nested under it.
        expect(await subtasksOf(key, "p1")).toEqual(["s1", "s2"]);
        expect(await search(key, "task")).toEqual(["p1", "s1", "s2", "un"]);
      }
    );

    it.each(["PL", "PA"] as PersonKey[])("%s in Phase grouping: their phases are shown, other phases hidden", async (key) => {
      const phase = await list(key, "phase");
      expect(byGroup(phase)).toEqual({ exterior: ["p1", "un"] });
      const titles = phase.groups.map((group) => group.title.toLowerCase());
      expect(titles).toContain("exterior");
      expect(titles).not.toContain("interior");
      // An assigned phase with no tasks is listed too when empty groups are asked for.
      const withEmpty = (await list(key, "phase", { include_empty: "true" })).groups.map((group) => group.title.toLowerCase());
      if (key === "PL") expect(withEmpty).toContain("empty");
      expect(withEmpty).not.toContain("interior");
      for (const group of phase.groups) expect(group.taskIds.length).toBe(group.tasks.length);
    });

    it("task detail / deep link and edit: their phase's tasks yes, other tasks no", async () => {
      const pl = sessions.get("PL");
      expect(await canUserAccessTaskDetail(people.PL.userId, tasks.s2, pl)).toBe(true);
      expect(await canUserEditTask(people.PL.userId, tasks.un, pl)).toBe(true);
      expect(await canUserAccessTaskDetail(people.PL.userId, tasks.lr, pl)).toBe(false);
      expect(await canUserAccessTaskDetail(people.PA.userId, tasks.lr, sessions.get("PA"))).toBe(false);
    });

    it("own tasks still add up: a task-only member who is also a phase assignee sees their task plus their phase's", async () => {
      await q("INSERT INTO project_phase_assignees (phase_id, team_member_id) VALUES ($1, $2)", [phases.ext, people.M2.teamMemberId]);
      try {
        expect(rowNames(await list("M2", "status"))).toEqual(["m2", "p1", "un"]);
      } finally {
        await q("DELETE FROM project_phase_assignees WHERE phase_id = $1 AND team_member_id = $2", [phases.ext, people.M2.teamMemberId]);
      }
    });

    it("a project assignee sees every phase in Phase grouping, tasks of all of them", async () => {
      const phase = await list("LEAD", "phase");
      expect(byGroup(phase)).toEqual({ exterior: ["p1", "un"], interior: ["lr"], "unmapped": ["m1", "m2", "out", "p2"] });
      const titles = (await list("LEAD", "phase", { include_empty: "true" })).groups.map((group) => group.title.toLowerCase());
      expect(titles).toEqual(expect.arrayContaining(["exterior", "interior", "empty"]));
    });

    it("phase assignees turned off on the project → no phase widening", async () => {
      await q("UPDATE projects SET phase_assignees_enabled = FALSE WHERE id = $1", [projectId]);
      try {
        expect(rowNames(await list("PL", "status"))).toEqual([]);
        expect(rowNames(await list("PA", "status"))).toEqual([]);
        expect(await canUserAccessTaskDetail(people.PL.userId, tasks.un, sessions.get("PL"))).toBe(false);
      } finally {
        await q("UPDATE projects SET phase_assignees_enabled = TRUE WHERE id = $1", [projectId]);
      }
    });
  });
});
