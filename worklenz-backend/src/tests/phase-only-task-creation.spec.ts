/**
 * Task creation by phase-only assignees (only inside the phases they are assigned to) and the
 * per-member exception team_members.can_create_tasks ("Can create tasks and subtasks").
 */

jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
    connect: jest.fn(),
  },
}));

jest.mock("../shared/utils", () => ({
  log_error: jest.fn(),
}));

import fs from "fs";
import path from "path";

import db from "../config/db";
import { IPassportSession } from "../interfaces/passport-session";
import { guardPhaseOnlyDuplicate, verifyTaskCreationAccess } from "../middlewares/verify-task-creation-access";
import { resolvePhaseOnlyTaskCreation } from "../shared/phase-only-task-creation";
import { getProjectRolePermissionFlags } from "../shared/project-role-permissions";
import { enrichSessionWithTaskCreatorAccess } from "../shared/task-creator-access";
import { TASK_RESTRICTION_CODES } from "../shared/task-edit-restrictions";
import { createQueryResult } from "./utils/db-mock";
import { createMockRequest, createMockResponse } from "./utils/express-mock";

const mockedQuery = db.query as jest.Mock;

const USER_ID = "11111111-1111-4111-8111-111111111111";
const PROJECT_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_PROJECT_ID = "88888888-8888-4888-8888-888888888888";
const TEAM_ID = "77777777-7777-4777-8777-777777777777";
const OWN_PHASE = "55555555-5555-4555-8555-555555555555";
const SECOND_OWN_PHASE = "55555555-5555-4555-8555-555555555556";
const OTHER_PHASE = "99999999-9999-4999-8999-999999999999";
const OWN_PARENT = "33333333-3333-4333-8333-333333333331";
const OTHER_PARENT = "33333333-3333-4333-8333-333333333332";

type RoleRow = Record<string, unknown>;

const phaseOnlyRow = (overrides: RoleRow = {}): RoleRow => ({
  team_id: TEAM_ID,
  project_id: PROJECT_ID,
  role_name: "Member",
  owner: false,
  is_team_guest: false,
  is_project_member: false,
  is_project_guest: false,
  is_project_manager: false,
  is_phase_only: true,
  override_level: null,
  assigned_roles: [],
  assigned_scheme_id: null,
  can_create_tasks: false,
  ...overrides,
});

const memberRow = (overrides: RoleRow = {}): RoleRow =>
  phaseOnlyRow({ is_phase_only: false, is_project_member: true, ...overrides });

interface IDbState {
  roleRows: Record<string, RoleRow | null>;
  assignedPhases: string[];
  parentPhases: Record<string, string | null>;
}

/** Routes the mocked queries by their SQL (role context, scheme grants, phases, parent phase). */
const mockDb = (state: IDbState) => {
  mockedQuery.mockImplementation((sql: string, params: unknown[] = []) => {
    const text = String(sql);
    if (text.includes("AS is_phase_only")) {
      const row = state.roleRows[String(params[1])];
      return Promise.resolve(createQueryResult(row ? [row] : []));
    }
    if (text.includes("ORDER BY pp.sort_index")) {
      return Promise.resolve(createQueryResult(state.assignedPhases.map(id => ({ id }))));
    }
    if (text.includes("FROM tasks t") && text.includes("AS phase_id")) {
      const parentId = String(params[0]);
      return Promise.resolve(createQueryResult(
        parentId in state.parentPhases ? [{ phase_id: state.parentPhases[parentId] }] : []
      ));
    }
    return Promise.resolve(createQueryResult([]));
  });
};

const phaseOnlyState = (overrides: Partial<IDbState> = {}): IDbState => ({
  roleRows: { [PROJECT_ID]: phaseOnlyRow() },
  assignedPhases: [OWN_PHASE, SECOND_OWN_PHASE],
  parentPhases: { [OWN_PARENT]: OWN_PHASE, [OTHER_PARENT]: OTHER_PHASE },
  ...overrides,
});

beforeEach(() => {
  mockedQuery.mockReset();
});

describe("phase-only task creation", () => {
  it("allows a new task in one of their phases", async () => {
    mockDb(phaseOnlyState());
    await expect(resolvePhaseOnlyTaskCreation(USER_ID, PROJECT_ID, { phaseId: SECOND_OWN_PHASE }))
      .resolves.toEqual({ kind: "allowed", phaseId: SECOND_OWN_PHASE });
  });

  it("refuses a new task in a phase they are not assigned to", async () => {
    mockDb(phaseOnlyState());
    await expect(resolvePhaseOnlyTaskCreation(USER_ID, PROJECT_ID, { phaseId: OTHER_PHASE }))
      .resolves.toEqual({ kind: "denied" });
  });

  it("forces a task created without a phase into their first phase", async () => {
    mockDb(phaseOnlyState());
    await expect(resolvePhaseOnlyTaskCreation(USER_ID, PROJECT_ID, {}))
      .resolves.toEqual({ kind: "allowed", phaseId: OWN_PHASE });
  });

  it("allows a subtask under a task of their phase, which inherits the phase", async () => {
    mockDb(phaseOnlyState());
    await expect(resolvePhaseOnlyTaskCreation(USER_ID, PROJECT_ID, { parentTaskId: OWN_PARENT, phaseId: OTHER_PHASE }))
      .resolves.toEqual({ kind: "allowed", phaseId: OWN_PHASE });
  });

  it("refuses a subtask under a task of another phase, or of no phase", async () => {
    mockDb(phaseOnlyState({ parentPhases: { [OTHER_PARENT]: OTHER_PHASE, [OWN_PARENT]: null } }));
    await expect(resolvePhaseOnlyTaskCreation(USER_ID, PROJECT_ID, { parentTaskId: OTHER_PARENT }))
      .resolves.toEqual({ kind: "denied" });
    await expect(resolvePhaseOnlyTaskCreation(USER_ID, PROJECT_ID, { parentTaskId: OWN_PARENT }))
      .resolves.toEqual({ kind: "denied" });
  });

  it("leaves project members and non-members scoped by an access override to the usual checks", async () => {
    mockDb(phaseOnlyState({ roleRows: { [PROJECT_ID]: memberRow() } }));
    await expect(resolvePhaseOnlyTaskCreation(USER_ID, PROJECT_ID, { phaseId: OTHER_PHASE }))
      .resolves.toEqual({ kind: "not_phase_only" });
    mockDb(phaseOnlyState({ roleRows: { [PROJECT_ID]: phaseOnlyRow({ override_level: "phases" }) } }));
    await expect(resolvePhaseOnlyTaskCreation(USER_ID, PROJECT_ID, { phaseId: OWN_PHASE }))
      .resolves.toEqual({ kind: "not_phase_only" });
  });

  it("sends the phases they may create in with the project permission flags", async () => {
    mockDb(phaseOnlyState());
    await expect(getProjectRolePermissionFlags(USER_ID, PROJECT_ID)).resolves.toEqual(
      expect.objectContaining({ create_tasks: true, create_task_phase_ids: [OWN_PHASE, SECOND_OWN_PHASE] })
    );
    mockDb(phaseOnlyState({ assignedPhases: [] }));
    await expect(getProjectRolePermissionFlags(USER_ID, PROJECT_ID)).resolves.toEqual(
      expect.objectContaining({ create_tasks: false, create_task_phase_ids: [] })
    );
  });

  describe("verifyTaskCreationAccess (HTTP create, quick task, home task, roadmap)", () => {
    const run = async (body: Record<string, unknown>) => {
      const req = createMockRequest({ user: { id: USER_ID, team_id: TEAM_ID }, body });
      const res = createMockResponse();
      const next = jest.fn();
      await verifyTaskCreationAccess()(req, res, next);
      return { req, res, next };
    };

    it("forces the phase to theirs and lets the request through", async () => {
      mockDb(phaseOnlyState());
      const { req, next } = await run({ project_id: PROJECT_ID, name: "New", phase_id: "Unmapped" });
      expect(next).toHaveBeenCalled();
      expect(req.body.phase_id).toBe(OWN_PHASE);
    });

    it("refuses another phase with a translated message", async () => {
      mockDb(phaseOnlyState());
      const { res, next } = await run({ project_id: PROJECT_ID, name: "New", phase_id: OTHER_PHASE });
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(403);
      const payload = (res.send as jest.Mock).mock.calls[0][0];
      expect(payload.body).toEqual({ code: TASK_RESTRICTION_CODES.PHASE_CREATE_FORBIDDEN });
      expect(payload.message).toBe("You can only create tasks in the phases you are assigned to");
    });

    it("refuses a subtask under a parent of another phase", async () => {
      mockDb(phaseOnlyState());
      const { res, next } = await run({ project_id: PROJECT_ID, name: "Sub", parent_task_id: OTHER_PARENT });
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(403);
    });
  });

  describe("guardPhaseOnlyDuplicate", () => {
    const run = async (body: Record<string, unknown>) => {
      const req = createMockRequest({ user: { id: USER_ID, team_id: TEAM_ID }, body });
      const res = createMockResponse();
      const next = jest.fn();
      await guardPhaseOnlyDuplicate(req, res, next);
      return { res, next };
    };

    it("lets a phase-only assignee duplicate within the project (the copy keeps its phase)", async () => {
      mockDb(phaseOnlyState());
      const { next } = await run({ task_id: OWN_PARENT, project_id: PROJECT_ID });
      expect(next).toHaveBeenCalled();
    });

    it("refuses a copy to another project where they cannot create tasks", async () => {
      mockDb(phaseOnlyState({ roleRows: { [PROJECT_ID]: phaseOnlyRow(), [OTHER_PROJECT_ID]: null } }));
      const { res, next } = await run({ task_id: OWN_PARENT, project_id: PROJECT_ID, destination_project_id: OTHER_PROJECT_ID });
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(403);
    });
  });
});

describe("can_create_tasks (\"Can create tasks and subtasks\")", () => {
  it("lets a Member create tasks (and subtasks) in a project they are a member of", async () => {
    mockDb(phaseOnlyState({ roleRows: { [PROJECT_ID]: memberRow({ can_create_tasks: true }) } }));
    const flags = await getProjectRolePermissionFlags(USER_ID, PROJECT_ID);
    expect(flags.create_tasks).toBe(true);
    expect(flags.create_task_phase_ids).toBeUndefined();
  });

  it("leaves a Member without the flag unchanged (no task creation by default)", async () => {
    mockDb(phaseOnlyState({ roleRows: { [PROJECT_ID]: memberRow({ can_create_tasks: false }) } }));
    await expect(getProjectRolePermissionFlags(USER_ID, PROJECT_ID)).resolves.toEqual(
      expect.objectContaining({ create_tasks: false, edit_tasks: true })
    );
  });

  it("does nothing in a project they are not a member of", async () => {
    mockDb(phaseOnlyState({ roleRows: { [PROJECT_ID]: memberRow({ can_create_tasks: true, is_project_member: false }) } }));
    await expect(getProjectRolePermissionFlags(USER_ID, PROJECT_ID)).resolves.toEqual(
      expect.objectContaining({ create_tasks: false })
    );
  });

  it("never applies to guests (team guest or project guest)", async () => {
    mockDb(phaseOnlyState({ roleRows: { [PROJECT_ID]: memberRow({ can_create_tasks: true, is_team_guest: true }) } }));
    expect((await getProjectRolePermissionFlags(USER_ID, PROJECT_ID)).create_tasks).toBe(false);
    mockDb(phaseOnlyState({ roleRows: { [PROJECT_ID]: memberRow({ can_create_tasks: true, is_project_guest: true }) } }));
    expect((await getProjectRolePermissionFlags(USER_ID, PROJECT_ID)).create_tasks).toBe(false);
  });

  it("puts the flag on the session for non-guests only", async () => {
    mockedQuery.mockResolvedValueOnce(createQueryResult([{ "?column?": 1 }]));
    const user = { id: USER_ID, team_id: TEAM_ID } as IPassportSession;
    await enrichSessionWithTaskCreatorAccess(user);
    expect(user.can_create_tasks).toBe(true);
    expect(String(mockedQuery.mock.calls[0][0])).toMatch(/COALESCE\(is_guest, FALSE\) = FALSE/);
    expect(String(mockedQuery.mock.calls[0][0])).toMatch(/can_create_tasks = TRUE/);

    mockedQuery.mockResolvedValueOnce(createQueryResult([]));
    await enrichSessionWithTaskCreatorAccess(user);
    expect(user.can_create_tasks).toBe(false);
  });

  it("is exempt from restrict_task_creation in is_task_creation_restricted (guests excluded)", () => {
    const migration = fs.readFileSync(
      path.join(__dirname, "../../database/pg-migrations/1794260180000_add_team_member_can_create_tasks.js"),
      "utf8"
    );
    const up = migration.slice(migration.indexOf("exports.up"), migration.indexOf("exports.down"));
    expect(up).toMatch(/ADD COLUMN IF NOT EXISTS can_create_tasks BOOLEAN DEFAULT FALSE NOT NULL/);
    expect(up).toMatch(/CREATE OR REPLACE FUNCTION is_task_creation_restricted/);
    expect(up).toMatch(/tm\.can_create_tasks = TRUE[\s\S]*UPPER\(pal\.key\) = 'GUEST'[\s\S]*RETURN FALSE/);
    expect(up).toMatch(/COALESCE\(tm\.is_guest, FALSE\) = FALSE/);
  });
});
