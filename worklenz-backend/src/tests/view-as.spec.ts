/**
 * "View as" (read-only impersonation): only an Owner/Admin may start it, only for an active member
 * of their current team; every request re-verifies both; writes are rejected; reads run as the
 * target with a read-only database; sockets are read-only too.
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

jest.mock("../services/audit-log.service", () => ({
  logAuditEvent: jest.fn(),
  actorFromSessionUser: (user: { id?: string; name?: string }) => ({ userId: user.id ?? null, name: user.name || "x" }),
}));

import db from "../config/db";
import { IPassportSession } from "../interfaces/passport-session";
import AccessOverviewController, { accessOverviewAdminValidator } from "../controllers/access-overview-controller";
import viewAsMiddleware from "../middlewares/view-as-middleware";
import { logAuditEvent } from "../services/audit-log.service";
import { isReadOnlyDbContext } from "../shared/view-as-context";
import {
  buildMemberSession,
  IMemberSessionRow,
  IViewAsSessionState,
  VIEW_AS_CODES,
  VIEW_AS_EXIT_PATH,
} from "../shared/view-as";
import { isViewAsActiveOnSocket, registerViewAsSocketGuard } from "../socket.io/view-as-guard";
import { createMockRequest, createMockResponse } from "./utils/express-mock";
import { createQueryResult } from "./utils/db-mock";

const mockedQuery = db.query as jest.Mock;
const mockedAudit = logAuditEvent as jest.Mock;

const TEAM = "00000000-0000-4000-8000-000000000001";
const OTHER_TEAM = "00000000-0000-4000-8000-000000000002";
const ADMIN_ID = "10000000-0000-4000-8000-000000000001";
const TARGET_ID = "10000000-0000-4000-8000-000000000002";
const TARGET_TM = "20000000-0000-4000-8000-000000000002";

const admin = (overrides: Partial<IPassportSession> = {}): IPassportSession => ({
  id: ADMIN_ID,
  name: "Admin Ann",
  email: "ann@example.test",
  team_id: TEAM,
  team_member_id: "20000000-0000-4000-8000-000000000001",
  organization_id: "30000000-0000-4000-8000-000000000001",
  owner: false,
  is_admin: true,
  role_name: "Admin",
  has_password: true,
  socket_id: "admin-socket",
  ...overrides,
});

const targetRow = (overrides: Partial<IMemberSessionRow> = {}): IMemberSessionRow => ({
  team_member_id: TARGET_TM,
  user_id: TARGET_ID,
  name: "Member Max",
  email: "max@example.test",
  avatar_url: null,
  timezone: null,
  timezone_name: null,
  role_name: "Member",
  is_owner: false,
  is_admin: false,
  is_guest_flag: false,
  can_assign_project_team_leads: false,
  can_create_projects_from_templates: false,
  ...overrides,
});

const state = (overrides: Partial<IViewAsSessionState> = {}): IViewAsSessionState => ({
  teamMemberId: TARGET_TM,
  teamId: TEAM,
  actorUserId: ADMIN_ID,
  startedAt: "2026-12-12T10:00:00.000Z",
  ...overrides,
});

/** The active-member lookup answers with `rows` (empty = not an active member of that team). */
const memberLookupReturns = (rows: IMemberSessionRow[]) => {
  mockedQuery.mockImplementation(async (sql: string, params: unknown[]) => {
    if (sql.includes("AS is_guest_flag")) {
      return createQueryResult(params[0] === TEAM ? rows : []);
    }
    return createQueryResult([]);
  });
};

const runMiddleware = async (options: {
  user?: IPassportSession;
  viewAs?: IViewAsSessionState;
  method?: string;
  url?: string;
}) => {
  const req = createMockRequest({
    user: options.user,
    method: options.method ?? "GET",
    originalUrl: options.url ?? "/api/v1/projects",
  });
  req.session = options.viewAs ? { viewAs: options.viewAs } : {};
  const res = createMockResponse();
  let readOnlyInsideNext: boolean | null = null;
  const next = jest.fn(() => {
    readOnlyInsideNext = isReadOnlyDbContext();
  });
  await viewAsMiddleware(req, res, next);
  return { req, res, next, readOnlyInsideNext: () => readOnlyInsideNext };
};

describe("View as", () => {
  beforeEach(() => {
    memberLookupReturns([targetRow()]);
  });

  describe("starting", () => {
    it("is refused to a non-admin (403) by the route validator", () => {
      const req = createMockRequest({ user: { id: "u", team_id: TEAM, role_name: "Team Lead" } });
      const res = createMockResponse();
      const next = jest.fn();
      accessOverviewAdminValidator(req, res, next);
      expect(res.statusCode).toBe(403);
      expect(next).not.toHaveBeenCalled();
    });

    it("rejects a missing or malformed team member id with 400", async () => {
      const req = createMockRequest({ user: admin(), body: { team_member_id: "not-a-uuid" } });
      req.session = {};
      const res = createMockResponse();
      await AccessOverviewController.start(req, res);
      expect(res.statusCode).toBe(400);
      expect(req.session.viewAs).toBeUndefined();
    });

    it("rejects a member of another team (cross-team) with 403", async () => {
      memberLookupReturns([]);
      const req = createMockRequest({ user: admin(), body: { team_member_id: TARGET_TM } });
      req.session = {};
      const res = createMockResponse();
      await AccessOverviewController.start(req, res);
      expect(res.statusCode).toBe(403);
      expect(req.session.viewAs).toBeUndefined();
      const [, params] = mockedQuery.mock.calls.find(([sql]) => (sql as string).includes("AS is_guest_flag")) ?? [];
      expect(params).toEqual([TEAM, TARGET_TM]);
    });

    it("refuses to view as yourself", async () => {
      memberLookupReturns([targetRow({ user_id: ADMIN_ID })]);
      const req = createMockRequest({ user: admin(), body: { team_member_id: TARGET_TM } });
      req.session = {};
      const res = createMockResponse();
      await AccessOverviewController.start(req, res);
      expect(res.statusCode).toBe(403);
    });

    it("stores the state in the session, logs it and writes an audit row; passport identity is untouched", async () => {
      const info = jest.spyOn(console, "info").mockImplementation(() => undefined);
      const req = createMockRequest({ user: admin(), body: { team_member_id: TARGET_TM } });
      req.session = { passport: { user: { id: ADMIN_ID } } };
      const res = createMockResponse();
      await AccessOverviewController.start(req, res);
      expect(res.statusCode).toBe(200);
      expect(req.session.viewAs).toMatchObject({ teamMemberId: TARGET_TM, teamId: TEAM, actorUserId: ADMIN_ID });
      expect(req.session.passport.user.id).toBe(ADMIN_ID);
      expect(res.body.body).toMatchObject({ active: true, target_user_id: TARGET_ID, actor_user_id: ADMIN_ID });
      expect(info).toHaveBeenCalledWith("[VIEW_AS] start", expect.stringContaining(TARGET_TM));
      expect(mockedAudit).toHaveBeenCalledWith(expect.objectContaining({ eventType: "view_as_started" }));
    });
  });

  describe("every request", () => {
    it("does nothing without a View as state", async () => {
      const { req, next } = await runMiddleware({ user: admin() });
      expect(next).toHaveBeenCalled();
      expect(req.user.id).toBe(ADMIN_ID);
      expect(mockedQuery).not.toHaveBeenCalled();
    });

    it("runs reads as the target, with a read-only database, without the admin's secrets", async () => {
      const { req, next, readOnlyInsideNext } = await runMiddleware({ user: admin(), viewAs: state() });
      expect(next).toHaveBeenCalled();
      expect(req.user).toMatchObject({
        id: TARGET_ID,
        team_id: TEAM,
        team_member_id: TARGET_TM,
        role_name: "Member",
        owner: false,
        is_admin: false,
        has_password: false,
      });
      expect(req.user.socket_id).toBeUndefined();
      expect(req.user.view_as).toMatchObject({ active: true, actor_user_id: ADMIN_ID, target_team_member_id: TARGET_TM });
      expect(req.viewAsActor.id).toBe(ADMIN_ID);
      expect(readOnlyInsideNext()).toBe(true);
      expect(isReadOnlyDbContext()).toBe(false);
    });

    it.each(["POST", "PUT", "PATCH", "DELETE"])("rejects %s with 403 read-only", async (method) => {
      const { res, next } = await runMiddleware({ user: admin(), viewAs: state(), method, url: "/api/v1/tasks" });
      expect(next).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(403);
      expect(res.body.code).toBe(VIEW_AS_CODES.READ_ONLY);
      expect(res.body.message).toBe("Read-only while viewing as another user");
    });

    it("lets the exit request through as the admin", async () => {
      const { req, next } = await runMiddleware({ user: admin(), viewAs: state(), method: "POST", url: VIEW_AS_EXIT_PATH });
      expect(next).toHaveBeenCalled();
      expect(req.user.id).toBe(ADMIN_ID);
      expect(req.viewAsActor.id).toBe(ADMIN_ID);
    });

    it("does not treat a look-alike path with a query string as the exit request", async () => {
      const { res } = await runMiddleware({
        user: admin(),
        viewAs: state(),
        method: "POST",
        url: `/api/v1/tasks?next=${VIEW_AS_EXIT_PATH}`,
      });
      expect(res.statusCode).toBe(403);
    });

    it("ends View as when the real user is no longer Owner/Admin", async () => {
      const { req, res, next } = await runMiddleware({
        user: admin({ is_admin: false, role_name: "Member" }),
        viewAs: state(),
      });
      expect(next).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(403);
      expect(res.body.code).toBe(VIEW_AS_CODES.ENDED);
      expect(req.session.viewAs).toBeUndefined();
    });

    it("ends View as when the admin switched to another team (cross-team)", async () => {
      const { req, res } = await runMiddleware({ user: admin({ team_id: OTHER_TEAM }), viewAs: state() });
      expect(res.statusCode).toBe(403);
      expect(req.session.viewAs).toBeUndefined();
    });

    it("ends View as when the target was deactivated or removed", async () => {
      memberLookupReturns([]);
      const { req, res } = await runMiddleware({ user: admin(), viewAs: state() });
      expect(res.statusCode).toBe(403);
      expect(res.body.code).toBe(VIEW_AS_CODES.ENDED);
      expect(req.session.viewAs).toBeUndefined();
    });

    it("ends View as when another user's state is in the session", async () => {
      const { req, res } = await runMiddleware({ user: admin(), viewAs: state({ actorUserId: TARGET_ID }) });
      expect(res.statusCode).toBe(403);
      expect(req.session.viewAs).toBeUndefined();
    });

    it("falls back to the admin's own session on /secure/verify when View as has ended", async () => {
      memberLookupReturns([]);
      const { req, next } = await runMiddleware({ user: admin(), viewAs: state(), url: "/secure/verify" });
      expect(next).toHaveBeenCalled();
      expect(req.user.id).toBe(ADMIN_ID);
    });
  });

  describe("exiting", () => {
    it("clears the state, logs and audits the end", async () => {
      const info = jest.spyOn(console, "info").mockImplementation(() => undefined);
      const req = createMockRequest({ user: admin() });
      req.viewAsActor = admin();
      req.session = { viewAs: state() };
      const res = createMockResponse();
      await AccessOverviewController.stop(req, res);
      expect(res.statusCode).toBe(200);
      expect(req.session.viewAs).toBeUndefined();
      expect(info).toHaveBeenCalledWith("[VIEW_AS] end", expect.stringContaining("exited"));
      expect(mockedAudit).toHaveBeenCalledWith(expect.objectContaining({ eventType: "view_as_ended", newValue: "Member Max" }));
    });

    it("is idempotent when View as is not active", async () => {
      const req = createMockRequest({ user: admin() });
      req.session = {};
      const res = createMockResponse();
      await AccessOverviewController.stop(req, res);
      expect(res.statusCode).toBe(200);
      expect(mockedAudit).not.toHaveBeenCalled();
    });
  });

  describe("target session", () => {
    it("derives role flags from the target's row, not from the admin", () => {
      const session = buildMemberSession(admin(), targetRow({ role_name: "Team Lead", can_assign_project_team_leads: true }));
      expect(session).toMatchObject({ role_name: "Team Lead", is_admin: false, owner: false, can_assign_project_team_leads: true, can_create_projects_from_templates: true });
      const guest = buildMemberSession(admin(), targetRow({ is_guest_flag: true, can_assign_project_team_leads: true }));
      expect(guest).toMatchObject({ is_guest: true, can_assign_project_team_leads: false });
    });
  });

  describe("sockets", () => {
    const socketWith = (sessionData: Record<string, unknown>) => {
      const session = {
        ...sessionData,
        reload: jest.fn((callback: () => void) => callback()),
      };
      const middlewares: Array<(packet: unknown[], next: (error?: Error) => void) => void> = [];
      const socket = {
        request: { session },
        use: jest.fn((fn) => middlewares.push(fn)),
      };
      return { socket, session, middlewares };
    };

    it("re-reads the session on every event", async () => {
      const { socket, session } = socketWith({ viewAs: state() });
      expect(await isViewAsActiveOnSocket(socket as never)).toBe(true);
      expect(session.reload).toHaveBeenCalled();
    });

    it("drops every event while View as is on and acknowledges with the read-only error", async () => {
      const { socket, middlewares } = socketWith({ viewAs: state() });
      registerViewAsSocketGuard(socket as never);
      const next = jest.fn();
      const ack = jest.fn();
      middlewares[0](["TASK_NAME_CHANGE", { task_id: "t" }, ack], next);
      await new Promise((resolve) => setImmediate(resolve));
      expect(next).not.toHaveBeenCalled();
      expect(ack).toHaveBeenCalledWith(expect.objectContaining({ code: VIEW_AS_CODES.READ_ONLY }));
    });

    it("lets events through when View as is off", async () => {
      const { socket, middlewares } = socketWith({});
      registerViewAsSocketGuard(socket as never);
      const next = jest.fn();
      middlewares[0](["TASK_NAME_CHANGE", {}], next);
      await new Promise((resolve) => setImmediate(resolve));
      expect(next).toHaveBeenCalledWith();
    });
  });
});
