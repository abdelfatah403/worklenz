import db from "../config/db";
import { IPassportSession } from "../interfaces/passport-session";
import { hasTeamAdminPrivileges } from "./team-permissions";
import { userCanCreateProjectsFromTemplates } from "./template-create-access";

/**
 * "View as" — an Owner/Admin browses Worklenz exactly as an active member of their team sees it,
 * read-only.
 *
 * - Started by POST /api/v1/admin-center/view-as/start, which stores `IViewAsSessionState` in the
 *   admin's server-side session (`req.session.viewAs`). The admin's own login (`passport.user`) is
 *   never changed.
 * - On every request, middlewares/view-as-middleware.ts re-checks that the real user is still an
 *   Owner/Admin of the same team and that the target is still an active member of it, then replaces
 *   `req.user` for that request only with the session built here for the target. Every access check
 *   and data query therefore runs as the target.
 * - Every write (POST/PUT/PATCH/DELETE) is rejected with 403, except the exit request, and the
 *   database runs READ ONLY for the request (shared/view-as-context.ts, config/db.ts), so nothing is
 *   written, logged or sent. Socket.IO events are rejected too (socket.io/view-as-guard.ts).
 * - The target's password, tokens and socket id are never put in the built session.
 */

export const VIEW_AS_START_PATH = "/api/v1/admin-center/view-as/start";
export const VIEW_AS_EXIT_PATH = "/api/v1/admin-center/view-as/stop";
export const VIEW_AS_READ_ONLY_MESSAGE = "Read-only while viewing as another user";
export const VIEW_AS_ENDED_MESSAGE = "View as has ended";

export const VIEW_AS_CODES = {
  READ_ONLY: "VIEW_AS_READ_ONLY",
  ENDED: "VIEW_AS_ENDED",
} as const;

export const VIEW_AS_WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Stored in the admin's server-side session while View as is on. */
export interface IViewAsSessionState {
  teamMemberId: string;
  teamId: string;
  actorUserId: string;
  startedAt: string;
}

/** Sent to the frontend in the target's session (`view_as`) so it can show the banner. */
export interface IViewAsSessionInfo {
  active: true;
  actor_user_id: string;
  actor_name: string | null;
  target_team_member_id: string;
  target_user_id: string;
  target_name: string | null;
  started_at: string;
}

/** A row of an active team member, enough to build their session in the team. */
export interface IMemberSessionRow {
  team_member_id: string;
  user_id: string;
  name: string | null;
  email: string | null;
  avatar_url: string | null;
  timezone: string | null;
  timezone_name: string | null;
  role_name: string | null;
  is_owner: boolean;
  is_admin: boolean;
  is_guest_flag: boolean;
  can_assign_project_team_leads: boolean;
  can_create_projects_from_templates: boolean;
  can_create_tasks?: boolean;
}

/**
 * Active, non-deleted members of the team who have a user account (pending invitations have no
 * user yet and deactivated members are `active = FALSE`). `$1` = team id; `extraCondition` may
 * narrow the rows with further placeholders.
 */
export const buildActiveMemberRowsSql = (extraCondition = ""): string => `
  SELECT tm.id AS team_member_id,
         u.id AS user_id,
         u.name,
         u.email,
         u.avatar_url,
         u.timezone_id AS timezone,
         tz.name AS timezone_name,
         r.name AS role_name,
         (t.user_id = u.id) AS is_owner,
         COALESCE(is_admin(u.id, tm.team_id), FALSE) AS is_admin,
         COALESCE(tm.is_guest, FALSE) AS is_guest_flag,
         COALESCE(tm.can_assign_project_team_leads, FALSE) AS can_assign_project_team_leads,
         COALESCE(tm.can_create_projects_from_templates, FALSE) AS can_create_projects_from_templates,
         COALESCE(tm.can_create_tasks, FALSE) AS can_create_tasks
  FROM team_members tm
         JOIN users u ON u.id = tm.user_id
         JOIN teams t ON t.id = tm.team_id
         LEFT JOIN roles r ON r.id = tm.role_id
         LEFT JOIN timezones tz ON tz.id = u.timezone_id
  WHERE tm.team_id = $1::UUID
    AND tm.active IS TRUE
    AND tm.user_id IS NOT NULL
    AND u.is_deleted IS NOT TRUE
    ${extraCondition}
`;

/**
 * Personal fields of the admin's own session (deserialize_user) that must never be carried into the
 * target's session. Identity fields are then set from the target's row.
 */
const STRIPPED_SESSION_FIELDS = [
  "socket_id",
  "is_google",
  "has_password",
  "mobile_app_banner_dismissed",
  "user_no",
  "joined_date",
  "last_updated",
  "my_setup_completed",
  "language",
  "email_notifications_enabled",
  "password",
] as const;

/**
 * The session `req.user` would hold if the member were signed in with this team active.
 * Team-level fields (team, organization, plan, entitlements) are the same for every member of the
 * team, so they are taken from the admin's own session; identity and membership fields come from
 * the member's row, with the same rules as deserialize_user() (owner, is_admin, is_guest) and the
 * session enrichers (template creation, Team Lead assignment flag).
 */
export const buildMemberSession = (
  actor: IPassportSession,
  row: IMemberSessionRow
): IPassportSession => {
  const base: Record<string, unknown> = { ...actor };
  for (const field of STRIPPED_SESSION_FIELDS) delete base[field];

  const isOwner = row.is_owner === true;
  const isAdmin = row.is_admin === true;
  const session = {
    ...(base as IPassportSession),
    id: row.user_id,
    email: row.email ?? undefined,
    name: row.name ?? undefined,
    avatar_url: row.avatar_url ?? undefined,
    timezone: row.timezone ?? undefined,
    timezone_name: row.timezone_name ?? undefined,
    team_member_id: row.team_member_id,
    role_name: row.role_name ?? undefined,
    owner: isOwner,
    is_admin: isAdmin,
    is_member: true,
    is_guest: row.is_guest_flag === true && !isOwner && !isAdmin,
    is_google: false,
    has_password: false,
    mobile_app_banner_dismissed: true,
  } as IPassportSession;
  // The person has completed setup in this team (they are an active member of it).
  Object.assign(session, { setup_completed: true, my_setup_completed: true });
  // Same rules as enrichSessionWithTemplateCreateAccess / enrichSessionWithTeamLeadAssignAccess.
  session.can_create_projects_from_templates = userCanCreateProjectsFromTemplates(session);
  session.can_assign_project_team_leads =
    hasTeamAdminPrivileges(session) || (row.can_assign_project_team_leads === true && !session.is_guest);
  // Same rule as enrichSessionWithTaskCreatorAccess.
  session.can_create_tasks = row.can_create_tasks === true && !session.is_guest;
  return session;
};

/** Owner/Admin of their current team: the only people who may use View as. */
export const canUseViewAs = (user: IPassportSession | undefined): user is IPassportSession =>
  !!user?.id && !!user.team_id && hasTeamAdminPrivileges(user);

/**
 * Builds the session of team member `teamMemberId` for the admin's current team, or null when
 * the admin may not view as them (not Owner/Admin, the member is not an active member of the same
 * team, or it is the admin themselves). Read from the database every time.
 */
export const loadViewAsTarget = async (
  actor: IPassportSession | undefined,
  teamMemberId: string | null | undefined
): Promise<IPassportSession | null> => {
  if (!canUseViewAs(actor) || !teamMemberId) return null;

  const result = await db.query(buildActiveMemberRowsSql("AND tm.id = $2::UUID LIMIT 1"), [
    actor.team_id,
    teamMemberId,
  ]);
  const row = result.rows[0] as IMemberSessionRow | undefined;
  if (!row || row.user_id === actor.id) return null;
  return buildMemberSession(actor, row);
};

export const toViewAsSessionInfo = (
  actor: IPassportSession,
  target: IPassportSession,
  state: IViewAsSessionState
): IViewAsSessionInfo => ({
  active: true,
  actor_user_id: actor.id as string,
  actor_name: actor.name ?? null,
  target_team_member_id: state.teamMemberId,
  target_user_id: target.id as string,
  target_name: target.name ?? null,
  started_at: state.startedAt,
});

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (value: unknown): value is string =>
  typeof value === "string" && UUID_PATTERN.test(value);

/** Server log line for the start and end of a View as session (who viewed whom, when). */
export const logViewAsEvent = (
  event: "start" | "end",
  details: {
    actorUserId?: string;
    actorName?: string | null;
    targetUserId?: string;
    targetTeamMemberId: string;
    teamId: string;
    startedAt?: string;
    reason?: string;
  }
): void => {
  // eslint-disable-next-line no-console
  console.info(
    `[VIEW_AS] ${event}`,
    JSON.stringify({ ...details, at: new Date().toISOString() })
  );
};

declare module "express-session" {
  interface SessionData {
    /** "View as" state (shared/view-as.ts). Absent when the admin browses as themselves. */
    viewAs?: IViewAsSessionState;
  }
}
