import db from "../config/db";
import { IPassportSession } from "../interfaces/passport-session";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { getProjectRolePermissions } from "./project-role-permissions";
import { PROJECT_ROLE_PERMISSIONS, ProjectRolePermission } from "./organization-permissions";
import { buildIsPhaseOnlyAssigneeSql } from "./phase-only-access";
import {
  ACCESS_OVERRIDE_LEVELS,
  buildEffectiveOverrideLevelSql,
  isScopedOverrideLevel,
  toAccessOverrideLevel,
} from "./project-access-overrides";
import {
  getEffectiveTeamRole,
  hasTeamAdminPrivileges,
  normalizeTeamRoleName,
  TEAM_ROLE_NAMES,
  TeamRoleName,
} from "./team-permissions";
import {
  IProjectAccess,
  IProjectMembershipContext,
  IProjectPermissions,
} from "./project-access.types";

export type {
  IProjectAccess,
  IProjectMembershipContext,
  IProjectPermissions,
} from "./project-access.types";

const DENIED_PERMISSIONS: IProjectPermissions = {
  settings: false,
  statuses: false,
  phases: false,
  customColumns: false,
  members: {
    add: false,
    removeMember: false,
    changeMemberRole: false,
  },
  tasks: false,
  saveAsTemplate: false,
  finance: false,
  financeView: false,
  archive: false,
  delete: false,
  move: false,
  assignPm: false,
  insights: false,
  files: false,
  updates: false,
  docs: false,
  roadmap: false,
  workload: false,
};

const orPermissions = (
  a: IProjectPermissions,
  b: IProjectPermissions
): IProjectPermissions => ({
  settings: a.settings || b.settings,
  statuses: a.statuses || b.statuses,
  phases: a.phases || b.phases,
  customColumns: a.customColumns || b.customColumns,
  members: {
    add: a.members.add || b.members.add,
    removeMember: a.members.removeMember || b.members.removeMember,
    changeMemberRole:
      a.members.changeMemberRole || b.members.changeMemberRole,
  },
  tasks: a.tasks || b.tasks,
  saveAsTemplate: a.saveAsTemplate || b.saveAsTemplate,
  finance: a.finance || b.finance,
  financeView: a.financeView || b.financeView,
  archive: a.archive || b.archive,
  delete: a.delete || b.delete,
  move: a.move || b.move,
  assignPm: a.assignPm || b.assignPm,
  insights: a.insights || b.insights,
  files: a.files || b.files,
  updates: a.updates || b.updates,
  docs: a.docs || b.docs,
  roadmap: a.roadmap || b.roadmap,
  workload: a.workload || b.workload,
});

/** Owner / Admin — full project + lifecycle + PM delegation. */
const adminPermissions = (): IProjectPermissions => ({
  settings: true,
  statuses: true,
  phases: true,
  customColumns: true,
  members: {
    add: true,
    removeMember: true,
    changeMemberRole: true,
  },
  tasks: true,
  saveAsTemplate: true,
  finance: true,
  financeView: true,
  archive: true,
  delete: true,
  move: true,
  assignPm: true,
  insights: true,
  files: true,
  updates: true,
  docs: true,
  roadmap: true,
  workload: true,
});

/**
 * Spec PM preset on this project only.
 * archive / delete / move / assignPm stay false (Phase 0).
 */
const projectManagerPermissions = (
  financeAccess: boolean
): IProjectPermissions => ({
  settings: true,
  statuses: true,
  phases: true,
  customColumns: true,
  members: {
    add: true,
    removeMember: true,
    changeMemberRole: true,
  },
  tasks: true,
  saveAsTemplate: true,
  finance: financeAccess,
  financeView: true,
  archive: false,
  delete: false,
  move: false,
  assignPm: false,
  insights: true,
  files: true,
  updates: true,
  docs: true,
  roadmap: true,
  workload: true,
});

/**
 * Team Lead baseline: project management including archiving, without finance,
 * save-as-template, delete/move, or PM delegation.
 */
const teamLeadPermissions = (): IProjectPermissions => ({
  settings: true,
  statuses: true,
  phases: true,
  customColumns: true,
  members: {
    add: true,
    removeMember: true,
    changeMemberRole: true,
  },
  tasks: true,
  saveAsTemplate: false,
  finance: false,
  financeView: true,
  archive: true,
  delete: false,
  move: false,
  assignPm: false,
  insights: true,
  files: true,
  updates: true,
  docs: true,
  roadmap: true,
  workload: true,
});

/**
 * Plain project Member (anyone added to the project, including by a task or phase assignment): no
 * settings elevation, but every project tab can be viewed, Insights and Finance (read-only) included.
 * Managing finance still needs the Project Manager preset (`finance`), not just `financeView`.
 */
const memberPermissions = (): IProjectPermissions => ({
  ...DENIED_PERMISSIONS,
  customColumns: true,
  tasks: true,
  financeView: true,
  insights: true,
  files: true,
  updates: true,
  docs: true,
  roadmap: true,
  workload: true,
});

/** Guest on project — view/work tasks; no management elevation and no Insights. */
const guestPermissions = (): IProjectPermissions => ({
  ...DENIED_PERMISSIONS,
  tasks: true,
  insights: false,
  files: true,
  updates: true,
  roadmap: true,
  workload: true,
});

/**
 * Phase-only assignee (not a project member, assigned to phases): reads and works on the tasks of
 * their phases (List, Board, Roadmap). No settings, statuses, phases, custom columns, members,
 * finance, Insights, files, updates, docs or workload, which all cover the whole project.
 */
const phaseOnlyPermissions = (): IProjectPermissions => ({
  ...DENIED_PERMISSIONS,
  tasks: true,
  roadmap: true,
});

const andPermissions = (
  a: IProjectPermissions,
  b: IProjectPermissions
): IProjectPermissions => ({
  settings: a.settings && b.settings,
  statuses: a.statuses && b.statuses,
  phases: a.phases && b.phases,
  customColumns: a.customColumns && b.customColumns,
  members: {
    add: a.members.add && b.members.add,
    removeMember: a.members.removeMember && b.members.removeMember,
    changeMemberRole: a.members.changeMemberRole && b.members.changeMemberRole,
  },
  tasks: a.tasks && b.tasks,
  saveAsTemplate: a.saveAsTemplate && b.saveAsTemplate,
  finance: a.finance && b.finance,
  financeView: a.financeView && b.financeView,
  archive: a.archive && b.archive,
  delete: a.delete && b.delete,
  move: a.move && b.move,
  assignPm: a.assignPm && b.assignPm,
  insights: a.insights && b.insights,
  files: a.files && b.files,
  updates: a.updates && b.updates,
  docs: a.docs && b.docs,
  roadmap: a.roadmap && b.roadmap,
  workload: a.workload && b.workload,
});

/**
 * A project member limited to some phases or tasks by an access override works on them like a plain
 * project Member (a guest keeps their guest limits): never more than they had, no project management,
 * Project Manager or finance elevation. Pure; a no-op without a 'phases'/'tasks' override.
 */
export const capProjectAccessForOverride = (access: IProjectAccess): IProjectAccess => {
  if (!isScopedOverrideLevel(access.overrideLevel) || !access.isProjectMember) return access;
  return {
    ...access,
    isProjectManager: false,
    financeAccess: false,
    permissions: andPermissions(access.permissions, access.isGuest ? guestPermissions() : memberPermissions()),
  };
};

const isProjectManagerAccessLevel = (accessLevel: string | null): boolean =>
  (accessLevel || "").toUpperCase() === "PROJECT_MANAGER";

/**
 * Pure builder — unit-tested. Does not hit the database.
 *
 * Rules (Phase 0):
 * - Owner/Admin → full admin permissions (PM flag ignored for elevation)
 * - Guest (team or project) never receives PM elevation even if access level is PM
 * - Member/Team Lead + PROJECT_MANAGER → union of role baseline + PM preset
 * - finance only when PM elevation applies and finance_access is true (Admins always)
 * - access overrides (project-access-overrides.ts; never for Owner/Admin): 'none' denies everything;
 *   'whole_project' gives a non-member the rights of a plain project Member; 'phases'/'tasks' give a
 *   non-member the phase-only rights and cap a member to plain Member rights
 *   (capProjectAccessForOverride)
 */
export const buildProjectAccess = (
  ctx: IProjectMembershipContext
): IProjectAccess => {
  const teamRole = ctx.teamRole;
  const isGuest = ctx.isGuest;
  const isProjectMember = ctx.isProjectMember && ctx.isActive;
  const rawIsPm = isProjectManagerAccessLevel(ctx.accessLevel);
  // Guests never elevate from a PROJECT_MANAGER row (Phase 0 / acceptance).
  const isProjectManager = rawIsPm && !isGuest && isProjectMember;
  const financeAccess =
    isProjectManager && ctx.financeAccess === true;

  const isAdmin = teamRole === TEAM_ROLE_NAMES.OWNER || teamRole === TEAM_ROLE_NAMES.ADMIN;
  // Owners/Admins are never limited by an access override.
  const overrideLevel = isAdmin ? null : ctx.overrideLevel ?? null;

  const base: IProjectAccess = {
    teamRole,
    isProjectManager,
    financeAccess: false,
    isGuest,
    isProjectMember,
    overrideLevel,
    canCreateProjectsFromTemplates:
      !isGuest && ctx.canCreateProjectsFromTemplates === true,
    permissions: { ...DENIED_PERMISSIONS },
  };

  if (!ctx.isActive) {
    return base;
  }

  // Access override 'none': no access to the project at all, member or not.
  if (overrideLevel === ACCESS_OVERRIDE_LEVELS.NONE) {
    return { ...base, isProjectMember: false, isProjectManager: false, canCreateProjectsFromTemplates: false };
  }

  if (!isProjectMember) {
    // Owner/Admin may still manage projects they are not listed on (team-wide).
    if (isAdmin) {
      return {
        ...base,
        isProjectMember: true,
        financeAccess: true,
        canCreateProjectsFromTemplates: true,
        permissions: adminPermissions(),
      };
    }

    // Access override 'whole_project' for a non-member: the rights of a plain project Member.
    if (overrideLevel === ACCESS_OVERRIDE_LEVELS.WHOLE_PROJECT && !isGuest) {
      return {
        ...base,
        isProjectMember: true,
        isProjectManager: false,
        canCreateProjectsFromTemplates: false,
        permissions: memberPermissions(),
      };
    }

    // Access override 'phases'/'tasks' for a non-member: phase-only rights on what they see.
    if (isScopedOverrideLevel(overrideLevel) && !isGuest) {
      return {
        ...base,
        isPhaseOnly: true,
        canCreateProjectsFromTemplates: false,
        permissions: phaseOnlyPermissions(),
      };
    }

    // Not a project member but assigned to phases of the project: phase-only access, whatever the
    // team role (a Team Lead included). Guests never get it.
    if (ctx.isPhaseOnly === true && !isGuest && !overrideLevel) {
      return {
        ...base,
        isPhaseOnly: true,
        canCreateProjectsFromTemplates: false,
        permissions: phaseOnlyPermissions(),
      };
    }

    // A Team Lead only reaches the projects they are assigned to (they are a project member
    // there). Without an assignment they get no access, same as a plain member.
    return base;
  }

  if (isAdmin) {
    return {
      ...base,
      financeAccess: true,
      canCreateProjectsFromTemplates: true,
      permissions: adminPermissions(),
    };
  }

  if (isGuest) {
    return capProjectAccessForOverride({
      ...base,
      isProjectManager: false,
      financeAccess: false,
      canCreateProjectsFromTemplates: false,
      permissions: guestPermissions(),
    });
  }

  let permissions =
    teamRole === TEAM_ROLE_NAMES.TEAM_LEAD
      ? teamLeadPermissions()
      : memberPermissions();

  if (isProjectManager) {
    permissions = orPermissions(
      permissions,
      projectManagerPermissions(financeAccess)
    );
  }

  return capProjectAccessForOverride({
    ...base,
    financeAccess,
    canCreateProjectsFromTemplates:
      base.canCreateProjectsFromTemplates || teamRole === TEAM_ROLE_NAMES.TEAM_LEAD,
    permissions,
  });
};

/** Membership columns read for one user on one project (see buildProjectMembershipColumnsSql). */
export interface IProjectMembershipRow {
  team_role: string | null;
  is_guest: boolean;
  active: boolean;
  access_level: string | null;
  finance_access: boolean;
  can_create_projects_from_templates: boolean;
  is_project_member: boolean;
  is_phase_only: boolean;
  project_team_id: string | null;
  /** Effective access override level (project-access-overrides.ts), null = automatic. */
  override_level?: string | null;
}

/**
 * The membership columns getProjectAccess reads. Expects the aliases `p` (projects), `tm` (the
 * user's team_members row in the project's team), `r` (its role), `pm` (their project_members row)
 * and `pal` (its access level). Shared with bulk readers (Access Overview).
 */
export const buildProjectMembershipColumnsSql = (): string => `
      r.name AS team_role,
      COALESCE(tm.is_guest, FALSE) AS is_guest,
      COALESCE(tm.active, FALSE) AS active,
      pal.key AS access_level,
      COALESCE(pm.finance_access, FALSE) AS finance_access,
      COALESCE(tm.can_create_projects_from_templates, FALSE)
        AS can_create_projects_from_templates,
      (pm.id IS NOT NULL) AS is_project_member,
      ${buildIsPhaseOnlyAssigneeSql("p.id", "tm", "r")} AS is_phase_only,
      ${buildEffectiveOverrideLevelSql("p.id", "tm", "r")} AS override_level,
      p.team_id AS project_team_id`;

export interface IMembershipAccess {
  access: IProjectAccess;
  /** True for an active non-admin: the permission scheme grants must still be applied. */
  needsRoleGrants: boolean;
}

/** Project-role (permission scheme) grants that refine a non-admin's project access. */
export const PROJECT_ROLE_CONTROLLED_PERMISSIONS: ProjectRolePermission[] = [
  PROJECT_ROLE_PERMISSIONS.VIEW_PROJECT,
  PROJECT_ROLE_PERMISSIONS.MANAGE_PROJECT_SETTINGS, PROJECT_ROLE_PERMISSIONS.MANAGE_STATUSES,
  PROJECT_ROLE_PERMISSIONS.MANAGE_PHASES, PROJECT_ROLE_PERMISSIONS.MANAGE_CUSTOM_COLUMNS,
  PROJECT_ROLE_PERMISSIONS.MANAGE_MEMBERS, PROJECT_ROLE_PERMISSIONS.SAVE_AS_TEMPLATE,
  PROJECT_ROLE_PERMISSIONS.VIEW_PROJECT_FINANCE, PROJECT_ROLE_PERMISSIONS.ARCHIVE_PROJECT,
  PROJECT_ROLE_PERMISSIONS.DELETE_PROJECT,
];

/** Hard deny — missing project, cross-team, or unauthenticated. */
const emptyAccessFor = (user: IPassportSession | undefined): IProjectAccess => ({
  teamRole: getEffectiveTeamRole(user),
  isProjectManager: false,
  financeAccess: false,
  isGuest: !!user?.is_guest,
  isProjectMember: false,
  canCreateProjectsFromTemplates: false,
  permissions: { ...DENIED_PERMISSIONS },
});

/**
 * Project access from the membership row (pure). Owner/Admin and inactive members are final; for
 * everyone else needsProjectRoleGrants is true and applyProjectRoleGrants must refine the result.
 */
export const accessFromMembershipRow = (
  user: IPassportSession | undefined,
  row: IProjectMembershipRow | undefined
): IMembershipAccess => {
  const denied = { access: emptyAccessFor(user), needsRoleGrants: false };
  if (!user?.id || !user.team_id) return denied;
  if (!row?.project_team_id) {
    return denied;
  }

  // Cross-team: no elevation from this session's team context.
  if (row.project_team_id !== user.team_id) {
    return denied;
  }

  if (!row.team_role && !hasTeamAdminPrivileges(user)) {
    return denied;
  }

  const teamRole: TeamRoleName = row.team_role
    ? normalizeTeamRoleName(row.team_role)
    : getEffectiveTeamRole(user);

  const access = buildProjectAccess({
    teamRole,
    isGuest: !!row.is_guest || !!user.is_guest || (teamRole === TEAM_ROLE_NAMES.MEMBER && row.access_level === "GUEST"),
    isActive: !!row.active,
    accessLevel: row.access_level,
    financeAccess: !!row.finance_access,
    canCreateProjectsFromTemplates: !!row.can_create_projects_from_templates,
    isProjectMember: !!row.is_project_member,
    isPhaseOnly: !!row.is_phase_only,
    overrideLevel: toAccessOverrideLevel(row.override_level),
  });
  return {
    access,
    needsRoleGrants: !!row.active && teamRole !== TEAM_ROLE_NAMES.OWNER && teamRole !== TEAM_ROLE_NAMES.ADMIN
      && access.overrideLevel !== ACCESS_OVERRIDE_LEVELS.NONE,
  };
};

/**
 * Refines a non-admin's access with the project-role grants (VIEW_PROJECT and the controlled
 * management permissions) the permission scheme gives them on the project (pure).
 */
export const applyProjectRoleGrants = (
  access: IProjectAccess,
  grantedPermissions: ProjectRolePermission[]
): IProjectAccess => {
  const granted = new Set(grantedPermissions);
  if (!granted.has(PROJECT_ROLE_PERMISSIONS.VIEW_PROJECT)) {
    return { ...access, isProjectMember: false, isProjectManager: false, isPhaseOnly: false,
      financeAccess: false, permissions: { ...DENIED_PERMISSIONS } };
  }
  if (access.isGuest || !access.isProjectMember) return access;
  const hasMembers = granted.has(PROJECT_ROLE_PERMISSIONS.MANAGE_MEMBERS);
  const hasFinance = granted.has(PROJECT_ROLE_PERMISSIONS.VIEW_PROJECT_FINANCE);
  return capProjectAccessForOverride({
    ...access,
    financeAccess: hasFinance,
    permissions: {
      ...access.permissions,
      settings: granted.has(PROJECT_ROLE_PERMISSIONS.MANAGE_PROJECT_SETTINGS),
      statuses: granted.has(PROJECT_ROLE_PERMISSIONS.MANAGE_STATUSES),
      phases: granted.has(PROJECT_ROLE_PERMISSIONS.MANAGE_PHASES),
      customColumns: granted.has(PROJECT_ROLE_PERMISSIONS.MANAGE_CUSTOM_COLUMNS),
      members: { add: hasMembers, removeMember: hasMembers, changeMemberRole: hasMembers },
      saveAsTemplate: granted.has(PROJECT_ROLE_PERMISSIONS.SAVE_AS_TEMPLATE),
      finance: hasFinance,
      archive: granted.has(PROJECT_ROLE_PERMISSIONS.ARCHIVE_PROJECT),
      delete: granted.has(PROJECT_ROLE_PERMISSIONS.DELETE_PROJECT),
    },
  });
};

/**
 * One project-membership lookup. Prefer getProjectAccessForRequest so the
 * result is cached for the rest of the HTTP/socket request.
 */
export const getProjectAccess = async (
  user: IPassportSession | undefined,
  projectId: string
): Promise<IProjectAccess> => {
  if (!user?.id || !user.team_id || !projectId) {
    return emptyAccessFor(user);
  }

  const q = `
    SELECT
      ${buildProjectMembershipColumnsSql()}
    FROM projects p
    LEFT JOIN team_members tm
      ON tm.user_id = $2::UUID
     AND tm.team_id = p.team_id
    LEFT JOIN roles r ON r.id = tm.role_id
    LEFT JOIN project_members pm
      ON pm.team_member_id = tm.id
     AND pm.project_id = p.id
    LEFT JOIN project_access_levels pal
      ON pal.id = pm.project_access_level_id
    WHERE p.id = $1::UUID
    LIMIT 1;
  `;

  const result = await db.query(q, [projectId, user.id]);
  const { access, needsRoleGrants } = accessFromMembershipRow(user, result.rows[0] as IProjectMembershipRow | undefined);
  if (!needsRoleGrants) return access;

  const granted = await getProjectRolePermissions(user.id, projectId, PROJECT_ROLE_CONTROLLED_PERMISSIONS);
  return applyProjectRoleGrants(access, granted);
};

/**
 * True when the user may edit a project member's profile via "Manage members"
 * on the given project (invite/remove/edit job title — not team-role elevation).
 * Target must belong to that project.
 */
export const canManageTeamMemberViaProjectPermission = async (
  user: IPassportSession | undefined,
  projectId: string | undefined,
  targetTeamMemberId: string | undefined
): Promise<boolean> => {
  if (!user?.id || !user.team_id || !projectId || !targetTeamMemberId) {
    return false;
  }

  const access = await getProjectAccess(user, projectId);
  if (!access.permissions.members.changeMemberRole) {
    return false;
  }

  const result = await db.query(
    `SELECT 1
     FROM project_members
     WHERE project_id = $1::UUID
       AND team_member_id = $2::UUID
     LIMIT 1`,
    [projectId, targetTeamMemberId]
  );

  return result.rows.length > 0;
};

/**
 * Cached per request + projectId (Phase 0 NFR: one membership lookup, cached).
 */
export const getProjectAccessForRequest = async (
  req: IWorkLenzRequest,
  projectId: string
): Promise<IProjectAccess> => {
  if (!req.projectAccessCache) {
    req.projectAccessCache = new Map();
  }

  const cached = req.projectAccessCache.get(projectId);
  if (cached) {
    return cached;
  }

  const access = await getProjectAccess(req.user, projectId);
  req.projectAccessCache.set(projectId, access);
  return access;
};
