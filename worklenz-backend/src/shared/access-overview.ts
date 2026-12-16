import { IProjectAccess } from "./project-access.types";
import { AssigneeTaskScope } from "./assignee-task-scope";
import { PhaseVisibility } from "./phase-visibility";
import { TEAM_ROLE_NAMES } from "./team-permissions";
import { ACCESS_OVERRIDE_LEVELS } from "./project-access-overrides";

/**
 * Access Overview (Admin Center): what one member can see in one project, classified from the
 * results of the access helpers the app enforces (getProjectAccess, resolveAssigneeTaskScope,
 * resolvePhaseVisibility / resolvePhaseOnlyAccess). Pure: no database access.
 */

/** How much of a project the person sees. */
export const ACCESS_LEVELS = {
  /** The whole project. */
  WHOLE_PROJECT: "whole_project",
  /** Only some phases (phase-only access). */
  PHASES: "phases",
  /** Only some tasks: their assigned tasks (a Team Lead also their team's) and those of their phases; or a 'tasks' access override. */
  TASKS: "tasks",
} as const;

export type AccessLevel = (typeof ACCESS_LEVELS)[keyof typeof ACCESS_LEVELS];

/** Why they see it (shown as the detail text after the level badge). */
export const PROJECT_ACCESS_KINDS = {
  ADMIN: "admin",
  PROJECT_MANAGER: "project_manager",
  TEAM_LEAD: "team_lead",
  MEMBER_WHOLE_PROJECT: "member_whole_project",
  MEMBER_ASSIGNED_TASKS: "member_assigned_tasks",
  /**
   * Retired: every Team Lead (however they joined the project) now gets MEMBER_ASSIGNED_TASKS: their
   * tasks and their team's. Kept so stored / client values still type-check.
   */
  TEAM_LEAD_TEAM_TASKS: "team_lead_team_tasks",
  PHASE_ONLY: "phase_only",
  /** A 'tasks' access override: the granted tasks plus their assigned tasks. */
  SELECTED_TASKS: "selected_tasks",
  GUEST: "guest",
  /**
   * Hidden: a project member whose permission scheme denies "View project", or an access override
   * of 'none'.
   */
  NO_ACCESS: "no_access",
} as const;

export type ProjectAccessKind = (typeof PROJECT_ACCESS_KINDS)[keyof typeof PROJECT_ACCESS_KINDS];

/** Per-person summary of the levels across their projects. */
export const MEMBER_ACCESS_TYPES = {
  ALL_PROJECTS: "all_projects",
  WHOLE_PROJECTS: "whole_projects",
  PHASES: "phases",
  TASKS: "tasks",
  MIXED: "mixed",
  NONE: "none",
} as const;

export type MemberAccessType = (typeof MEMBER_ACCESS_TYPES)[keyof typeof MEMBER_ACCESS_TYPES];

export interface IProjectTabsAccess {
  settings: boolean;
  members: boolean;
  finance: boolean;
  insights: boolean;
  files: boolean;
}

export interface IProjectAccessClassification {
  kind: ProjectAccessKind;
  level: AccessLevel | null;
  /** Phase-only access: the phases they see. */
  phaseIds: string[];
  /** Members / Team Leads: the Phase grouping only shows phases with their (team's) tasks. */
  phaseGroupingLimited: boolean;
  tabs: IProjectTabsAccess;
}

export const classifyProjectAccess = (
  access: IProjectAccess,
  scope: AssigneeTaskScope,
  visibility: PhaseVisibility
): IProjectAccessClassification => {
  const tabs: IProjectTabsAccess = {
    settings: access.permissions.settings,
    members: access.permissions.members.add,
    finance: access.permissions.finance || access.permissions.financeView,
    insights: access.permissions.insights,
    files: access.permissions.files,
  };
  const phaseGroupingLimited = visibility.restricted && !visibility.phaseIds;
  const result = (
    kind: ProjectAccessKind,
    level: AccessLevel | null,
    phaseIds: string[] = []
  ): IProjectAccessClassification => ({
    kind,
    level,
    phaseIds,
    phaseGroupingLimited: level === ACCESS_LEVELS.WHOLE_PROJECT || level === ACCESS_LEVELS.TASKS
      ? phaseGroupingLimited
      : false,
    tabs,
  });

  if (access.teamRole === TEAM_ROLE_NAMES.OWNER || access.teamRole === TEAM_ROLE_NAMES.ADMIN) {
    return result(PROJECT_ACCESS_KINDS.ADMIN, ACCESS_LEVELS.WHOLE_PROJECT);
  }

  const phaseScopeIds = (): string[] => scope.phaseIds?.length
    ? scope.phaseIds
    : visibility.restricted && visibility.phaseIds
      ? visibility.phaseIds
      : [];

  if (!access.isProjectMember && !access.isPhaseOnly) return result(PROJECT_ACCESS_KINDS.NO_ACCESS, null);

  // Phase-scoped: phase-only access, or a 'phases' access override (member or not).
  if (access.isPhaseOnly && access.overrideLevel !== ACCESS_OVERRIDE_LEVELS.TASKS) {
    return result(PROJECT_ACCESS_KINDS.PHASE_ONLY, ACCESS_LEVELS.PHASES, phaseScopeIds());
  }
  if (scope.applyFilter && scope.phaseIds) {
    return result(PROJECT_ACCESS_KINDS.PHASE_ONLY, ACCESS_LEVELS.PHASES, phaseScopeIds());
  }
  if (access.overrideLevel === ACCESS_OVERRIDE_LEVELS.TASKS) {
    return result(PROJECT_ACCESS_KINDS.SELECTED_TASKS, ACCESS_LEVELS.TASKS);
  }

  if (access.isGuest) return result(PROJECT_ACCESS_KINDS.GUEST, ACCESS_LEVELS.WHOLE_PROJECT);
  if (access.isProjectManager) return result(PROJECT_ACCESS_KINDS.PROJECT_MANAGER, ACCESS_LEVELS.WHOLE_PROJECT);
  if (scope.applyFilter) {
    return result(PROJECT_ACCESS_KINDS.MEMBER_ASSIGNED_TASKS, ACCESS_LEVELS.TASKS);
  }
  if (access.teamRole === TEAM_ROLE_NAMES.TEAM_LEAD) {
    return result(PROJECT_ACCESS_KINDS.TEAM_LEAD, ACCESS_LEVELS.WHOLE_PROJECT);
  }
  return result(PROJECT_ACCESS_KINDS.MEMBER_WHOLE_PROJECT, ACCESS_LEVELS.WHOLE_PROJECT);
};

export interface IMemberAccessSummary {
  accessType: MemberAccessType;
  /** Projects seen whole. */
  wholeProjects: number;
  /** Projects seen through phase-only access. */
  phaseProjects: number;
  /** Total phases across those projects. */
  phases: number;
  /** Projects where only some tasks are seen. */
  taskProjects: number;
}

export const summarizeMemberAccess = (
  isAdmin: boolean,
  projects: Array<{ level: AccessLevel | null; phaseIds: string[] }>
): IMemberAccessSummary => {
  const summary: IMemberAccessSummary = {
    accessType: MEMBER_ACCESS_TYPES.NONE,
    wholeProjects: 0,
    phaseProjects: 0,
    phases: 0,
    taskProjects: 0,
  };
  if (isAdmin) return { ...summary, accessType: MEMBER_ACCESS_TYPES.ALL_PROJECTS };

  for (const project of projects) {
    if (project.level === ACCESS_LEVELS.WHOLE_PROJECT) summary.wholeProjects += 1;
    if (project.level === ACCESS_LEVELS.PHASES) {
      summary.phaseProjects += 1;
      summary.phases += project.phaseIds.length;
    }
    if (project.level === ACCESS_LEVELS.TASKS) summary.taskProjects += 1;
  }

  const levelsUsed = [summary.wholeProjects, summary.phaseProjects, summary.taskProjects].filter((n) => n > 0).length;
  if (levelsUsed > 1) summary.accessType = MEMBER_ACCESS_TYPES.MIXED;
  else if (summary.wholeProjects > 0) summary.accessType = MEMBER_ACCESS_TYPES.WHOLE_PROJECTS;
  else if (summary.phaseProjects > 0) summary.accessType = MEMBER_ACCESS_TYPES.PHASES;
  else if (summary.taskProjects > 0) summary.accessType = MEMBER_ACCESS_TYPES.TASKS;
  return summary;
};
