import type { useTranslation } from 'react-i18next';
import { ProjectAccessKind } from '@/types/admin-center/access-overview.types';

export type Translate = ReturnType<typeof useTranslation>['t'];

/** Detail text after a level badge ("Member: whole project", "Phase only: Design, 3Ds", ...). */
export const describeAccessKind = (
  t: Translate,
  kind: ProjectAccessKind,
  options: { phaseNames: string[]; grantedTaskCount?: number; isNoneOverride?: boolean }
): string => {
  switch (kind) {
    case 'project_manager':
      return t('kindProjectManager', { defaultValue: 'Project Manager' });
    case 'team_lead':
      return t('kindTeamLead', { defaultValue: 'Team Lead (whole project)' });
    case 'member_whole_project':
      return t('kindMemberWhole', { defaultValue: 'Member: whole project' });
    case 'member_assigned_tasks':
      return t('kindMemberTasks', { defaultValue: 'Member: only their assigned tasks' });
    case 'team_lead_team_tasks':
      return t('kindTeamLeadTasks', { defaultValue: "Team Lead: only their team's tasks" });
    case 'selected_tasks':
      return t('kindSelectedTasks', {
        defaultValue: 'Selected tasks ({{count}}) and their assigned tasks',
        count: options.grantedTaskCount ?? 0,
      });
    case 'phase_only':
      return t('kindPhaseOnly', {
        defaultValue: 'Phase only: {{phases}}',
        phases: options.phaseNames.join(', '),
      });
    case 'guest':
      return t('kindGuest', { defaultValue: 'Guest: whole project' });
    case 'admin':
      return t('kindAdmin', { defaultValue: 'Admin' });
    default:
      return options.isNoneOverride
        ? t('kindNoAccessOverride', { defaultValue: 'No access' })
        : t('kindNoAccess', { defaultValue: 'Hidden by the permission scheme' });
  }
};
