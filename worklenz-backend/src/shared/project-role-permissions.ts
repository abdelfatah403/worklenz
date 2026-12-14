import db from "../config/db";
import { log_error } from "./utils";
import { normalizeTeamRoleName, TEAM_ROLE_NAMES } from "./team-permissions";
import { buildAssignedPhaseIdsSql, buildIsPhaseOnlyAssigneeSql, buildTaskInAssignedPhasesSql } from "./phase-only-access";
import {
  ACCESS_OVERRIDE_LEVELS,
  AccessOverrideLevel,
  buildEffectiveOverrideLevelSql,
  buildMemberVisibleTasksSql,
  isScopedOverrideLevel,
  toAccessOverrideLevel,
} from "./project-access-overrides";
import {
  DEFAULT_GRANTS,
  createTeamSchemeGrantsResolver,
  getProjectSchemeRoleGrants,
  GUEST_ROLE_NAME,
  ProjectSchemeRoleGrantsResolver,
  PROJECT_ROLE_PERMISSIONS,
  ProjectRolePermission,
} from "./organization-permissions";

/**
 * Project-level role permissions (Create/Edit/Delete tasks, Comment) come from
 * the project's assigned permission scheme, falling back to the default scheme:
 * - Owner / Admin always hold them.
 * - Members and Guests hold them on projects they are assigned to.
 * - Non-members do not receive these grants, including when they can open a
 *   project through "View all projects". Task changes require project membership.
 * - Project settings such as restrict_task_creation are enforced separately and
 *   take priority over these grants.
 * - Phase-only assignees (not project members, assigned to phases of the project; see
 *   phase-only-access.ts) are handled as a plain Member: they may view the project, and they hold
 *   the Member task grants only on the tasks of their phases (never project-wide). They also create
 *   tasks and subtasks, but only inside the phases they are an assignee of (phase-only-task-creation.ts).
 * - The per-member exception team_members.can_create_tasks (task-creator-access.ts) adds "Create
 *   tasks" on every project the member belongs to, whatever their role (never for guests).
 * - Access overrides (project-access-overrides.ts; never for Owner/Admin): 'none' holds no grant at
 *   all; 'whole_project' makes a non-member a plain project Member; 'phases'/'tasks' act as a plain
 *   Member (a Team Lead or Project Manager included) who holds the task grants only on the tasks they
 *   see (phase-only context for a non-member).
 */

export interface IProjectRoleContext {
  teamId: string;
  projectId: string;
  roleName: string;
  isProjectMember: boolean;
  /** Holds the PROJECT_MANAGER access level on this project (never true for guests). */
  isProjectManager?: boolean;
  /** Not a project member, but assigned to phases of the project (phase-only access). */
  isPhaseOnly?: boolean;
  /** Effective access override level on this project (project-access-overrides.ts). */
  overrideLevel?: AccessOverrideLevel | null;
  /** Access override 'none': no grant at all on this project. */
  isDenied?: boolean;
  /** Per-member exception team_members.can_create_tasks (never true for guests). */
  canCreateTasks?: boolean;
  assignedRoles: string[];
}

export interface IProjectRolePermissionResult {
  allowed: boolean;
  roleName: string | null;
}

export type IProjectRolePermissionFlags = Record<
  "create_tasks" | "edit_tasks" | "delete_tasks" | "comment",
  boolean
> & {
  /**
   * Phase-only access: the only phases new tasks may be created in (the phases the user is an
   * assignee of, in phase order). Absent when task creation is not limited to some phases.
   */
  create_task_phase_ids?: string[];
};

/**
 * Role-context query. `userIdExpression` is the user (default `$1`); `fromClause` may put a source of
 * (user, project) pairs before `projects p` for bulk reads (it must end with a join onto `projects p`);
 * `extraColumns` (ending with a comma) are selected first.
 */
const buildRoleContextSelect = (
  userIdExpression = "$1",
  fromClause = "projects p",
  extraColumns = ""
): string => `
  SELECT ${extraColumns} p.team_id,
         p.id AS project_id,
         r.name AS role_name,
         r.owner,
         COALESCE(tm.is_guest, FALSE) AS is_team_guest,
         (pm.id IS NOT NULL) AS is_project_member,
         COALESCE(pal.key = 'GUEST', FALSE) AS is_project_guest,
         COALESCE(pal.key = 'PROJECT_MANAGER', FALSE) AS is_project_manager,
         psa.scheme_id AS assigned_scheme_id,
         COALESCE(tm.can_create_tasks, FALSE) AS can_create_tasks,
         ${buildIsPhaseOnlyAssigneeSql("p.id", "tm", "r")} AS is_phase_only,
         ${buildEffectiveOverrideLevelSql("p.id", "tm", "r")} AS override_level,
         ARRAY(
           SELECT DISTINCT srm.role_name
           FROM project_scheme_assignments psa
           JOIN scheme_role_members srm ON srm.project_id = psa.project_id AND srm.scheme_id = psa.scheme_id
           WHERE psa.project_id = p.id
             AND (srm.team_member_id = tm.id OR EXISTS (
               SELECT 1 FROM permission_group_members pgm
               JOIN permission_groups pg ON pg.id = pgm.group_id AND pg.team_id = p.team_id
               WHERE pgm.group_id = srm.group_id AND pgm.team_member_id = tm.id
             ))
         ) AS assigned_roles
  FROM ${fromClause}
  INNER JOIN team_members tm ON tm.team_id = p.team_id AND tm.user_id = ${userIdExpression} AND tm.active = TRUE
  INNER JOIN roles r ON r.id = tm.role_id
  LEFT JOIN project_members pm ON pm.project_id = p.id AND pm.team_member_id = tm.id
  LEFT JOIN project_access_levels pal ON pal.id = pm.project_access_level_id
  LEFT JOIN project_scheme_assignments psa ON psa.project_id = p.id
`;

const ROLE_CONTEXT_SELECT = buildRoleContextSelect();

interface IRoleContextRow {
  team_id: string;
  project_id: string;
  role_name: string | null;
  owner: boolean;
  is_team_guest: boolean;
  is_project_member: boolean;
  is_project_guest: boolean;
  is_project_manager?: boolean;
  is_phase_only?: boolean;
  override_level?: string | null;
  assigned_roles: string[] | null;
  assigned_scheme_id: string | null;
  can_create_tasks?: boolean;
}

/** Maps a role-context query row to the permission check context. */
const toRoleContext = (row: IRoleContextRow): IProjectRoleContext => {
  const overrideLevel = toAccessOverrideLevel(row.override_level);
  if (overrideLevel) return toOverrideRoleContext(row, overrideLevel);
  // Phase-only assignees act as a plain Member who is not (yet) a project member; the task-level
  // context lifts that for the tasks of their phases (getProjectRoleContextForTask).
  if (row.is_phase_only === true && !row.is_project_member) {
    return {
      teamId: row.team_id,
      projectId: row.project_id,
      roleName: TEAM_ROLE_NAMES.MEMBER,
      isProjectMember: false,
      isProjectManager: false,
      isPhaseOnly: true,
      canCreateTasks: row.can_create_tasks === true && !row.is_team_guest,
      assignedRoles: [],
    };
  }
  const teamRole = row.owner ? TEAM_ROLE_NAMES.OWNER : normalizeTeamRoleName(row.role_name);
  const isGuest = (teamRole as string) === GUEST_ROLE_NAME || (teamRole === TEAM_ROLE_NAMES.MEMBER && (row.is_team_guest || row.is_project_guest));
  return {
    teamId: row.team_id,
    projectId: row.project_id,
    roleName: isGuest ? GUEST_ROLE_NAME : teamRole,
    isProjectMember: row.is_project_member,
    isProjectManager: !isGuest && row.is_project_manager === true,
    canCreateTasks: !isGuest && row.can_create_tasks === true,
    assignedRoles: row.assigned_roles || [],
  };
};

/** Role context under an access override (set by an Owner/Admin; never on Owners/Admins). */
const toOverrideRoleContext = (row: IRoleContextRow, overrideLevel: AccessOverrideLevel): IProjectRoleContext => {
  const teamRole = row.owner ? TEAM_ROLE_NAMES.OWNER : normalizeTeamRoleName(row.role_name);
  const isGuest = (teamRole as string) === GUEST_ROLE_NAME || (teamRole === TEAM_ROLE_NAMES.MEMBER && (row.is_team_guest || row.is_project_guest));
  const common = { teamId: row.team_id, projectId: row.project_id, overrideLevel };
  if (overrideLevel === ACCESS_OVERRIDE_LEVELS.NONE) {
    return { ...common, roleName: isGuest ? GUEST_ROLE_NAME : teamRole, isProjectMember: false, isProjectManager: false, isDenied: true, assignedRoles: [] };
  }
  if (overrideLevel === ACCESS_OVERRIDE_LEVELS.WHOLE_PROJECT) {
    if (row.is_project_member) return { ...toRoleContext({ ...row, override_level: null }), overrideLevel };
    // Not a project member: a plain project Member there.
    return { ...common, roleName: isGuest ? GUEST_ROLE_NAME : TEAM_ROLE_NAMES.MEMBER, isProjectMember: true, isProjectManager: false, canCreateTasks: !isGuest && row.can_create_tasks === true, assignedRoles: [] };
  }
  // 'phases' / 'tasks': a plain Member on the tasks they see (getProjectRoleContextForTask).
  if (!row.is_project_member) {
    return { ...common, roleName: TEAM_ROLE_NAMES.MEMBER, isProjectMember: false, isProjectManager: false, isPhaseOnly: true, assignedRoles: [] };
  }
  return {
    ...common,
    roleName: isGuest ? GUEST_ROLE_NAME : TEAM_ROLE_NAMES.MEMBER,
    isProjectMember: true,
    isProjectManager: false,
    canCreateTasks: !isGuest && row.can_create_tasks === true,
    assignedRoles: row.assigned_roles || [],
  };
};

export interface IVisibleProjectIdsOptions {
  /**
   * Include projects the user only reaches through phase-only access (project lists). Off by default
   * so aggregate/report endpoints keep their member-based scope.
   */
  includePhaseOnly?: boolean;
}

/** Resolve visible project IDs in two queries for aggregate endpoints. */
export async function getVisibleProjectIds(
  userId: string | undefined,
  teamId: string | undefined,
  options: IVisibleProjectIdsOptions = {}
): Promise<string[]> {
  if (!userId || !teamId) return [];

  const contexts = await db.query(`${ROLE_CONTEXT_SELECT} WHERE p.team_id = $2`, [userId, teamId]);
  // Without includePhaseOnly, phase-scoped access of a non-member (phase-only, or a 'phases'/'tasks'
  // access override) does not count, so aggregate/report endpoints keep their member-based scope.
  const rows = (contexts.rows as IRoleContextRow[]).map(row =>
    options.includePhaseOnly
      ? row
      : {
        ...row,
        is_phase_only: false,
        override_level: !row.is_project_member && isScopedOverrideLevel(toAccessOverrideLevel(row.override_level))
          ? null
          : row.override_level,
      }
  );
  if (!rows.length) return [];

  const schemeIds = [...new Set(rows.map(row => row.assigned_scheme_id).filter((id): id is string => !!id))];
  const result = await db.query(
    `SELECT psg.scheme_id, ps.is_default, psg.role_name, psg.granted
     FROM permission_scheme_grants psg
     JOIN permission_schemes ps ON ps.id = psg.scheme_id
     WHERE ps.team_id = $1 AND psg.permission = $2
       AND (ps.is_default = TRUE OR ps.id = ANY($3::UUID[]))`,
    [teamId, PROJECT_ROLE_PERMISSIONS.VIEW_PROJECT, schemeIds]
  );
  const defaultGrants = new Map<string, boolean>();
  const projectGrants = new Map<string, boolean>();
  for (const grant of result.rows as Array<{ scheme_id: string; is_default: boolean; role_name: string; granted: boolean }>) {
    (grant.is_default ? defaultGrants : projectGrants).set(
      grant.is_default ? grant.role_name : `${grant.scheme_id}:${grant.role_name}`,
      grant.granted
    );
  }

  return rows.filter(row => {
    const context = toRoleContext(row);
    if (context.isDenied) return false;
    if (context.roleName === TEAM_ROLE_NAMES.OWNER || context.roleName === TEAM_ROLE_NAMES.ADMIN) return true;
    if (context.roleName === TEAM_ROLE_NAMES.TEAM_LEAD && !context.isProjectMember) return false;
    const roles = context.assignedRoles.length ? context.assignedRoles : [context.roleName];
    return roles.some(role =>
      (row.assigned_scheme_id ? projectGrants.get(`${row.assigned_scheme_id}:${role}`) : undefined)
        ?? defaultGrants.get(role)
        ?? DEFAULT_GRANTS[PROJECT_ROLE_PERMISSIONS.VIEW_PROJECT]?.[role]
        ?? false
    );
  }).map(row => row.project_id);
}

/** Role and membership for a user on one project. */
export async function getProjectRoleContext(
  userId: string,
  projectId: string
): Promise<IProjectRoleContext | null> {
  const result = await db.query(`${ROLE_CONTEXT_SELECT} WHERE p.id = $2 LIMIT 1`, [userId, projectId]);
  return result.rows[0] ? toRoleContext(result.rows[0]) : null;
}

/** Whether the task is assigned to a member the user manages as a Team Lead (team_lead_managed_members). */
const isTaskOfManagedMember = async (userId: string, taskId: string): Promise<boolean> => {
  const result = await db.query(
    `SELECT EXISTS(
       SELECT 1
       FROM tasks_assignees ta
       INNER JOIN team_lead_managed_members tlmm ON tlmm.managed_member_id = ta.team_member_id
       WHERE ta.task_id = $2
         AND tlmm.manager_id IN (SELECT id FROM team_members WHERE user_id = $1 AND active = TRUE)
     ) AS managed`,
    [userId, taskId]
  );
  return result.rows[0]?.managed === true;
};

/**
 * Role and membership for the project that owns a task.
 * A Team Lead only reaches the projects they are assigned to, but they keep access to the tasks
 * of the members they manage, wherever those tasks live.
 * A phase-only assignee is a project Member on the tasks of their phases and has no context
 * (no grant at all) on the other tasks of the project.
 */
export async function getProjectRoleContextForTask(
  userId: string,
  taskId: string
): Promise<IProjectRoleContext | null> {
  const result = await db.query(
    `${ROLE_CONTEXT_SELECT} WHERE p.id = (SELECT project_id FROM tasks WHERE id = $2) LIMIT 1`,
    [userId, taskId]
  );
  const row = result.rows[0] as IRoleContextRow | undefined;
  if (!row) return null;

  const context = toRoleContext(row);
  if (context.isDenied) return context;
  // A 'phases'/'tasks' access override: a project Member on the tasks they see, nothing on the others.
  if (isScopedOverrideLevel(context.overrideLevel)) {
    return (await isTaskInOverrideScope(userId, taskId, context.overrideLevel))
      ? { ...context, isProjectMember: true }
      : null;
  }
  if (context.overrideLevel === ACCESS_OVERRIDE_LEVELS.WHOLE_PROJECT) return context;
  // Phase-only assignees work on the tasks of their phases like a project Member.
  if (context.isPhaseOnly && (await isTaskInAssignedPhases(userId, taskId))) {
    return { ...context, isProjectMember: true };
  }

  const baseContext = context.isPhaseOnly ? toRoleContext({ ...row, is_phase_only: false }) : context;
  if (
    baseContext.roleName === TEAM_ROLE_NAMES.TEAM_LEAD &&
    !baseContext.isProjectMember &&
    (await isTaskOfManagedMember(userId, taskId))
  ) {
    return { ...baseContext, isProjectMember: true };
  }
  // A task outside their phases is not theirs to see at all.
  if (context.isPhaseOnly) return null;
  return context;
}

/** Whether the task (or its parent) is in a phase the user is assigned to in the task's project. */
const isTaskInAssignedPhases = async (userId: string, taskId: string): Promise<boolean> => {
  const result = await db.query(
    `SELECT EXISTS(
       SELECT 1
       FROM tasks t
       JOIN projects p ON p.id = t.project_id
       JOIN team_members tm ON tm.team_id = p.team_id AND tm.user_id = $1 AND tm.active = TRUE
       WHERE t.id = $2
         AND ${buildTaskInAssignedPhasesSql("t.id", "p.id", "tm.id")}
     ) AS in_phase`,
    [userId, taskId]
  );
  return result.rows[0]?.in_phase === true;
};

/** Whether the task is one the user sees under their 'phases' / 'tasks' access override. */
const isTaskInOverrideScope = async (
  userId: string,
  taskId: string,
  level: typeof ACCESS_OVERRIDE_LEVELS.PHASES | typeof ACCESS_OVERRIDE_LEVELS.TASKS
): Promise<boolean> => {
  if (level === ACCESS_OVERRIDE_LEVELS.PHASES) return isTaskInAssignedPhases(userId, taskId);
  const result = await db.query(
    `SELECT EXISTS(
       SELECT 1
       FROM tasks t
       JOIN projects p ON p.id = t.project_id
       JOIN team_members tm ON tm.team_id = p.team_id AND tm.user_id = $1 AND tm.active = TRUE
       WHERE t.id = $2
         AND ${buildMemberVisibleTasksSql("t.id", "tm.id")}
     ) AS in_scope`,
    [userId, taskId]
  );
  return result.rows[0]?.in_scope === true;
};

/** Permissions from the list that the role actually holds on this project. */
const getGrantedPermissions = async (
  context: IProjectRoleContext,
  permissions: ProjectRolePermission[],
  resolveGrants: ProjectSchemeRoleGrantsResolver = getProjectSchemeRoleGrants
): Promise<ProjectRolePermission[]> => {
  if (context.isDenied) return [];
  if (context.roleName === TEAM_ROLE_NAMES.OWNER || context.roleName === TEAM_ROLE_NAMES.ADMIN) {
    return permissions;
  }

  // Team Leads only reach the projects they are assigned to (they are project members there).
  if (context.roleName === TEAM_ROLE_NAMES.TEAM_LEAD && !context.isProjectMember) return [];

  const isMemberOrGuest =
    context.roleName === TEAM_ROLE_NAMES.MEMBER || context.roleName === GUEST_ROLE_NAME;
  // Non-members (including those viewing via "View all projects") are strictly view-only;
  // task mutation (create/edit/delete/comment) requires project membership.
  const roles = context.assignedRoles.length ? context.assignedRoles : [context.roleName];
  const requested = [...new Set([...permissions, PROJECT_ROLE_PERMISSIONS.VIEW_PROJECT])];
  const grants = await Promise.all(roles.map(role =>
    resolveGrants(context.teamId, context.projectId, role, requested)
  ));
  const granted = new Set(grants.flat());
  if (!granted.has(PROJECT_ROLE_PERMISSIONS.VIEW_PROJECT)) return [];

  // Members do not create tasks by default, but the project's own Project Manager still does: they
  // manage the project, and this mirrors who `restrict_task_creation` lets create tasks.
  if (
    context.roleName === TEAM_ROLE_NAMES.MEMBER &&
    context.isProjectManager &&
    context.isProjectMember
  ) {
    granted.add(PROJECT_ROLE_PERMISSIONS.CREATE_TASKS);
  }

  // Phase-only assignees create tasks in their phases (the creation paths keep the new task inside
  // them, phase-only-task-creation.ts), and members holding the per-member "Can create tasks and
  // subtasks" exception create tasks in the projects they belong to, whatever their role. Neither
  // applies to guests, nor to a non-member who only sees some phases or tasks through an override.
  const isGuestRole = context.roleName === GUEST_ROLE_NAME;
  const isPurePhaseOnly = context.isPhaseOnly === true && !context.overrideLevel;
  const holdsCreatorFlag = context.canCreateTasks === true && context.isPhaseOnly !== true;
  if (!isGuestRole && context.isProjectMember && (isPurePhaseOnly || holdsCreatorFlag)) {
    granted.add(PROJECT_ROLE_PERMISSIONS.CREATE_TASKS);
  }

  return permissions.filter(permission => granted.has(permission) &&
    (permission === PROJECT_ROLE_PERMISSIONS.VIEW_PROJECT || !isMemberOrGuest || context.isProjectMember));
};

/** Resolve all project grants using the same role and membership rules as mutations. */
export async function getProjectRolePermissions(
  userId: string,
  projectId: string,
  permissions: ProjectRolePermission[]
): Promise<ProjectRolePermission[]> {
  const context = await getProjectRoleContext(userId, projectId);
  return context ? getGrantedPermissions(context, permissions) : [];
}

export interface IUserProjectPair {
  userId: string;
  projectId: string;
}

/** Key of a (user, project) pair in the map returned by getProjectRolePermissionsForPairs. */
export const userProjectKey = (userId: string, projectId: string): string => `${userId}:${projectId}`;

/**
 * getProjectRolePermissions for many (user, project) pairs of one team: one role-context query for
 * all pairs and the team's scheme grants read once (createTeamSchemeGrantsResolver), with exactly the
 * same rules (toRoleContext, getGrantedPermissions). Pairs without a context get no permission.
 */
export async function getProjectRolePermissionsForPairs(
  teamId: string,
  pairs: IUserProjectPair[],
  permissions: ProjectRolePermission[]
): Promise<Map<string, ProjectRolePermission[]>> {
  const granted = new Map<string, ProjectRolePermission[]>();
  if (!pairs.length) return granted;

  const [contexts, resolveGrants] = await Promise.all([
    db.query(
      `${buildRoleContextSelect(
        "pair.user_id",
        "UNNEST($1::UUID[], $2::UUID[]) AS pair(user_id, project_id) JOIN projects p ON p.id = pair.project_id",
        "pair.user_id AS pair_user_id,"
      )}
       WHERE p.team_id = $3`,
      [pairs.map(pair => pair.userId), pairs.map(pair => pair.projectId), teamId]
    ),
    createTeamSchemeGrantsResolver(teamId),
  ]);

  for (const row of contexts.rows as Array<IRoleContextRow & { pair_user_id: string }>) {
    const key = userProjectKey(row.pair_user_id, row.project_id);
    // Same as the single-project lookup (LIMIT 1): the first row wins.
    if (granted.has(key)) continue;
    granted.set(key, await getGrantedPermissions(toRoleContext(row), permissions, resolveGrants));
  }
  return granted;
}

/** Checks one permission against an already loaded project role context. */
const checkContextPermission = async (
  context: IProjectRoleContext | null,
  permission: ProjectRolePermission
): Promise<IProjectRolePermissionResult> => {
  if (!context) return { allowed: false, roleName: null };
  const granted = await getGrantedPermissions(context, [permission]);
  return { allowed: granted.includes(permission), roleName: context.roleName };
};

/** Whether the user holds one project-role permission on a project. */
export async function checkProjectRolePermission(
  userId: string | null | undefined,
  projectId: string | null | undefined,
  permission: ProjectRolePermission
): Promise<IProjectRolePermissionResult> {
  if (!userId || !projectId) return { allowed: false, roleName: null };
  return checkContextPermission(await getProjectRoleContext(userId, projectId), permission);
}

/** Whether the user holds one project-role permission on a task's project. */
export async function checkTaskRolePermission(
  userId: string | null | undefined,
  taskId: string | null | undefined,
  permission: ProjectRolePermission
): Promise<IProjectRolePermissionResult> {
  if (!userId || !taskId) return { allowed: false, roleName: null };
  return checkContextPermission(await getProjectRoleContextForTask(userId, taskId), permission);
}

/** Flags sent to the frontend so it can hide controls the user cannot use. */
export async function getProjectRolePermissionFlags(
  userId: string | null | undefined,
  projectId: string | null | undefined
): Promise<IProjectRolePermissionFlags> {
  const denied = { create_tasks: false, edit_tasks: false, delete_tasks: false, comment: false };
  if (!userId || !projectId) return denied;

  try {
    const projectContext = await getProjectRoleContext(userId, projectId);
    if (!projectContext) return denied;
    // Phase-only assignees get the Member task grants, which the task-level checks limit to the
    // tasks of their phases. They create tasks only in the phases they are an assignee of
    // (create_task_phase_ids); a non-member scoped by a 'phases'/'tasks' override does not create.
    const isPurePhaseOnly = projectContext.isPhaseOnly === true && !projectContext.overrideLevel;
    const context = projectContext.isPhaseOnly
      ? { ...projectContext, isProjectMember: true }
      : projectContext;

    const granted = await getGrantedPermissions(context, [
      PROJECT_ROLE_PERMISSIONS.CREATE_TASKS,
      PROJECT_ROLE_PERMISSIONS.EDIT_TASKS,
      PROJECT_ROLE_PERMISSIONS.DELETE_TASKS,
      PROJECT_ROLE_PERMISSIONS.COMMENT,
    ]);

    const createTaskPhaseIds = isPurePhaseOnly ? await getCreatableAssignedPhaseIds(userId, projectId) : undefined;
    const canCreate =
      (!projectContext.isPhaseOnly || (isPurePhaseOnly && !!createTaskPhaseIds?.length)) &&
      granted.includes(PROJECT_ROLE_PERMISSIONS.CREATE_TASKS);

    return {
      create_tasks: canCreate,
      edit_tasks: granted.includes(PROJECT_ROLE_PERMISSIONS.EDIT_TASKS),
      delete_tasks: granted.includes(PROJECT_ROLE_PERMISSIONS.DELETE_TASKS),
      comment: granted.includes(PROJECT_ROLE_PERMISSIONS.COMMENT),
      ...(createTaskPhaseIds ? { create_task_phase_ids: createTaskPhaseIds } : {}),
    };
  } catch (error) {
    log_error(error);
    return denied;
  }
}

/**
 * The phases of the project the user is an assignee of (phase-only task creation targets), in phase
 * order. Override-granted phases are not included: only a phase's own assignees create tasks in it.
 */
export async function getCreatableAssignedPhaseIds(userId: string, projectId: string): Promise<string[]> {
  const result = await db.query(
    `SELECT pp.id
     FROM project_phases pp
     JOIN projects p ON p.id = pp.project_id
     JOIN team_members tm ON tm.team_id = p.team_id AND tm.user_id = $1 AND tm.active = TRUE
     WHERE pp.project_id = $2
       AND pp.id IN (${buildAssignedPhaseIdsSql("$2", "tm.id")})
     ORDER BY pp.sort_index ASC NULLS LAST, pp.name ASC`,
    [userId, projectId]
  );
  return (result.rows as Array<{ id: string }>).map(row => row.id);
}
