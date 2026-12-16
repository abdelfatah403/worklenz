import { TeamRoleName } from "./team-permissions";
import { AccessOverrideLevel } from "./project-access-overrides";

/**
 * Fixed permission object returned for the current user on one project.
 * UI and API enforcement must read this — not the team role alone.
 */
export interface IProjectPermissions {
  settings: boolean;
  statuses: boolean;
  phases: boolean;
  customColumns: boolean;
  members: {
    add: boolean;
    removeMember: boolean;
    changeMemberRole: boolean;
  };
  tasks: boolean;
  saveAsTemplate: boolean;
  /** Manage finance (budget, rate cards, fixed costs). */
  finance: boolean;
  /** Read-only view of the Finance tab (every non-guest project member; `finance` implies it). */
  financeView: boolean;
  archive: boolean;
  delete: boolean;
  move: boolean;
  assignPm: boolean;
  insights: boolean;
  files: boolean;
  updates: boolean;
  docs: boolean;
  roadmap: boolean;
  workload: boolean;
}

export interface IProjectAccess {
  teamRole: TeamRoleName;
  isProjectManager: boolean;
  financeAccess: boolean;
  isGuest: boolean;
  isProjectMember: boolean;
  /**
   * Phase-only access: not a project member, but assigned to phases of the project. They only see
   * the tasks of those phases and hold no project management permissions.
   */
  isPhaseOnly?: boolean;
  /**
   * Access override set by an Owner/Admin for this person on this project
   * (project-access-overrides.ts); null/undefined = automatic. Never set for Owners/Admins.
   */
  overrideLevel?: AccessOverrideLevel | null;
  canCreateProjectsFromTemplates: boolean;
  permissions: IProjectPermissions;
}

/** Membership row used to build access without a second round trip. */
export interface IProjectMembershipContext {
  teamRole: TeamRoleName;
  isGuest: boolean;
  isActive: boolean;
  accessLevel: string | null;
  financeAccess: boolean;
  canCreateProjectsFromTemplates: boolean;
  isProjectMember: boolean;
  /** Not a project member, but an assignee of phases of the project (see phase-only-access.ts). */
  isPhaseOnly?: boolean;
  /** Effective access override level (project-access-overrides.ts); null/undefined = automatic. */
  overrideLevel?: AccessOverrideLevel | null;
}
