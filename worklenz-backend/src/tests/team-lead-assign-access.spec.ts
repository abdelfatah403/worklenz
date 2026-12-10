/**
 * Per-member exception flag team_members.can_assign_project_team_leads:
 * who may reach the Team Lead assignment routes, how the session carries the flag,
 * and that only Owner/Admin can grant it (audited).
 */

jest.unmock("../shared/project-access");
jest.unmock("../shared/team-permissions");

jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn(), pool: { connect: jest.fn() } },
}));

jest.mock("../services/token-service", () => ({ __esModule: true, default: {} }));

jest.mock("../services/audit-log.service", () => ({
  __esModule: true,
  actorFromSessionUser: jest.fn().mockReturnValue({}),
  logAuditEvent: jest.fn(),
  resolveOrganizationIdForUserId: jest.fn().mockResolvedValue("org-1"),
}));

jest.mock("../shared/paddle-utils", () => ({ __esModule: true, checkTeamSubscriptionStatus: jest.fn() }));
jest.mock("../shared/subscription-limits", () => ({ __esModule: true, getTeamMemberSeatLimit: jest.fn() }));
jest.mock("../shared/team-seat-lock", () => ({ __esModule: true, withTeamSeatLock: jest.fn() }));
jest.mock("../services/notifications/notifications.service", () => ({
  __esModule: true,
  NotificationsService: { sendTeamMembersInvitations: jest.fn() },
}));
jest.mock("../shared/pm-lifecycle", () => ({
  __esModule: true,
  clearPmAccessForTeamMember: jest.fn(),
  listPmProjectsForTeamMember: jest.fn(),
  notifyClearedPmRows: jest.fn(),
}));

import { RequestHandler } from "express";

import db from "../config/db";
import TeamMembersController from "../controllers/team-members-controller";
import { IPassportSession } from "../interfaces/passport-session";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import {
  requireProjectTeamLeadAssignAccess,
  requireTeamLeadAssignmentAdmin,
} from "../middlewares/validators/team-lead-assignment-access-validator";
import teamLeadAssignmentApiRouter from "../routes/apis/team-lead-assignment-api-router";
import { logAuditEvent } from "../services/audit-log.service";
import {
  enrichSessionWithTeamLeadAssignAccess,
  userCanAssignProjectTeamLeads,
} from "../shared/team-lead-assign-access";
import { createQueryResult } from "./utils/db-mock";
import { createMockRequest, createMockResponse } from "./utils/express-mock";

const mockedQuery = db.query as jest.Mock;
const mockedLogAuditEvent = logAuditEvent as jest.Mock;

const TEAM_ID = "00000000-0000-4000-8000-000000000010";
const PROJECT_ID = "00000000-0000-4000-8000-000000000020";
const MEMBER_ID = "00000000-0000-4000-8000-000000000030";

const session = (partial: Partial<IPassportSession>): IPassportSession => ({
  id: "00000000-0000-4000-8000-000000000001",
  team_id: TEAM_ID,
  organization_id: "org-1",
  role_name: "Member",
  ...partial,
});

interface MembershipOptions {
  isProjectMember: boolean;
  teamRole?: string;
  accessLevel?: string | null;
  isGuest?: boolean;
  active?: boolean;
  projectTeamId?: string;
  viewProject?: boolean;
}

/** Answers the two lookups of getProjectAccess: the membership row, then the permission scheme grants. */
const mockProjectAccess = (options: MembershipOptions) => {
  mockedQuery.mockImplementation(async (sql: string) => {
    if (/FROM projects p/.test(sql)) {
      return createQueryResult([
        {
          team_role: options.teamRole ?? "Member",
          is_guest: options.isGuest ?? false,
          active: options.active ?? true,
          access_level: options.isProjectMember ? options.accessLevel ?? "MEMBER" : null,
          finance_access: false,
          can_create_projects_from_templates: false,
          is_project_member: options.isProjectMember,
          project_team_id: options.projectTeamId ?? TEAM_ID,
        },
      ]);
    }
    if (options.viewProject === false) {
      return createQueryResult([{ permission: "View project", granted: false }]);
    }
    return createQueryResult([]);
  });
};

const runProjectGate = async (user: IPassportSession | undefined) => {
  const req = createMockRequest({ user, params: { id: PROJECT_ID } });
  const res = createMockResponse();
  const next = jest.fn();
  await requireProjectTeamLeadAssignAccess(req, res, next);
  return { res, next };
};

const runAdminGate = (user: IPassportSession | undefined) => {
  const req = createMockRequest({ user, params: { id: MEMBER_ID } });
  const res = createMockResponse();
  const next = jest.fn();
  requireTeamLeadAssignmentAdmin(req, res, next);
  return { res, next };
};

describe("can_assign_project_team_leads", () => {
  beforeEach(() => {
    mockedQuery.mockReset();
    mockedLogAuditEvent.mockReset();
  });

  describe("project routes gate (GET/PUT /team-lead-assignments/project/:id)", () => {
    it("rejects a non-admin without the flag with 403 and never looks at the project", async () => {
      const { res, next } = await runProjectGate(session({ can_assign_project_team_leads: false }));

      expect(res.statusCode).toBe(403);
      expect(next).not.toHaveBeenCalled();
      expect(mockedQuery).not.toHaveBeenCalled();
    });

    it("rejects a Team Lead without the flag with 403", async () => {
      const { res, next } = await runProjectGate(session({ role_name: "Team Lead" }));

      expect(res.statusCode).toBe(403);
      expect(next).not.toHaveBeenCalled();
    });

    it("allows a flagged member on a project they can access", async () => {
      mockProjectAccess({ isProjectMember: true });

      const { res, next } = await runProjectGate(session({ can_assign_project_team_leads: true }));

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith();
      expect(res.statusCode).toBe(200);
    });

    it("rejects a flagged member on a project they are not a member of with 403", async () => {
      mockProjectAccess({ isProjectMember: false });

      const { res, next } = await runProjectGate(session({ can_assign_project_team_leads: true }));

      expect(res.statusCode).toBe(403);
      expect(next).not.toHaveBeenCalled();
    });

    it("rejects a flagged member whose role lost the View project permission with 403", async () => {
      mockProjectAccess({ isProjectMember: true, viewProject: false });

      const { res, next } = await runProjectGate(session({ can_assign_project_team_leads: true }));

      expect(res.statusCode).toBe(403);
      expect(next).not.toHaveBeenCalled();
    });

    it("rejects a flagged member on a project of another team with 403", async () => {
      mockProjectAccess({ isProjectMember: true, projectTeamId: "00000000-0000-4000-8000-000000000099" });

      const { res, next } = await runProjectGate(session({ can_assign_project_team_leads: true }));

      expect(res.statusCode).toBe(403);
      expect(next).not.toHaveBeenCalled();
    });

    it("rejects a flagged guest with 403", async () => {
      mockProjectAccess({ isProjectMember: true, isGuest: true, accessLevel: "GUEST" });

      const { res, next } = await runProjectGate(session({ can_assign_project_team_leads: true }));

      expect(res.statusCode).toBe(403);
      expect(next).not.toHaveBeenCalled();
    });

    it("rejects a flagged but deactivated member with 403", async () => {
      mockProjectAccess({ isProjectMember: true, active: false });

      const { res, next } = await runProjectGate(session({ can_assign_project_team_leads: true }));

      expect(res.statusCode).toBe(403);
      expect(next).not.toHaveBeenCalled();
    });

    it.each([
      ["Admin", session({ role_name: "Admin", is_admin: true })],
      ["Owner", session({ role_name: "Owner", owner: true })],
    ])("lets an %s through without a project lookup", async (_label, user) => {
      const { res, next } = await runProjectGate(user);

      expect(next).toHaveBeenCalledTimes(1);
      expect(res.statusCode).toBe(200);
      expect(mockedQuery).not.toHaveBeenCalled();
    });

    it("answers 401 without a session", async () => {
      const { res, next } = await runProjectGate(undefined);

      expect(res.statusCode).toBe(401);
      expect(next).not.toHaveBeenCalled();
    });
  });

  describe("member routes gate (GET/PUT /team-lead-assignments/member/:id)", () => {
    it("rejects a flagged non-admin with 403", () => {
      const { res, next } = runAdminGate(session({ can_assign_project_team_leads: true }));

      expect(res.statusCode).toBe(403);
      expect(next).not.toHaveBeenCalled();
    });

    it("lets an Admin through", () => {
      const { next } = runAdminGate(session({ role_name: "Admin", is_admin: true }));

      expect(next).toHaveBeenCalledTimes(1);
    });
  });

  describe("router wiring", () => {
    interface RouteLayer {
      route?: { path: string; methods: Record<string, boolean>; stack: Array<{ handle: RequestHandler }> };
    }

    const handlersOf = (method: "get" | "put", path: string): RequestHandler[] => {
      const layers = (teamLeadAssignmentApiRouter as unknown as { stack: RouteLayer[] }).stack;
      const layer = layers.find(item => item.route?.path === path && item.route.methods[method]);
      return (layer?.route?.stack ?? []).map(item => item.handle);
    };

    it("applies no router-wide gate, so each route carries its own", () => {
      const layers = (teamLeadAssignmentApiRouter as unknown as { stack: RouteLayer[] }).stack;

      expect(layers.every(layer => Boolean(layer.route))).toBe(true);
      expect(layers).toHaveLength(4);
    });

    it.each(["get", "put"] as const)("%s /project/:id uses the flag-aware gate", method => {
      const handlers = handlersOf(method, "/project/:id");

      expect(handlers).toContain(requireProjectTeamLeadAssignAccess);
      expect(handlers).not.toContain(requireTeamLeadAssignmentAdmin);
    });

    it.each(["get", "put"] as const)("%s /member/:id stays owner/admin only", method => {
      const handlers = handlersOf(method, "/member/:id");

      expect(handlers[0]).toBe(requireTeamLeadAssignmentAdmin);
      expect(handlers).not.toContain(requireProjectTeamLeadAssignAccess);
    });
  });

  describe("session flag", () => {
    it("is true for Owner/Admin without a lookup", async () => {
      const user = session({ role_name: "Admin", is_admin: true });

      await enrichSessionWithTeamLeadAssignAccess(user);

      expect(user.can_assign_project_team_leads).toBe(true);
      expect(mockedQuery).not.toHaveBeenCalled();
    });

    it("is read from the member row of the current team", async () => {
      mockedQuery.mockResolvedValueOnce(createQueryResult([{ "?column?": 1 }]));
      const user = session({});

      await enrichSessionWithTeamLeadAssignAccess(user);

      expect(user.can_assign_project_team_leads).toBe(true);
      expect(mockedQuery.mock.calls[0][1]).toEqual([user.id, TEAM_ID]);
      expect(String(mockedQuery.mock.calls[0][0])).toMatch(/can_assign_project_team_leads = TRUE/);
    });

    it("is false when the member row does not hold it, replacing a stale true", async () => {
      mockedQuery.mockResolvedValueOnce(createQueryResult([]));
      const user = session({ can_assign_project_team_leads: true });

      await enrichSessionWithTeamLeadAssignAccess(user);

      expect(user.can_assign_project_team_leads).toBe(false);
    });

    it("stays false and does not throw when the lookup fails", async () => {
      mockedQuery.mockRejectedValueOnce(new Error("column does not exist"));
      const user = session({});

      await expect(enrichSessionWithTeamLeadAssignAccess(user)).resolves.toBeUndefined();
      expect(user.can_assign_project_team_leads).toBe(false);
    });

    it("userCanAssignProjectTeamLeads follows role and flag", () => {
      expect(userCanAssignProjectTeamLeads(session({ owner: true, role_name: "Owner" }))).toBe(true);
      expect(userCanAssignProjectTeamLeads(session({ can_assign_project_team_leads: true }))).toBe(true);
      expect(userCanAssignProjectTeamLeads(session({ role_name: "Team Lead" }))).toBe(false);
      expect(userCanAssignProjectTeamLeads(session({}))).toBe(false);
      expect(userCanAssignProjectTeamLeads(undefined)).toBe(false);
    });
  });

  describe("member update (PUT /team-members/:id)", () => {
    /** A small in-memory team_members row: the flag changes only through the UPDATE statement. */
    const mockMemberRow = (initialFlag: boolean) => {
      const state = { flag: initialFlag };
      mockedQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
        if (/SET can_assign_project_team_leads = \$1/.test(sql)) {
          state.flag = params[0] === true;
          return createQueryResult([], 1);
        }
        if (/AS can_assign_project_team_leads/.test(sql) && /team_member_info_view tmiv/.test(sql)) {
          return createQueryResult([
            {
              label: "Sample Member",
              name: "Sample Member",
              job_title: null,
              department: null,
              practice: null,
              can_create_projects_from_templates: false,
              can_assign_project_team_leads: state.flag,
            },
          ]);
        }
        if (/update_team_member/.test(sql)) return createQueryResult([{ team_member: MEMBER_ID }]);
        if (/is_self/.test(sql)) return createQueryResult([{ is_self: false }]);
        if (/roles/.test(sql)) return createQueryResult([{ name: "Member" }]);
        return createQueryResult([]);
      });
      return state;
    };

    const flagUpdates = () =>
      mockedQuery.mock.calls.filter(call => /SET can_assign_project_team_leads = \$1/.test(String(call[0])));

    const update = async (user: IPassportSession, body: Record<string, unknown>) => {
      const req = createMockRequest({ user, params: { id: MEMBER_ID }, body });
      const res = createMockResponse();
      await TeamMembersController.update(req as IWorkLenzRequest, res as IWorkLenzResponse);
      return res;
    };

    it("lets an Admin turn the flag on and writes a permission audit entry", async () => {
      const state = mockMemberRow(false);

      const res = await update(session({ role_name: "Admin", is_admin: true }), {
        role_name: "Member",
        is_admin: false,
        can_assign_project_team_leads: true,
      });

      expect(res.statusCode).toBe(200);
      expect(res.body.done).toBe(true);
      expect(state.flag).toBe(true);
      expect(flagUpdates()).toHaveLength(1);
      expect(flagUpdates()[0][1]).toEqual([true, MEMBER_ID, TEAM_ID]);
      expect(mockedLogAuditEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: "member_permission_changed",
          description: "Sample Member: Assign Team Leads to projects changed",
          oldValue: "false",
          newValue: "true",
        })
      );
    });

    it("lets an Admin turn the flag off again and audits it", async () => {
      const state = mockMemberRow(true);

      await update(session({ role_name: "Admin", is_admin: true }), {
        role_name: "Member",
        is_admin: false,
        can_assign_project_team_leads: false,
      });

      expect(state.flag).toBe(false);
      expect(mockedLogAuditEvent).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: "member_permission_changed", oldValue: "true", newValue: "false" })
      );
    });

    it("leaves the flag alone when the request does not send it", async () => {
      const state = mockMemberRow(true);

      await update(session({ role_name: "Admin", is_admin: true }), { role_name: "Member", is_admin: false });

      expect(state.flag).toBe(true);
      expect(flagUpdates()).toHaveLength(0);
      expect(mockedLogAuditEvent).not.toHaveBeenCalled();
    });

    it("ignores the flag when a non-admin sends it for their own record", async () => {
      const state = mockMemberRow(false);

      await update(session({ team_member_id: MEMBER_ID }), {
        role_name: "Member",
        is_admin: false,
        can_assign_project_team_leads: true,
      });

      expect(state.flag).toBe(false);
      expect(flagUpdates()).toHaveLength(0);
      expect(mockedLogAuditEvent).not.toHaveBeenCalled();
    });
  });
});
