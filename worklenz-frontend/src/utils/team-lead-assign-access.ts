import { ILocalSession } from '@/types/auth/local-session.types';
import { ROLE_NAMES } from '@/types/roles/role.types';
import { getSessionRoleName } from '@/utils/role-permissions.utils';

/**
 * Who sees the Team Leads section of Project Settings: Owner and Admin always, other members
 * only when an Owner/Admin granted them the per-member exception. The server enforces the same
 * rule (and, for the exception, that the member can access the project).
 */
export const canAssignProjectTeamLeads = (session: ILocalSession | null | undefined): boolean => {
  if (!session || session.is_guest) return false;
  const role = getSessionRoleName(session);
  if (role === ROLE_NAMES.OWNER || role === ROLE_NAMES.ADMIN) return true;
  return session.can_assign_project_team_leads === true;
};
