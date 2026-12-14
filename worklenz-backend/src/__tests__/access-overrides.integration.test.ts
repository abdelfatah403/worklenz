/**
 * Access overrides (Admin Center > Access Overview > Edit) against a real, fully migrated PostgreSQL
 * database: the shared access helpers run their real SQL, so every surface helper is checked with the
 * same queries the app runs. Skipped unless TEST_ACCESS_OVERRIDES_DATABASE_URL points at a DISPOSABLE
 * database with every migration applied (the test seeds its own team, with unique names, and leaves
 * it behind).
 *
 *   TEST_ACCESS_OVERRIDES_DATABASE_URL=postgres://user@host:port/db npx jest access-overrides.integration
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
import { IPassportSession } from "../interfaces/passport-session";
import AccessOverviewController, { accessOverviewAdminValidator } from "../controllers/access-overview-controller";
import verifyProjectAccess from "../middlewares/verify-project-access";
import { buildAccessOverview, describeMemberProjectAccess } from "../services/access-overview.service";
import {
  buildAssigneeScopeFilter,
  buildMultiProjectAssigneeScopeClause,
  canUserAccessTaskDetail,
  canUserEditTask,
  canUserViewTask,
  getUsersWhoCanViewTask,
  isAssigneeScopeReadonlyForTask,
  resolveAssigneeTaskScope,
} from "../shared/assignee-task-scope";
import { buildUserCanListProjectSql } from "../shared/phase-only-access";
import { getVisiblePhaseIds, resolvePhaseVisibility } from "../shared/phase-visibility";
import { getProjectAccess } from "../shared/project-access";
import {
  checkProjectRolePermission,
  checkTaskRolePermission,
  getProjectRolePermissionFlags,
  getVisibleProjectIds,
} from "../shared/project-role-permissions";
import { PROJECT_ROLE_PERMISSIONS } from "../shared/organization-permissions";
import { buildMemberSession, IMemberSessionRow, buildActiveMemberRowsSql } from "../shared/view-as";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";

const integration = process.env.TEST_ACCESS_OVERRIDES_DATABASE_URL ? describe : describe.skip;

type PersonKey = "ADMIN" | "LEAD" | "MEM" | "MEM_R" | "OUT" | "PH" | "GUEST" | "GUEST_OUT";
type TaskKey = "a1" | "a1s" | "b1" | "c1" | "n1" | "r1" | "r2";
type PhaseKey = "A" | "B" | "C";

interface IWorld {
  teamId: string;
  orgId: string;
  ownerUserId: string;
  roles: Record<string, string>;
  people: Record<PersonKey, { userId: string; teamMemberId: string }>;
  P: string;
  R: string;
  phases: Record<PhaseKey, string>;
  tasks: Record<TaskKey, string>;
  otherTeamProject: string;
  otherTeamMember: string;
  otherTeamPhase: string;
}

const suffix = randomUUID().slice(0, 8);
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> =>
  (await db.query(sql, params)).rows as T[];
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T> =>
  (await q<T>(sql, params))[0];

const registerTeam = async (label: string) => {
  const result = await one<{ result: { id: string; team_id: string } }>("SELECT register_user($1::json) AS result", [
    JSON.stringify({ name: `${label} Owner`, email: `owner-${label}-${suffix}@example.test`, password: "x", team_name: `${label} ${suffix}`, timezone: "UTC" }),
  ]);
  const teamId = result.result.team_id;
  const roles = Object.fromEntries(
    (await q<{ name: string; id: string }>("SELECT name, id FROM roles WHERE team_id = $1", [teamId])).map((r) => [r.name, r.id])
  );
  const org = await one<{ organization_id: string }>("SELECT organization_id FROM teams WHERE id = $1", [teamId]);
  return { teamId, roles, ownerUserId: result.result.id, orgId: org.organization_id };
};

const addPerson = async (teamId: string, roleId: string, name: string, isGuest = false) => {
  const user = await one<{ id: string }>(
    "INSERT INTO users (name, email, timezone_id) VALUES ($1, $2, (SELECT id FROM timezones LIMIT 1)) RETURNING id",
    [name, `${name.toLowerCase().replace(/\s/g, ".")}-${suffix}@example.test`]
  );
  const tm = await one<{ id: string }>(
    "INSERT INTO team_members (user_id, team_id, role_id, is_guest, active) VALUES ($1, $2, $3, $4, TRUE) RETURNING id",
    [user.id, teamId, roleId, isGuest]
  );
  return { userId: user.id, teamMemberId: tm.id };
};

const addProject = async (teamId: string, ownerId: string, name: string, key: string, restrict: boolean) => {
  const project = await one<{ id: string }>(
    `INSERT INTO projects (name, key, team_id, owner_id, status_id, priority_id, phase_assignees_enabled, restrict_tasks_to_assignee)
     VALUES ($1, $2, $3, $4, (SELECT id FROM sys_project_statuses LIMIT 1), (SELECT id FROM sys_project_priorities LIMIT 1), TRUE, $5)
     RETURNING id`,
    [name, key, teamId, ownerId, restrict]
  );
  await q(
    `INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order)
     VALUES ('To do', $1, $2, (SELECT id FROM sys_task_status_categories WHERE is_todo LIMIT 1), 0)`,
    [project.id, teamId]
  );
  return project.id;
};

const addPhase = async (projectId: string, name: string, sort: number) =>
  (await one<{ id: string }>(
    "INSERT INTO project_phases (name, color_code, project_id, sort_index) VALUES ($1, '#4c9aff', $2, $3) RETURNING id",
    [name, projectId, sort]
  )).id;

let sortOrder = 0;
const addTask = async (projectId: string, reporterId: string, name: string, parentId: string | null = null) =>
  (await one<{ id: string }>(
    `INSERT INTO tasks (name, project_id, reporter_id, status_id, priority_id, parent_task_id, sort_order)
     VALUES ($1, $2, $3, (SELECT id FROM task_statuses WHERE project_id = $2 LIMIT 1), (SELECT id FROM task_priorities LIMIT 1), $4, $5)
     RETURNING id`,
    [name, projectId, reporterId, parentId, ++sortOrder]
  )).id;

/** `viaTask`: added to the project only by a task assignment (a task-only member, see added_via_task_assignment). */
const addProjectMember = async (projectId: string, teamMemberId: string, roleId: string, accessKey = "MEMBER", viaTask = false) =>
  (await one<{ id: string }>(
    `INSERT INTO project_members (team_member_id, project_access_level_id, project_id, role_id, added_via_task_assignment)
     VALUES ($1, (SELECT id FROM project_access_levels WHERE key = $4), $2, $3, $5) RETURNING id`,
    [teamMemberId, projectId, roleId, accessKey, viaTask]
  )).id;

const assign = async (taskId: string, projectMemberId: string, teamMemberId: string, by: string) =>
  q("INSERT INTO tasks_assignees (task_id, project_member_id, team_member_id, assigned_by) VALUES ($1, $2, $3, $4)", [
    taskId, projectMemberId, teamMemberId, by,
  ]);

let world: IWorld;
let actor: IPassportSession;
const sessions = new Map<PersonKey, IPassportSession>();

const seed = async (): Promise<IWorld> => {
  const team = await registerTeam("Access");
  const { teamId, roles, ownerUserId } = team;
  const people = {
    ADMIN: await addPerson(teamId, roles.Admin, `Admin Ann ${suffix}`),
    LEAD: await addPerson(teamId, roles["Team Lead"], `Lead Hossam ${suffix}`),
    MEM: await addPerson(teamId, roles.Member, `Member Mona ${suffix}`),
    MEM_R: await addPerson(teamId, roles.Member, `Restricted Rami ${suffix}`),
    OUT: await addPerson(teamId, roles.Member, `Outsider Omar ${suffix}`),
    PH: await addPerson(teamId, roles.Member, `Phase Pia ${suffix}`),
    GUEST: await addPerson(teamId, roles.Member, `Guest Gina ${suffix}`, true),
    GUEST_OUT: await addPerson(teamId, roles.Member, `Guest Gus ${suffix}`, true),
  };
  const P = await addProject(teamId, ownerUserId, `Amlak Taiba 15 ${suffix}`, "AT", false);
  const R = await addProject(teamId, ownerUserId, `Restricted R ${suffix}`, "RR", true);
  const phases = { A: await addPhase(P, "Design", 0), B: await addPhase(P, "3Ds", 1), C: await addPhase(P, "Exterior", 2) };
  const a1 = await addTask(P, ownerUserId, "a1");
  const tasks: Record<TaskKey, string> = {
    a1,
    a1s: await addTask(P, ownerUserId, "a1 subtask", a1),
    b1: await addTask(P, ownerUserId, "b1"),
    c1: await addTask(P, ownerUserId, "c1"),
    n1: await addTask(P, ownerUserId, "n1 (no phase)"),
    r1: await addTask(R, ownerUserId, "r1"),
    r2: await addTask(R, ownerUserId, "r2"),
  };
  for (const [task, phase] of [["a1", "A"], ["b1", "B"], ["c1", "C"]] as Array<[TaskKey, PhaseKey]>) {
    await q("INSERT INTO task_phase (task_id, phase_id) VALUES ($1, $2)", [tasks[task], phases[phase]]);
  }
  await addProjectMember(P, people.LEAD.teamMemberId, roles["Team Lead"]);
  const memP = await addProjectMember(P, people.MEM.teamMemberId, roles.Member);
  const memR = await addProjectMember(R, people.MEM_R.teamMemberId, roles.Member, "MEMBER", true);
  await addProjectMember(P, people.GUEST.teamMemberId, roles.Member, "GUEST");
  await assign(tasks.a1, memP, people.MEM.teamMemberId, ownerUserId);
  await assign(tasks.c1, memP, people.MEM.teamMemberId, ownerUserId);
  await assign(tasks.r1, memR, people.MEM_R.teamMemberId, ownerUserId);
  await q("INSERT INTO project_phase_assignees (phase_id, team_member_id) VALUES ($1, $2)", [phases.A, people.PH.teamMemberId]);

  const other = await registerTeam("Other");
  const otherTeamProject = await addProject(other.teamId, other.ownerUserId, `Other ${suffix}`, "OT", false);
  const otherTeamPhase = await addPhase(otherTeamProject, "Other phase", 0);
  const otherTeamMember = (await addPerson(other.teamId, other.roles.Member, `Other Member ${suffix}`)).teamMemberId;

  return { ...team, people, P, R, phases, tasks, otherTeamProject, otherTeamMember, otherTeamPhase };
};

const sessionOf = (key: PersonKey) => sessions.get(key) as IPassportSession;
const userOf = (key: PersonKey) => world.people[key].userId;
const tmOf = (key: PersonKey) => world.people[key].teamMemberId;
const taskName = (id: string) => (Object.entries(world.tasks).find(([, value]) => value === id) || ["?"])[0];
const phaseName = (id: string) => (Object.entries(world.phases).find(([, value]) => value === id) || ["?"])[0];

/** The tasks of a project the person sees in List/Board/Roadmap (the shared scope filter). */
const visibleTasks = async (key: PersonKey, projectId: string): Promise<string[]> => {
  const scope = await resolveAssigneeTaskScope(userOf(key), projectId, sessionOf(key));
  const filter = buildAssigneeScopeFilter(scope, "t.id", 2);
  const rows = await q<{ id: string }>(
    `SELECT t.id FROM tasks t WHERE t.project_id = $1 ${filter.clause ? `AND ${filter.clause}` : ""}`,
    [projectId, ...filter.params]
  );
  return rows.map((row) => taskName(row.id)).sort();
};

const visiblePhases = async (key: PersonKey, projectId: string): Promise<string[]> => {
  const visibility = await resolvePhaseVisibility(sessionOf(key), projectId);
  const ids = await getVisiblePhaseIds(visibility, Object.values(world.phases));
  return [...ids].map(phaseName).sort();
};

const canList = async (key: PersonKey, projectId: string): Promise<boolean> =>
  (await one<{ ok: boolean }>(`SELECT ${buildUserCanListProjectSql("$1::UUID", "$2::UUID", "$3::UUID")} AS ok`, [
    projectId, userOf(key), world.teamId,
  ])).ok;

const runVerify = async (key: PersonKey, projectId: string, allowPhaseOnly: boolean): Promise<number> => {
  const req = { user: sessionOf(key), params: { id: projectId }, path: "/x" } as unknown as IWorkLenzRequest;
  let status = 0;
  const res = {
    status: (code: number) => { status = code; return res; },
    send: () => res,
  } as unknown as IWorkLenzResponse;
  await verifyProjectAccess("params", "id", { allowPhaseOnly })(req, res, () => { status = 200; });
  return status;
};

const setOverrideRow = async (key: PersonKey, projectId: string, level: string, phases: PhaseKey[] = [], tasks: TaskKey[] = []) => {
  await q("DELETE FROM project_access_overrides WHERE project_id = $1 AND team_member_id = $2", [projectId, tmOf(key)]);
  await q("INSERT INTO project_access_overrides (project_id, team_member_id, level) VALUES ($1, $2, $3)", [projectId, tmOf(key), level]);
  for (const phase of phases) {
    await q("INSERT INTO project_access_phase_grants (project_id, team_member_id, phase_id) VALUES ($1, $2, $3)", [projectId, tmOf(key), world.phases[phase]]);
  }
  for (const task of tasks) {
    await q("INSERT INTO project_access_task_grants (project_id, team_member_id, task_id) VALUES ($1, $2, $3)", [projectId, tmOf(key), world.tasks[task]]);
  }
};
const clearOverrides = () => q("DELETE FROM project_access_overrides WHERE team_member_id = ANY($1::UUID[])", [
  Object.values(world.people).map((person) => person.teamMemberId),
]);

interface IApiResult { status: number; body: { done: boolean; body: unknown; message?: string } }
const callApi = async (
  method: "getProjectAccess" | "setProjectAccess" | "resetProjectAccess" | "searchTasks" | "searchProjects",
  params: Record<string, string>,
  body: unknown = {},
  query: Record<string, string> = {},
  user: IPassportSession = actor,
  viewAsActor?: IPassportSession
): Promise<IApiResult> => {
  const req = { user, params, body, query, viewAsActor, method: "PUT" } as unknown as IWorkLenzRequest;
  const result: IApiResult = { status: 200, body: { done: false, body: null } };
  const res = {
    status: (code: number) => { result.status = code; return res; },
    send: (payload: IApiResult["body"]) => { result.body = payload; return res; },
  } as unknown as IWorkLenzResponse;
  let passed = false;
  accessOverviewAdminValidator(req, res, () => { passed = true; });
  if (!passed) return result;
  await AccessOverviewController[method](req, res);
  return result;
};

integration("access overrides (real database)", () => {
  beforeAll(async () => {
    world = await seed();
    const actorRow = await one<IMemberSessionRow>(buildActiveMemberRowsSql("AND tm.id = $2::UUID"), [world.teamId, world.people.ADMIN.teamMemberId]);
    actor = {
      id: actorRow.user_id, name: actorRow.name ?? undefined, email: actorRow.email ?? undefined,
      team_id: world.teamId, team_member_id: actorRow.team_member_id, is_admin: true, owner: false,
      role_name: "Admin", organization_id: world.orgId,
    } as IPassportSession;
    const rows = await q<IMemberSessionRow>(buildActiveMemberRowsSql(), [world.teamId]);
    for (const key of Object.keys(world.people) as PersonKey[]) {
      const row = rows.find((r) => r.team_member_id === world.people[key].teamMemberId) as IMemberSessionRow;
      sessions.set(key, buildMemberSession(actor, row));
    }
  }, 60000);

  afterEach(() => clearOverrides());
  afterAll(async () => {
    await (db as unknown as { end: () => Promise<void> }).end();
  });

  describe("automatic (no override) is unchanged", () => {
    it("derives access from membership, role and phase assignment", async () => {
      expect(await visibleTasks("MEM", world.P)).toEqual(["a1", "a1s", "b1", "c1", "n1"]);
      expect(await visibleTasks("LEAD", world.P)).toEqual(["a1", "a1s", "b1", "c1", "n1"]);
      expect(await visibleTasks("PH", world.P)).toEqual(["a1", "a1s"]);
      expect(await visibleTasks("MEM_R", world.R)).toEqual(["r1"]);
      expect(await visibleTasks("GUEST", world.P)).toEqual(["a1", "a1s", "b1", "c1", "n1"]);
      expect(await canList("OUT", world.P)).toBe(false);
      expect(await canList("PH", world.P)).toBe(true);
      expect(await canList("GUEST_OUT", world.P)).toBe(false);
      expect(await visiblePhases("PH", world.P)).toEqual(["A"]);
    });
  });

  describe("whole_project", () => {
    it("gives a non-member Member-level access to the whole project", async () => {
      await setOverrideRow("OUT", world.P, "whole_project");
      expect(await canList("OUT", world.P)).toBe(true);
      expect(await visibleTasks("OUT", world.P)).toEqual(["a1", "a1s", "b1", "c1", "n1"]);
      expect(await visiblePhases("OUT", world.P)).toEqual(["A", "B", "C"]);
      const access = await getProjectAccess(sessionOf("OUT"), world.P);
      expect(access.isProjectMember).toBe(true);
      expect(access.overrideLevel).toBe("whole_project");
      expect(access.permissions.tasks).toBe(true);
      expect(access.permissions.settings).toBe(false);
      expect(access.permissions.finance).toBe(false);
      expect((await checkProjectRolePermission(userOf("OUT"), world.P, PROJECT_ROLE_PERMISSIONS.VIEW_PROJECT)).allowed).toBe(true);
      expect(await runVerify("OUT", world.P, false)).toBe(200);
      expect(await canUserEditTask(userOf("OUT"), world.tasks.b1, sessionOf("OUT"))).toBe(true);
    });

    it("overrides 'Show only assigned tasks to members' and a Team Lead's phase grouping limit", async () => {
      await setOverrideRow("MEM_R", world.R, "whole_project");
      expect(await visibleTasks("MEM_R", world.R)).toEqual(["r1", "r2"]);
      expect(await canUserViewTask(userOf("MEM_R"), world.tasks.r2, sessionOf("MEM_R"))).toBe(true);
      // Automatic: a Team Lead's Phase grouping only shows phases with their (team's) tasks: none here.
      expect(await visiblePhases("LEAD", world.P)).toEqual([]);
      await setOverrideRow("LEAD", world.P, "whole_project");
      expect((await resolvePhaseVisibility(sessionOf("LEAD"), world.P)).restricted).toBe(false);
      expect(await visiblePhases("LEAD", world.P)).toEqual(["A", "B", "C"]);
    });
  });

  describe("phases", () => {
    it("limits a Team Lead project member to the granted phases, with Member rights", async () => {
      await setOverrideRow("LEAD", world.P, "phases", ["B"]);
      expect(await visibleTasks("LEAD", world.P)).toEqual(["b1"]);
      expect(await visiblePhases("LEAD", world.P)).toEqual(["B"]);
      expect(await canList("LEAD", world.P)).toBe(true);
      const access = await getProjectAccess(sessionOf("LEAD"), world.P);
      expect(access.permissions.settings).toBe(false);
      expect(access.permissions.members.add).toBe(false);
      expect(access.permissions.tasks).toBe(true);
      expect(await canUserViewTask(userOf("LEAD"), world.tasks.a1, sessionOf("LEAD"))).toBe(false);
      expect(await canUserEditTask(userOf("LEAD"), world.tasks.b1, sessionOf("LEAD"))).toBe(true);
      expect(await canUserEditTask(userOf("LEAD"), world.tasks.a1, sessionOf("LEAD"))).toBe(false);
      expect((await checkTaskRolePermission(userOf("LEAD"), world.tasks.a1, PROJECT_ROLE_PERMISSIONS.VIEW_PROJECT)).allowed).toBe(false);
      expect((await checkTaskRolePermission(userOf("LEAD"), world.tasks.b1, PROJECT_ROLE_PERMISSIONS.VIEW_PROJECT)).allowed).toBe(true);
    });

    it("gives a non-member phase-scoped access (phase-only routes only)", async () => {
      await setOverrideRow("OUT", world.P, "phases", ["C"]);
      expect(await canList("OUT", world.P)).toBe(true);
      expect(await visibleTasks("OUT", world.P)).toEqual(["c1"]);
      expect(await visiblePhases("OUT", world.P)).toEqual(["C"]);
      expect((await getProjectAccess(sessionOf("OUT"), world.P)).isPhaseOnly).toBe(true);
      expect(await runVerify("OUT", world.P, true)).toBe(200);
      expect(await runVerify("OUT", world.P, false)).toBe(403);
      expect((await getProjectRolePermissionFlags(userOf("OUT"), world.P)).create_tasks).toBe(false);
    });

    it("adds the phases they are an assignee of to the granted phases", async () => {
      await setOverrideRow("PH", world.P, "phases", ["B"]);
      expect(await visibleTasks("PH", world.P)).toEqual(["a1", "a1s", "b1"]);
      expect(await visiblePhases("PH", world.P)).toEqual(["A", "B"]);
    });
  });

  describe("tasks", () => {
    it("limits a member to the granted tasks plus their assigned tasks", async () => {
      await setOverrideRow("MEM", world.P, "tasks", [], ["b1"]);
      expect(await visibleTasks("MEM", world.P)).toEqual(["a1", "b1", "c1"]);
      expect(await visiblePhases("MEM", world.P)).toEqual(["A", "B", "C"]);
      expect(await canUserViewTask(userOf("MEM"), world.tasks.n1, sessionOf("MEM"))).toBe(false);
      expect(await canUserEditTask(userOf("MEM"), world.tasks.b1, sessionOf("MEM"))).toBe(true);
      expect(await isAssigneeScopeReadonlyForTask(userOf("MEM"), world.tasks.b1, sessionOf("MEM"))).toBe(false);
    });

    it("shows the subtasks of a granted task, and its parent of a granted subtask read-only", async () => {
      await setOverrideRow("OUT", world.P, "tasks", [], ["a1s"]);
      expect(await visibleTasks("OUT", world.P)).toEqual(["a1", "a1s"]);
      expect(await isAssigneeScopeReadonlyForTask(userOf("OUT"), world.tasks.a1, sessionOf("OUT"))).toBe(true);
      expect(await canUserEditTask(userOf("OUT"), world.tasks.a1s, sessionOf("OUT"))).toBe(true);
      await setOverrideRow("OUT", world.P, "tasks", [], ["a1"]);
      expect(await visibleTasks("OUT", world.P)).toEqual(["a1", "a1s"]);
      expect(await runVerify("OUT", world.P, true)).toBe(200);
      expect(await runVerify("OUT", world.P, false)).toBe(403);
    });

    it("applies to a guest project member (never above their guest rights)", async () => {
      await setOverrideRow("GUEST", world.P, "tasks", [], ["b1"]);
      expect(await visibleTasks("GUEST", world.P)).toEqual(["b1"]);
      const access = await getProjectAccess(sessionOf("GUEST"), world.P);
      expect(access.isGuest).toBe(true);
      expect(access.permissions.docs).toBe(false);
      expect(access.permissions.settings).toBe(false);
    });
  });

  describe("none", () => {
    it("takes the project away from a member everywhere", async () => {
      await setOverrideRow("MEM", world.P, "none");
      expect(await canList("MEM", world.P)).toBe(false);
      expect(await visibleTasks("MEM", world.P)).toEqual([]);
      expect(await visiblePhases("MEM", world.P)).toEqual([]);
      expect((await getProjectAccess(sessionOf("MEM"), world.P)).permissions.tasks).toBe(false);
      expect((await checkProjectRolePermission(userOf("MEM"), world.P, PROJECT_ROLE_PERMISSIONS.VIEW_PROJECT)).allowed).toBe(false);
      expect(await runVerify("MEM", world.P, true)).toBe(403);
      expect(await canUserAccessTaskDetail(userOf("MEM"), world.tasks.a1, sessionOf("MEM"))).toBe(false);
      expect(await canUserEditTask(userOf("MEM"), world.tasks.a1, sessionOf("MEM"))).toBe(false);
      expect(await getVisibleProjectIds(userOf("MEM"), world.teamId, { includePhaseOnly: true })).not.toContain(world.P);
      const multi = buildMultiProjectAssigneeScopeClause("t.id", 2, false, false);
      const rows = await q<{ id: string }>(
        `SELECT t.id FROM tasks t JOIN projects p ON p.id = t.project_id WHERE p.team_id = $1 ${multi}`,
        [world.teamId, userOf("MEM")]
      );
      expect(rows.map((row) => taskName(row.id))).not.toContain("a1");
    });

    it("takes the project away from a phase assignee and a Team Lead member", async () => {
      await setOverrideRow("PH", world.P, "none");
      await setOverrideRow("LEAD", world.P, "none");
      expect(await canList("PH", world.P)).toBe(false);
      expect(await visibleTasks("PH", world.P)).toEqual([]);
      expect(await runVerify("PH", world.P, true)).toBe(403);
      expect(await canList("LEAD", world.P)).toBe(false);
      expect(await runVerify("LEAD", world.P, false)).toBe(403);
    });
  });

  it("never limits Owners/Admins", async () => {
    await setOverrideRow("ADMIN", world.P, "none");
    expect(await visibleTasks("ADMIN", world.P)).toEqual(["a1", "a1s", "b1", "c1", "n1"]);
    expect((await getProjectAccess(sessionOf("ADMIN"), world.P)).permissions.settings).toBe(true);
    expect(await runVerify("ADMIN", world.P, false)).toBe(200);
  });

  it("never gives a guest who is not a project member more than they had", async () => {
    await setOverrideRow("GUEST_OUT", world.P, "whole_project");
    expect(await canList("GUEST_OUT", world.P)).toBe(false);
    expect(await runVerify("GUEST_OUT", world.P, true)).toBe(403);
    expect((await getProjectAccess(sessionOf("GUEST_OUT"), world.P)).permissions.tasks).toBe(false);
  });

  it("filters socket payloads per viewer", async () => {
    await setOverrideRow("MEM", world.P, "tasks", [], []);
    await setOverrideRow("LEAD", world.P, "phases", ["B"]);
    await setOverrideRow("GUEST", world.P, "none");
    const viewers = await getUsersWhoCanViewTask(
      ["MEM", "LEAD", "GUEST", "ADMIN"].map((key) => userOf(key as PersonKey)),
      world.tasks.b1
    );
    expect(viewers.has(userOf("LEAD"))).toBe(true);
    expect(viewers.has(userOf("ADMIN"))).toBe(true);
    expect(viewers.has(userOf("MEM"))).toBe(false);
    expect(viewers.has(userOf("GUEST"))).toBe(false);
  });

  it("is reflected in the Access Overview, which agrees with the per-request helpers", async () => {
    await setOverrideRow("OUT", world.P, "tasks", [], ["b1", "n1"]);
    await setOverrideRow("LEAD", world.P, "phases", ["B", "C"]);
    await setOverrideRow("MEM", world.P, "none");
    const overview = await buildAccessOverview(actor);
    const line = (key: PersonKey) =>
      overview.members.find((m) => m.team_member_id === tmOf(key))?.projects.find((p) => p.project_id === world.P);
    expect(line("OUT")).toMatchObject({ kind: "selected_tasks", level: "tasks", override: { level: "tasks", granted_task_count: 2 } });
    expect(line("LEAD")).toMatchObject({ kind: "phase_only", level: "phases", override: { level: "phases" } });
    expect(line("LEAD")?.phases.map((p) => p.name)).toEqual(["3Ds", "Exterior"]);
    expect(line("MEM")).toMatchObject({ kind: "no_access", level: null, override: { level: "none" } });
    expect(line("PH")).toMatchObject({ kind: "phase_only", override: null });
    for (const key of ["OUT", "LEAD", "MEM", "PH", "GUEST"] as PersonKey[]) {
      const direct = await describeMemberProjectAccess(sessionOf(key), world.P);
      expect({ kind: line(key)?.kind, level: line(key)?.level }).toEqual({ kind: direct.kind, level: direct.level });
    }
  });

  describe("admin API", () => {
    const path = (key: PersonKey, projectId = world.P) => ({ teamMemberId: tmOf(key), projectId });

    it("refuses non-admins and View as (403)", async () => {
      expect((await callApi("getProjectAccess", path("MEM"), {}, {}, sessionOf("LEAD"))).status).toBe(403);
      expect((await callApi("setProjectAccess", path("MEM"), { level: "none" }, {}, sessionOf("MEM"), actor)).status).toBe(403);
    });

    it("validates the team, the level, phases and tasks", async () => {
      expect((await callApi("getProjectAccess", path("MEM", world.otherTeamProject))).status).toBe(404);
      expect((await callApi("getProjectAccess", { teamMemberId: world.otherTeamMember, projectId: world.P })).status).toBe(404);
      expect((await callApi("getProjectAccess", { teamMemberId: "nope", projectId: world.P })).status).toBe(400);
      expect((await callApi("setProjectAccess", path("MEM"), { level: "everything" })).status).toBe(400);
      expect((await callApi("setProjectAccess", path("MEM"), { level: "phases", phase_ids: [world.otherTeamPhase] })).status).toBe(400);
      expect((await callApi("setProjectAccess", path("MEM"), { level: "phases", phase_ids: [] })).status).toBe(400);
      expect((await callApi("setProjectAccess", path("MEM"), { level: "tasks", task_ids: [world.tasks.r1] })).status).toBe(400);
      expect((await callApi("setProjectAccess", path("ADMIN"), { level: "none" })).status).toBe(400);
      expect((await callApi("setProjectAccess", path("GUEST_OUT"), { level: "whole_project" })).status).toBe(400);
      expect((await callApi("searchTasks", { projectId: world.otherTeamProject })).status).toBe(404);
      expect(await q("SELECT 1 FROM project_access_overrides WHERE team_member_id = $1", [tmOf("MEM")])).toHaveLength(0);
    });

    it("sets, reads and resets an override, with Audit Log rows, without touching assignments", async () => {
      const assignmentsBefore = await q("SELECT task_id FROM tasks_assignees WHERE team_member_id = $1 ORDER BY task_id", [tmOf("LEAD")]);
      const set = await callApi("setProjectAccess", path("LEAD"), { level: "phases", phase_ids: [world.phases.B] });
      expect(set.status).toBe(200);
      const details = set.body.body as { override: { level: string }; phases: Array<{ id: string; granted: boolean }>; current: { level: string } };
      expect(details.override.level).toBe("phases");
      expect(details.current.level).toBe("phases");
      expect(details.phases.find((p) => p.id === world.phases.B)?.granted).toBe(true);
      expect(await visibleTasks("LEAD", world.P)).toEqual(["b1"]);

      const tasksSet = await callApi("setProjectAccess", path("LEAD"), { level: "tasks", task_ids: [world.tasks.c1], phase_ids: [world.phases.A] });
      expect(tasksSet.status).toBe(200);
      expect(await q("SELECT 1 FROM project_access_phase_grants WHERE team_member_id = $1", [tmOf("LEAD")])).toHaveLength(0);
      expect(await visibleTasks("LEAD", world.P)).toEqual(["c1"]);

      const reset = await callApi("resetProjectAccess", path("LEAD"));
      expect(reset.status).toBe(200);
      expect((reset.body.body as { override: unknown }).override).toBeNull();
      expect(await q("SELECT 1 FROM project_access_task_grants WHERE team_member_id = $1", [tmOf("LEAD")])).toHaveLength(0);
      expect(await visibleTasks("LEAD", world.P)).toEqual(["a1", "a1s", "b1", "c1", "n1"]);
      expect(await q("SELECT task_id FROM tasks_assignees WHERE team_member_id = $1 ORDER BY task_id", [tmOf("LEAD")])).toEqual(assignmentsBefore);
      expect(await q("SELECT 1 FROM project_phase_assignees WHERE team_member_id = $1", [tmOf("LEAD")])).toHaveLength(0);

      await new Promise((resolve) => setTimeout(resolve, 300));
      const audit = await q<{ old_value: string; new_value: string; event_type: string }>(
        "SELECT old_value, new_value, event_type FROM audit_events WHERE team_id = $1 AND event_type = 'project_access_changed' ORDER BY created_at",
        [world.teamId]
      );
      expect(audit.map((row) => [row.old_value, row.new_value])).toEqual([
        ["Automatic (from membership)", "Phases: 3Ds"],
        ["Phases: 3Ds", "Tasks: 1 selected + their assigned tasks"],
        ["Tasks: 1 selected + their assigned tasks", "Automatic (from membership)"],
      ]);
    });

    it("adds access to a project the person has none in, and searches tasks and projects", async () => {
      expect(await canList("OUT", world.R)).toBe(false);
      expect((await callApi("setProjectAccess", path("OUT", world.R), { level: "whole_project" })).status).toBe(200);
      expect(await canList("OUT", world.R)).toBe(true);
      expect(await visibleTasks("OUT", world.R)).toEqual(["r1", "r2"]);

      const search = await callApi("searchTasks", { projectId: world.P }, {}, { search: "b1" });
      expect((search.body.body as { total: number; data: Array<{ name: string; task_key: string; phase_name: string }> }).data)
        .toEqual([expect.objectContaining({ name: "b1", phase_name: "3Ds", task_key: expect.stringMatching(/^AT-\d+$/) })]);
      const projects = await callApi("searchProjects", {}, {}, { search: "Restricted" });
      expect((projects.body.body as Array<{ id: string }>).map((p) => p.id)).toEqual([world.R]);
    });
  });
});
