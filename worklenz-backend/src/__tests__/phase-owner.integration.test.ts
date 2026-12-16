/**
 * Phase owner against a real, fully migrated PostgreSQL database: the controller, the helper, the
 * projects list column and the deadline recipients run their real SQL. Skipped unless
 * TEST_PHASE_OWNER_DATABASE_URL points at a DISPOSABLE database with every migration applied (the test
 * seeds its own team, with unique names, and leaves it behind).
 *
 *   TEST_PHASE_OWNER_DATABASE_URL=postgres://user@host:port/db npx jest phase-owner.integration
 */

jest.mock("../config/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Pool } = require("pg");
  const url = process.env.TEST_PHASE_OWNER_DATABASE_URL;
  const pool = url ? new Pool({ connectionString: url, max: 4 }) : null;
  return {
    __esModule: true,
    default: pool
      ? { pool, query: (text: string, params?: unknown[]) => pool.query(text, params), connect: () => pool.connect() }
      : { query: jest.fn(), connect: jest.fn() },
  };
});

import { randomUUID } from "crypto";
import db from "../config/db";
import ProjectsController from "../controllers/projects-controller";
import TaskPhasesController from "../controllers/task-phases-controller";
import { IPassportSession } from "../interfaces/passport-session";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import taskPhasesApiRouter from "../routes/apis/task-phases-api-router";
import { getDeadlineRecipients, IDeadlineCandidate } from "../services/deadline-notifications/deadline-notifications.service";
import { DEADLINE_RECIPIENT_ROLES } from "../services/deadline-notifications/deadline-rules";
import { getOverrideDetails } from "../services/project-access-override.service";
import { buildProjectPhaseOwnersSql, getPhaseOwner, getPhaseOwners, IProjectPhaseOwner } from "../shared/phase-owner";

const integration = process.env.TEST_PHASE_OWNER_DATABASE_URL ? describe : describe.skip;

interface IPhasePayload {
  id: string;
  default_assignee_id: string | null;
  default_assignee_ids: string[];
  default_assignees: Array<{ id: string; name: string; avatar_url: string | null; is_owner: boolean }>;
  owner_team_member_id: string | null;
  owner_team_member_ids: string[];
}

interface IPerson {
  userId: string;
  teamMemberId: string;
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
  const ownerMember = await one<{ id: string }>("SELECT id FROM team_members WHERE team_id = $1 AND user_id = $2", [teamId, result.result.id]);
  return { teamId, roles, ownerUserId: result.result.id, ownerTeamMemberId: ownerMember.id };
};

const addPerson = async (teamId: string, roleId: string, name: string, isGuest = false): Promise<IPerson> => {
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

const addProject = async (teamId: string, ownerId: string, name: string, key: string, phaseAssigneesEnabled = true) => {
  const project = await one<{ id: string }>(
    `INSERT INTO projects (name, key, team_id, owner_id, status_id, priority_id, phase_assignees_enabled)
     VALUES ($1, $2, $3, $4, (SELECT id FROM sys_project_statuses LIMIT 1), (SELECT id FROM sys_project_priorities LIMIT 1), $5)
     RETURNING id`,
    [name, key, teamId, ownerId, phaseAssigneesEnabled]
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
const addTask = async (projectId: string, reporterId: string, name: string, phaseId: string | null, parentId: string | null = null) => {
  const task = await one<{ id: string }>(
    `INSERT INTO tasks (name, project_id, reporter_id, status_id, priority_id, parent_task_id, sort_order)
     VALUES ($1, $2, $3, (SELECT id FROM task_statuses WHERE project_id = $2 LIMIT 1), (SELECT id FROM task_priorities LIMIT 1), $4, $5)
     RETURNING id`,
    [name, projectId, reporterId, parentId, ++sortOrder]
  );
  if (phaseId) await q("INSERT INTO task_phase (task_id, phase_id) VALUES ($1, $2)", [task.id, phaseId]);
  return task.id;
};

interface IWorld {
  teamId: string;
  ownerUserId: string;
  ownerTeamMemberId: string;
  P: string;
  design: string;
  build: string;
  empty: string;
  ana: IPerson;
  ben: IPerson;
  cara: IPerson;
  guest: IPerson;
  member: IPerson;
  outsider: string;
  taskDesign: string;
  subtaskDesign: string;
  taskNoPhase: string;
}

let world: IWorld;

const makeResponse = () => {
  const res = { statusCode: 0, body: undefined as unknown, status: jest.fn(), send: jest.fn() };
  res.status.mockImplementation((code: number) => {
    res.statusCode = code;
    return res;
  });
  res.send.mockImplementation((body: unknown) => {
    res.body = body;
    return res;
  });
  return res;
};

const adminUser = () => ({ id: world.ownerUserId, team_id: world.teamId, team_member_id: world.ownerTeamMemberId, owner: true, is_admin: true });

const call = async (
  handler: (req: IWorkLenzRequest, res: IWorkLenzResponse) => Promise<IWorkLenzResponse>,
  request: Partial<Record<"params" | "query" | "body", unknown>>
) => {
  const res = makeResponse();
  await handler.call(
    TaskPhasesController,
    { params: {}, query: {}, body: {}, user: adminUser(), ...request } as unknown as IWorkLenzRequest,
    res as unknown as IWorkLenzResponse
  );
  return res as { statusCode: number; body: { done: boolean; body: IPhasePayload; message?: string | null } };
};

/** Sets the complete list of owners of a phase (a single id, null or [] included). */
const setOwner = (phaseId: string, ownerIds: string | string[] | null, extra: Record<string, unknown> = {}, projectId = world?.P) =>
  call(TaskPhasesController.updateOwner, {
    params: { id: phaseId },
    query: { id: projectId },
    body: { owner_team_member_ids: ownerIds === null ? [] : Array.isArray(ownerIds) ? ownerIds : [ownerIds], ...extra },
  });

const setAssignees = (phaseId: string, ids: string[]) =>
  call(TaskPhasesController.updateDefaultAssignee, {
    params: { id: phaseId },
    query: { id: world.P },
    body: { default_assignee_ids: ids },
  });

const listPhases = async (): Promise<IPhasePayload[]> => {
  const res = makeResponse();
  await TaskPhasesController.get(
    { params: {}, query: { id: world.P }, body: {}, user: adminUser() } as unknown as IWorkLenzRequest,
    res as unknown as IWorkLenzResponse
  );
  return (res.body as { body: IPhasePayload[] }).body;
};

const ownersInDb = async (phaseId: string) =>
  (await q<{ team_member_id: string }>(
    "SELECT team_member_id FROM project_phase_assignees WHERE phase_id = $1 AND is_owner IS TRUE",
    [phaseId]
  )).map((row) => row.team_member_id);

integration("phase owner (real database)", () => {
  beforeAll(async () => {
    const team = await registerTeam("PhaseOwner");
    const { teamId, roles, ownerUserId, ownerTeamMemberId } = team;
    const ana = await addPerson(teamId, roles.Member, `Ana Assignee ${suffix}`);
    const ben = await addPerson(teamId, roles.Member, `Ben Assignee ${suffix}`);
    const cara = await addPerson(teamId, roles.Member, `Cara Candidate ${suffix}`);
    const guest = await addPerson(teamId, roles.Member, `Gina Guest ${suffix}`, true);
    const member = await addPerson(teamId, roles.Member, `Mona Member ${suffix}`);
    const P = await addProject(teamId, ownerUserId, `Owner project ${suffix}`, "OP");
    const design = await addPhase(P, "Design", 3);
    const build = await addPhase(P, "Build", 2);
    const empty = await addPhase(P, "Handover", 1);
    await q(
      `INSERT INTO project_members (team_member_id, project_access_level_id, project_id, role_id)
       VALUES ($1, (SELECT id FROM project_access_levels WHERE key = 'MEMBER'), $2, $3)`,
      [member.teamMemberId, P, roles.Member]
    );
    const other = await registerTeam("PhaseOwnerOther");
    const outsider = (await addPerson(other.teamId, other.roles.Member, `Other Team ${suffix}`)).teamMemberId;
    const taskDesign = await addTask(P, ownerUserId, "design task", design);
    const subtaskDesign = await addTask(P, ownerUserId, "design subtask", null, taskDesign);
    const taskNoPhase = await addTask(P, ownerUserId, "no phase task", null);

    world = { teamId, ownerUserId, ownerTeamMemberId, P, design, build, empty, ana, ben, cara, guest, member, outsider, taskDesign, subtaskDesign, taskNoPhase };

    // Ana was added first, Ben second: the order must not decide who the owner is.
    await q("INSERT INTO project_phase_assignees (phase_id, team_member_id, created_at) VALUES ($1, $2, NOW() - INTERVAL '2 hours')", [design, ana.teamMemberId]);
    await q("INSERT INTO project_phase_assignees (phase_id, team_member_id, created_at) VALUES ($1, $2, NOW() - INTERVAL '1 hour')", [design, ben.teamMemberId]);
    await q("UPDATE project_phases SET default_assignee_id = $2 WHERE id = $1", [design, ana.teamMemberId]);
  });

  afterAll(async () => {
    await (db as unknown as { pool: { end: () => Promise<void> } }).pool.end();
  });

  it("has no owner by default: nobody is picked automatically, not even the first assignee", async () => {
    const design = (await listPhases()).find((phase) => phase.id === world.design) as IPhasePayload;
    expect(design.owner_team_member_id).toBeNull();
    expect(design.owner_team_member_ids).toEqual([]);
    expect(design.default_assignee_ids).toEqual([world.ana.teamMemberId, world.ben.teamMemberId]);
    expect(design.default_assignees.map((a) => a.is_owner)).toEqual([false, false]);
    expect(await getPhaseOwner(world.design)).toBeNull();
  });

  it("sets any assignee as the owner (the second one added) and lists the owner first with is_owner", async () => {
    const res = await setOwner(world.design, world.ben.teamMemberId);
    expect(res.statusCode).toBe(200);
    expect(res.body.body.owner_team_member_id).toBe(world.ben.teamMemberId);
    expect(res.body.body.owner_team_member_ids).toEqual([world.ben.teamMemberId]);
    expect(res.body.body.default_assignees.map((a) => [a.id, a.is_owner])).toEqual([
      [world.ben.teamMemberId, true],
      [world.ana.teamMemberId, false],
    ]);
    expect(res.body.body.default_assignee_ids).toEqual([world.ben.teamMemberId, world.ana.teamMemberId]);
    // The legacy single assignee is not rewritten by choosing an owner.
    expect(res.body.body.default_assignee_id).toBe(world.ana.teamMemberId);

    const design = (await listPhases()).find((phase) => phase.id === world.design) as IPhasePayload;
    expect(design.owner_team_member_id).toBe(world.ben.teamMemberId);
    expect(design.default_assignees[0]).toMatchObject({ id: world.ben.teamMemberId, is_owner: true });

    const owner = await getPhaseOwner(world.design);
    expect(owner).toMatchObject({ phase_id: world.design, team_member_id: world.ben.teamMemberId, user_id: world.ben.userId });
    expect(owner?.name).toContain("Ben Assignee");
  });

  it("a phase can have several owners; the list sent is exactly who owns it afterwards", async () => {
    const both = await setOwner(world.design, [world.ana.teamMemberId, world.ben.teamMemberId]);
    expect(both.statusCode).toBe(200);
    expect([...(await ownersInDb(world.design))].sort()).toEqual([world.ana.teamMemberId, world.ben.teamMemberId].sort());
    expect([...both.body.body.owner_team_member_ids].sort()).toEqual([world.ana.teamMemberId, world.ben.teamMemberId].sort());
    // Owners come first in the assignee list.
    expect(both.body.body.default_assignees.map((a) => a.is_owner)).toEqual([true, true]);

    // Sending only Ana takes the ownership off Ben, who stays an assignee of the phase.
    const onlyAna = await setOwner(world.design, [world.ana.teamMemberId]);
    expect(onlyAna.statusCode).toBe(200);
    expect(await ownersInDb(world.design)).toEqual([world.ana.teamMemberId]);
    expect(onlyAna.body.body.default_assignees.filter((a) => a.is_owner).map((a) => a.id)).toEqual([world.ana.teamMemberId]);
    expect(onlyAna.body.body.default_assignee_ids).toContain(world.ben.teamMemberId);
    expect((await getPhaseOwners(world.design)).map((owner) => owner.team_member_id)).toEqual([world.ana.teamMemberId]);
  });

  it("the older single owner_team_member_id still works", async () => {
    const res = await call(TaskPhasesController.updateOwner, {
      params: { id: world.design },
      query: { id: world.P },
      body: { owner_team_member_id: world.ana.teamMemberId },
    });
    expect(res.statusCode).toBe(200);
    expect(await ownersInDb(world.design)).toEqual([world.ana.teamMemberId]);
  });

  it("refuses a guest, another team's member and bad input, and changes nothing", async () => {
    for (const id of [world.guest.teamMemberId, world.outsider]) {
      expect((await setOwner(world.design, id)).statusCode).toBe(400);
      // One bad id refuses the whole list.
      expect((await setOwner(world.design, [world.ana.teamMemberId, id])).statusCode).toBe(400);
    }
    expect((await setOwner(world.design, "not-a-uuid")).statusCode).toBe(400);
    expect((await call(TaskPhasesController.updateOwner, { params: { id: world.design }, query: { id: world.P }, body: {} })).statusCode).toBe(400);
    // A phase of another project is not reachable through this project.
    expect((await setOwner(world.design, world.ana.teamMemberId, {}, randomUUID())).statusCode).toBe(400);
    expect(await ownersInDb(world.design)).toEqual([world.ana.teamMemberId]);
  });

  it("keeps the owner when the assignee list is edited and they stay on the phase", async () => {
    const res = await setAssignees(world.design, [world.ana.teamMemberId, world.ben.teamMemberId, world.cara.teamMemberId]);
    expect(res.statusCode).toBe(200);
    expect(res.body.body.owner_team_member_id).toBe(world.ana.teamMemberId);
    expect(res.body.body.default_assignee_ids).toEqual([world.ana.teamMemberId, world.ben.teamMemberId, world.cara.teamMemberId]);
  });

  it("clears the ownership when the owner is removed from the phase, without promoting anyone", async () => {
    const res = await setAssignees(world.design, [world.ben.teamMemberId, world.cara.teamMemberId]);
    expect(res.statusCode).toBe(200);
    expect(res.body.body.owner_team_member_id).toBeNull();
    expect(res.body.body.default_assignees.map((a) => a.is_owner)).toEqual([false, false]);
    expect(await ownersInDb(world.design)).toEqual([]);
    expect(await getPhaseOwner(world.design)).toBeNull();

    // Adding the former owner back does not give the ownership back either.
    const again = await setAssignees(world.design, [world.ben.teamMemberId, world.cara.teamMemberId, world.ana.teamMemberId]);
    expect(again.body.body.owner_team_member_id).toBeNull();
  });

  it("clears the owner with null and leaves the assignees in place", async () => {
    expect((await setOwner(world.design, world.ben.teamMemberId)).statusCode).toBe(200);
    const res = await setOwner(world.design, null);
    expect(res.statusCode).toBe(200);
    expect(res.body.body.owner_team_member_id).toBeNull();
    expect(res.body.body.default_assignee_ids).toHaveLength(3);
  });

  it("an owner who is not on the phase yet is added to it and becomes a member of the project", async () => {
    const before = await q("SELECT 1 FROM project_members WHERE project_id = $1 AND team_member_id = $2", [world.P, world.cara.teamMemberId]);
    expect(before).toHaveLength(0);

    const res = await setOwner(world.empty, world.cara.teamMemberId);
    expect(res.statusCode).toBe(200);
    expect(res.body.body.default_assignee_ids).toEqual([world.cara.teamMemberId]);
    expect(res.body.body.owner_team_member_id).toBe(world.cara.teamMemberId);
    expect(res.body.body.default_assignee_id).toBe(world.cara.teamMemberId);

    // They are a MEMBER of the project, flagged like a person added through a task assignment.
    const membership = await q<{ key: string; added_via_task_assignment: boolean }>(
      `SELECT pal.key, pm.added_via_task_assignment
       FROM project_members pm JOIN project_access_levels pal ON pal.id = pm.project_access_level_id
       WHERE pm.project_id = $1 AND pm.team_member_id = $2`,
      [world.P, world.cara.teamMemberId]
    );
    expect(membership).toEqual([{ key: "MEMBER", added_via_task_assignment: true }]);

    // Choosing the same person again does not add a second membership row.
    expect((await setOwner(world.empty, world.cara.teamMemberId)).statusCode).toBe(200);
    expect(await q("SELECT 1 FROM project_members WHERE project_id = $1 AND team_member_id = $2", [world.P, world.cara.teamMemberId])).toHaveLength(1);

    // Taking the ownership away leaves them on the phase and in the project.
    const cleared = await setOwner(world.empty, null);
    expect(cleared.body.body.default_assignee_ids).toEqual([world.cara.teamMemberId]);
    expect(await q("SELECT 1 FROM project_members WHERE project_id = $1 AND team_member_id = $2", [world.P, world.cara.teamMemberId])).toHaveLength(1);
  });

  it("a phase that only has the legacy single assignee: they can be made owner and get their assignee row", async () => {
    await q("DELETE FROM project_phase_assignees WHERE phase_id = $1", [world.build]);
    await q("UPDATE project_phases SET default_assignee_id = $2 WHERE id = $1", [world.build, world.ana.teamMemberId]);

    const before = (await listPhases()).find((phase) => phase.id === world.build) as IPhasePayload;
    expect(before.default_assignees).toEqual([expect.objectContaining({ id: world.ana.teamMemberId, is_owner: false })]);
    expect(before.owner_team_member_id).toBeNull();

    const res = await setOwner(world.build, world.ana.teamMemberId);
    expect(res.statusCode).toBe(200);
    expect(res.body.body.owner_team_member_id).toBe(world.ana.teamMemberId);
    expect(await ownersInDb(world.build)).toEqual([world.ana.teamMemberId]);
  });

  it("is refused while phase assignees are turned off for the project", async () => {
    await q("UPDATE projects SET phase_assignees_enabled = FALSE WHERE id = $1", [world.P]);
    try {
      expect((await setOwner(world.design, world.ben.teamMemberId)).statusCode).toBe(400);
    } finally {
      await q("UPDATE projects SET phase_assignees_enabled = TRUE WHERE id = $1", [world.P]);
    }
  });

  it("uses the same permission as editing phase assignees: a project Member is refused, an Owner passes", async () => {
    type Handler = (req: IWorkLenzRequest, res: IWorkLenzResponse, next: jest.Mock) => Promise<unknown>;
    const stack = (taskPhasesApiRouter as unknown as { stack: Array<{ route?: { path: string; stack: Array<{ handle: Handler }> } }> }).stack;
    const ownerRoute = stack.find((layer) => layer.route?.path === "/:id/owner")?.route;
    const assigneeRoute = stack.find((layer) => layer.route?.path === "/:id/default-assignee")?.route;
    expect(ownerRoute?.stack[0].handle).toBe(assigneeRoute?.stack[0].handle);

    const guard = ownerRoute?.stack[0].handle as Handler;
    const run = async (user: Record<string, unknown>) => {
      const res = makeResponse();
      const next = jest.fn();
      await guard(
        { params: { id: world.design }, query: { id: world.P }, body: {}, user } as unknown as IWorkLenzRequest,
        res as unknown as IWorkLenzResponse,
        next
      );
      return { res, next };
    };

    const asMember = await run({ id: world.member.userId, team_id: world.teamId, team_member_id: world.member.teamMemberId, owner: false, is_admin: false });
    expect(asMember.next).not.toHaveBeenCalled();
    expect(asMember.res.statusCode).toBe(403);

    const asOwner = await run(adminUser());
    expect(asOwner.next).toHaveBeenCalled();
  });

  it("projects list: one aggregated value per project with each owner and the phases they own", async () => {
    await setAssignees(world.design, [world.ana.teamMemberId, world.ben.teamMemberId]);
    await setOwner(world.design, world.ben.teamMemberId);
    await setOwner(world.build, world.ana.teamMemberId);
    await setOwner(world.empty, world.ana.teamMemberId);

    const row = await one<{ phase_owners: IProjectPhaseOwner[] }>(
      `SELECT ${buildProjectPhaseOwnersSql("p.id", "p.phase_assignees_enabled")} AS phase_owners FROM projects p WHERE p.id = $1`,
      [world.P]
    );
    expect(row.phase_owners.map((owner) => [owner.team_member_id, owner.phases])).toEqual([
      [world.ben.teamMemberId, ["Design"]],
      [world.ana.teamMemberId, ["Build", "Handover"]],
    ]);
    expect(row.phase_owners[0].name).toContain("Ben Assignee");

    // The projects list endpoint returns it on every project row.
    const res = makeResponse();
    await ProjectsController.get(
      { params: {}, query: { index: "1", size: "50" }, body: {}, user: adminUser() } as unknown as IWorkLenzRequest,
      res as unknown as IWorkLenzResponse
    );
    const list = (res.body as { body: { data: Array<{ id: string; phase_owners: IProjectPhaseOwner[] }> } }).body.data;
    const listed = list.find((project) => project.id === world.P);
    expect(listed?.phase_owners.map((owner) => owner.team_member_id)).toEqual([world.ben.teamMemberId, world.ana.teamMemberId]);

    // No owners are shown while phase assignees are off, and a project without owners gets [].
    await q("UPDATE projects SET phase_assignees_enabled = FALSE WHERE id = $1", [world.P]);
    try {
      const off = await one<{ phase_owners: IProjectPhaseOwner[] }>(
        `SELECT ${buildProjectPhaseOwnersSql("p.id", "p.phase_assignees_enabled")} AS phase_owners FROM projects p WHERE p.id = $1`,
        [world.P]
      );
      expect(off.phase_owners).toEqual([]);
    } finally {
      await q("UPDATE projects SET phase_assignees_enabled = TRUE WHERE id = $1", [world.P]);
    }
  });

  it("deadline reminders: the owner of the task's phase is a recipient (subtasks through their parent)", async () => {
    const candidate = (taskId: string) => ({ id: taskId, project_id: world.P, team_id: world.teamId }) as IDeadlineCandidate;

    const forTask = await getDeadlineRecipients(candidate(world.taskDesign));
    expect(forTask).toEqual([expect.objectContaining({ userId: world.ben.userId, role: DEADLINE_RECIPIENT_ROLES.PHASE_OWNER })]);

    const forSubtask = await getDeadlineRecipients(candidate(world.subtaskDesign));
    expect(forSubtask.map((r) => r.userId)).toEqual([world.ben.userId]);

    expect(await getDeadlineRecipients(candidate(world.taskNoPhase))).toEqual([]);

    await setOwner(world.design, null);
    expect(await getDeadlineRecipients(candidate(world.taskDesign))).toEqual([]);
    await setOwner(world.design, world.ben.teamMemberId);
  });

  it("Access Overview edit details mark the phases the person owns", async () => {
    const details = await getOverrideDetails(adminUser() as unknown as IPassportSession, world.ben.teamMemberId, world.P);
    const byName = Object.fromEntries(details.phases.map((phase) => [phase.name, phase]));
    expect(byName.Design).toMatchObject({ assigned: true, is_owner: true });
    expect(byName.Build).toMatchObject({ assigned: false, is_owner: false });
  });
});
