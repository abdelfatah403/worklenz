/**
 * Phase owners: any number of a phase's assignees are marked as its owners (a label); every owner is also a
 * member of the project.
 * These specs run without a database; phase-owner.integration.test.ts runs the same flows on PostgreSQL.
 */

jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
    connect: jest.fn(),
  },
}));

import db from "../config/db";
import TaskPhasesController from "../controllers/task-phases-controller";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import taskPhasesApiRouter from "../routes/apis/task-phases-api-router";
import {
  DEADLINE_RECIPIENT_ROLES,
  resolveDeadlineRecipients,
} from "../services/deadline-notifications/deadline-rules";
import {
  buildProjectPhaseOwnersSql,
  buildTaskPhaseIdsSql,
  buildPhaseOwnerIdsSql,
  getPhaseOwner,
  getPhaseOwners,
  PHASE_ASSIGNEES_ORDER_SQL,
} from "../shared/phase-owner";
import { createMockResponse } from "./utils/express-mock";
import { createQueryResult } from "./utils/db-mock";

const mockedQuery = db.query as jest.Mock;
const mockedConnect = db.connect as jest.Mock;

const PROJECT_ID = "22222222-2222-4222-8222-222222222222";
const OWNER_ID = "44444444-4444-4444-8444-444444444444";
const SECOND_OWNER_ID = "66666666-6666-4666-8666-666666666666";
const PHASE_ID = "55555555-5555-4555-8555-555555555555";
const TEAM_ID = "77777777-7777-4777-8777-777777777777";

interface IClientOptions {
  phaseFound?: boolean;
  /** How many of the requested people are active, non-guest members of the team (default: all). */
  eligibleCount?: number | null;
  /** team_members ids that already are project members. */
  existingMembers?: string[];
}

const mockClient = ({ phaseFound = true, eligibleCount = null, existingMembers = [] }: IClientOptions = {}) => {
  const client = {
    query: jest.fn((sql: string, params?: unknown[]) => {
      if (sql.includes("FOR UPDATE OF pp")) {
        return Promise.resolve(createQueryResult(phaseFound ? [{ id: PHASE_ID, default_assignee_id: null, team_id: TEAM_ID }] : []));
      }
      if (sql.includes("tm.id = ANY($1::UUID[])")) {
        const requested = (params?.[0] as string[]) ?? [];
        const count = eligibleCount ?? requested.length;
        return Promise.resolve(createQueryResult(requested.slice(0, count).map((id) => ({ id }))));
      }
      if (sql.includes("FROM project_members WHERE project_id")) {
        const isMember = existingMembers.includes(params?.[1] as string);
        return Promise.resolve(createQueryResult(isMember ? [{ "?column?": 1 }] : []));
      }
      if (sql.includes("create_project_member")) {
        return Promise.resolve(createQueryResult([{ res: { id: "pm-row-1" } }]));
      }
      if (sql.includes("UPDATE project_phases")) {
        return Promise.resolve(
          createQueryResult([{ id: PHASE_ID, color_code: "#fbc84c", owner_team_member_ids: [OWNER_ID], default_assignees: [] }])
        );
      }
      return Promise.resolve(createQueryResult([]));
    }),
    release: jest.fn(),
  };
  mockedConnect.mockResolvedValue(client);
  return client;
};

const statements = (client: { query: jest.Mock }): string[] => client.query.mock.calls.map(([sql]: [string]) => sql);
const paramsOf = (client: { query: jest.Mock }, fragment: string): unknown[] | undefined =>
  client.query.mock.calls.find(([sql]: [string]) => sql.includes(fragment))?.[1];

const updateOwner = async (body: Record<string, unknown>, phaseId = PHASE_ID) => {
  const res = createMockResponse();
  await TaskPhasesController.updateOwner(
    { params: { id: phaseId }, query: { id: PROJECT_ID }, body, user: { id: "actor-user", team_id: TEAM_ID } } as unknown as IWorkLenzRequest,
    res as unknown as IWorkLenzResponse
  );
  return res;
};

describe("TaskPhasesController.updateOwner", () => {
  beforeEach(() => jest.resetAllMocks());

  it("sets several owners inside one transaction and makes each of them an assignee", async () => {
    const client = mockClient({ existingMembers: [OWNER_ID, SECOND_OWNER_ID] });
    const res = await updateOwner({ owner_team_member_ids: [OWNER_ID, SECOND_OWNER_ID] });

    expect(res.statusCode).toBe(200);
    const sql = statements(client);
    expect(sql[0]).toBe("BEGIN");
    expect(sql[sql.length - 1]).toBe("COMMIT");
    // Whoever is not in the list loses the flag; the listed people get it (one upsert each).
    expect(paramsOf(client, "SET is_owner = FALSE")).toEqual([PHASE_ID, [OWNER_ID, SECOND_OWNER_ID]]);
    const upserts = client.query.mock.calls.filter(([s]: [string]) => s.includes("DO UPDATE SET is_owner = TRUE"));
    expect(upserts.map(([, params]: [string, unknown[]]) => params)).toEqual([
      [PHASE_ID, OWNER_ID],
      [PHASE_ID, SECOND_OWNER_ID],
    ]);
    expect(paramsOf(client, "FOR UPDATE OF pp")).toEqual([PHASE_ID, PROJECT_ID]);
    expect(sql.find((s) => s.includes("FOR UPDATE OF pp"))).toContain("p.phase_assignees_enabled IS TRUE");
    expect(client.release).toHaveBeenCalled();
  });

  it("makes an owner who is not a project member yet a member of the project", async () => {
    const client = mockClient({ existingMembers: [OWNER_ID] });
    const res = await updateOwner({ owner_team_member_ids: [OWNER_ID, SECOND_OWNER_ID] });

    expect(res.statusCode).toBe(200);
    const created = client.query.mock.calls.filter(([s]: [string]) => s.includes("create_project_member"));
    expect(created).toHaveLength(1);
    expect(JSON.parse(created[0][1][0])).toEqual({
      team_member_id: SECOND_OWNER_ID,
      team_id: TEAM_ID,
      project_id: PROJECT_ID,
      user_id: "actor-user",
      access_level: "MEMBER",
    });
    // Flagged like a person added through a task assignment (they only see what they are assigned to when
    // "Show only assigned tasks to members" is on).
    expect(paramsOf(client, "SET added_via_task_assignment = TRUE")).toEqual(["pm-row-1"]);
  });

  it("returns the phase payload with every owner and is_owner on every assignee", async () => {
    const client = mockClient();
    const res = await updateOwner({ owner_team_member_ids: [OWNER_ID] });

    const returning = statements(client).find((s) => s.includes("UPDATE project_phases")) as string;
    expect(returning).toContain("'is_owner', ppa.is_owner");
    expect(returning).toContain("AS owner_team_member_id,");
    expect(returning).toContain("AS owner_team_member_ids");
    expect(returning).toContain(`ORDER BY ${PHASE_ASSIGNEES_ORDER_SQL}`);
    // The legacy single assignee is only filled in when the phase has none.
    expect(returning).toContain("COALESCE(default_assignee_id, $3::UUID)");
    expect(paramsOf(client, "UPDATE project_phases")).toEqual([PHASE_ID, PROJECT_ID, OWNER_ID]);
    expect((res.body as { body: { color_code: string } }).body.color_code).toBe("#fbc84c69");
  });

  it("accepts the single owner_team_member_id of older clients", async () => {
    const client = mockClient();
    const res = await updateOwner({ owner_team_member_id: OWNER_ID });

    expect(res.statusCode).toBe(200);
    expect(paramsOf(client, "SET is_owner = FALSE")).toEqual([PHASE_ID, [OWNER_ID]]);
  });

  it.each([
    ["an empty list", { owner_team_member_ids: [] }],
    ["a null owner_team_member_id", { owner_team_member_id: null }],
  ])("clears every owner with %s without touching the assignees or the members", async (_label, body) => {
    const client = mockClient();
    const res = await updateOwner(body);

    expect(res.statusCode).toBe(200);
    const sql = statements(client);
    expect(paramsOf(client, "SET is_owner = FALSE")).toEqual([PHASE_ID, []]);
    expect(sql.some((s) => s.includes("INSERT INTO project_phase_assignees"))).toBe(false);
    expect(sql.some((s) => s.includes("DELETE"))).toBe(false);
    expect(sql.some((s) => s.includes("create_project_member"))).toBe(false);
    expect(sql.some((s) => s.includes("tm.id = ANY($1::UUID[])"))).toBe(false);
    expect(paramsOf(client, "UPDATE project_phases")).toEqual([PHASE_ID, PROJECT_ID, null]);
  });

  it("refuses an unknown, inactive, guest or other-team person", async () => {
    const client = mockClient({ eligibleCount: 1 });
    const res = await updateOwner({ owner_team_member_ids: [OWNER_ID, SECOND_OWNER_ID] });

    expect(res.statusCode).toBe(400);
    const candidateSql = statements(client).find((s) => s.includes("tm.id = ANY($1::UUID[])")) as string;
    expect(candidateSql).toContain("COALESCE(tm.active, FALSE) = TRUE");
    expect(candidateSql).toContain("COALESCE(tm.is_guest, FALSE) = FALSE");
    expect(paramsOf(client, "tm.id = ANY($1::UUID[])")).toEqual([[OWNER_ID, SECOND_OWNER_ID], TEAM_ID]);
    const sql = statements(client);
    expect(sql).toContain("ROLLBACK");
    expect(sql.some((s) => s.includes("is_owner = TRUE"))).toBe(false);
    expect(sql.some((s) => s.includes("create_project_member"))).toBe(false);
    expect(client.release).toHaveBeenCalled();
  });

  it("refuses a phase of another project or a project with phase assignees turned off", async () => {
    const client = mockClient({ phaseFound: false });
    const res = await updateOwner({ owner_team_member_ids: [OWNER_ID] });

    expect(res.statusCode).toBe(400);
    expect(statements(client)).toContain("ROLLBACK");
  });

  it.each([
    ["a missing owner list", {}],
    ["an id that is not a UUID", { owner_team_member_id: "not-a-uuid" }],
    ["a non-string id", { owner_team_member_id: 12 }],
    ["a list that is not an array", { owner_team_member_ids: OWNER_ID }],
    ["a list with an id that is not a UUID", { owner_team_member_ids: [OWNER_ID, "nope"] }],
    ["a list with a non-string id", { owner_team_member_ids: [12] }],
  ])("rejects %s before opening a transaction", async (_label, body) => {
    const res = await updateOwner(body);
    expect(res.statusCode).toBe(400);
    expect(mockedConnect).not.toHaveBeenCalled();
  });

  it("ignores a repeated id", async () => {
    const client = mockClient();
    const res = await updateOwner({ owner_team_member_ids: [OWNER_ID, OWNER_ID] });

    expect(res.statusCode).toBe(200);
    expect(paramsOf(client, "SET is_owner = FALSE")).toEqual([PHASE_ID, [OWNER_ID]]);
    expect(client.query.mock.calls.filter(([s]: [string]) => s.includes("DO UPDATE SET is_owner = TRUE"))).toHaveLength(1);
  });
});

describe("TaskPhasesController.updateDefaultAssignee and the owner", () => {
  beforeEach(() => jest.resetAllMocks());

  it("only deletes the people taken off the phase, so the owner flag of those who stay survives", async () => {
    mockedQuery
      .mockResolvedValueOnce(createQueryResult([{ id: PHASE_ID, team_id: TEAM_ID }]))
      .mockResolvedValueOnce(createQueryResult([{ team_member_id: OWNER_ID, is_eligible: true, is_current: true }]));
    const client = mockClient();
    const res = createMockResponse();

    await TaskPhasesController.updateDefaultAssignee(
      { params: { id: PHASE_ID }, query: { id: PROJECT_ID }, body: { default_assignee_ids: [OWNER_ID] } } as unknown as IWorkLenzRequest,
      res as unknown as IWorkLenzResponse
    );

    expect(res.statusCode).toBe(200);
    const deleteSql = statements(client).find((s) => s.includes("DELETE FROM project_phase_assignees")) as string;
    expect(deleteSql).toContain("NOT (team_member_id = ANY($2::UUID[]))");
    expect(paramsOf(client, "DELETE FROM project_phase_assignees")).toEqual([PHASE_ID, [OWNER_ID]]);
    // Nothing in the assignee update ever sets an owner: the first assignee is not promoted.
    expect(statements(client).some((s) => s.includes("is_owner = TRUE") || s.includes("VALUES ($1, $2, TRUE)"))).toBe(false);
  });
});

describe("phase payloads and routes", () => {
  beforeEach(() => jest.resetAllMocks());

  it("GET /task-phases returns is_owner per assignee, owner_team_member_id and owner_team_member_ids", async () => {
    mockedQuery
      .mockResolvedValueOnce(createQueryResult([{ role_name: "Owner", owner: true }]))
      .mockResolvedValue(createQueryResult([]));
    const res = createMockResponse();
    await TaskPhasesController.get(
      { params: {}, query: { id: PROJECT_ID }, body: {}, user: { id: "u", team_id: TEAM_ID, owner: true, is_admin: true } } as unknown as IWorkLenzRequest,
      res as unknown as IWorkLenzResponse
    );

    const listSql = mockedQuery.mock.calls.map(([sql]: [string]) => sql).find((sql) => sql.includes("FROM project_phases pp")) as string;
    expect(listSql).toContain("'is_owner', ppa.is_owner");
    expect(listSql).toContain("AS owner_team_member_id,");
    expect(listSql).toContain("AS owner_team_member_ids");
    // A phase with only the legacy single assignee lists them, never as an owner.
    expect(listSql).toContain("'is_owner', FALSE");
  });

  it("PATCH /:id/owner is guarded by the same phases permission as the phase assignees", () => {
    interface ILayer { route?: { path: string; methods: Record<string, boolean>; stack: Array<{ handle: unknown }> } }
    const stack = (taskPhasesApiRouter as unknown as { stack: ILayer[] }).stack;
    const ownerRoute = stack.find((layer) => layer.route?.path === "/:id/owner")?.route;
    const assigneeRoute = stack.find((layer) => layer.route?.path === "/:id/default-assignee")?.route;

    expect(ownerRoute?.methods.patch).toBe(true);
    expect(ownerRoute?.stack).toHaveLength(2);
    expect(ownerRoute?.stack[0].handle).toBe(assigneeRoute?.stack[0].handle);
  });
});

describe("getPhaseOwner and SQL fragments", () => {
  beforeEach(() => jest.resetAllMocks());

  it("returns every owner row, earliest added first, or an empty list when the phase has none", async () => {
    mockedQuery.mockResolvedValueOnce(
      createQueryResult([
        { phase_id: PHASE_ID, team_member_id: OWNER_ID, user_id: "u1", name: "Sara", avatar_url: null },
        { phase_id: PHASE_ID, team_member_id: SECOND_OWNER_ID, user_id: "u2", name: "Omar", avatar_url: null },
      ])
    );
    await expect(getPhaseOwners(PHASE_ID)).resolves.toHaveLength(2);
    expect(mockedQuery.mock.calls[0][0]).toContain("ppa.is_owner IS TRUE");
    expect(mockedQuery.mock.calls[0][0]).toContain("ORDER BY ppa.created_at ASC");

    mockedQuery.mockResolvedValueOnce(createQueryResult([]));
    await expect(getPhaseOwners(PHASE_ID)).resolves.toEqual([]);
    await expect(getPhaseOwners(undefined)).resolves.toEqual([]);
  });

  it("buildPhaseOwnerIdsSql aggregates every owner, earliest added first", () => {
    const sql = buildPhaseOwnerIdsSql("pp.id");
    expect(sql).toContain("ARRAY_AGG");
    expect(sql).toContain("ppa_ows.phase_id = pp.id");
    expect(sql).toContain("ppa_ows.is_owner IS TRUE");
    expect(sql).toContain("ARRAY[]::UUID[]");
  });

  it("returns the first owner row, or null when the phase has none", async () => {
    mockedQuery.mockResolvedValueOnce(
      createQueryResult([{ phase_id: PHASE_ID, team_member_id: OWNER_ID, user_id: "u1", name: "Sara", avatar_url: null }])
    );
    await expect(getPhaseOwner(PHASE_ID)).resolves.toMatchObject({ team_member_id: OWNER_ID, name: "Sara" });
    expect(mockedQuery.mock.calls[0][0]).toContain("ppa.is_owner IS TRUE");
    expect(mockedQuery.mock.calls[0][1]).toEqual([PHASE_ID]);

    mockedQuery.mockResolvedValueOnce(createQueryResult([]));
    await expect(getPhaseOwner(PHASE_ID)).resolves.toBeNull();

    mockedQuery.mockClear();
    await expect(getPhaseOwner(null)).resolves.toBeNull();
    expect(mockedQuery).not.toHaveBeenCalled();
  });

  it("projects list: one aggregated subquery per project, only owners, only with phase assignees on", () => {
    const sql = buildProjectPhaseOwnersSql("projects.id", "projects.phase_assignees_enabled");
    expect(sql).toContain("JSON_AGG");
    expect(sql).toContain("pp_po.project_id = projects.id");
    expect(sql).toContain("ppa_po.is_owner IS TRUE");
    expect(sql).toContain("projects.phase_assignees_enabled IS TRUE");
    expect(sql).toContain("GROUP BY ppa_po.team_member_id");
    expect(sql).toContain("'[]'::JSON");
  });

  it("a task's phase is its own or, for a subtask without one, the nearest phase above it", () => {
    const sql = buildTaskPhaseIdsSql("$1::UUID");
    expect(sql).toContain("tpl_t_ow.id = $1::UUID");
    expect(sql).toContain("tpl_p_ow.id = tpl_line_ow.parent_task_id");
    expect(sql).toContain("ORDER BY tpl_line_ow.depth");
  });
});

describe("deadline reminders", () => {
  it("notifies the phase owner once, under the role closest to the task", () => {
    const recipients = resolveDeadlineRecipients([
      { role: DEADLINE_RECIPIENT_ROLES.PROJECT_MANAGER, user_id: "pm-and-owner", team_member_id: "tm1" },
      { role: DEADLINE_RECIPIENT_ROLES.PHASE_OWNER, user_id: "pm-and-owner", team_member_id: "tm1" },
      { role: DEADLINE_RECIPIENT_ROLES.PHASE_OWNER, user_id: "assignee-and-owner", team_member_id: "tm2" },
      { role: DEADLINE_RECIPIENT_ROLES.ASSIGNEE, user_id: "assignee-and-owner", team_member_id: "tm2" },
      { role: DEADLINE_RECIPIENT_ROLES.PHASE_OWNER, user_id: null, team_member_id: "pending" },
    ]);

    expect(recipients.map((r) => [r.userId, r.role])).toEqual([
      ["assignee-and-owner", DEADLINE_RECIPIENT_ROLES.ASSIGNEE],
      ["pm-and-owner", DEADLINE_RECIPIENT_ROLES.PHASE_OWNER],
    ]);
  });
});
