import React, { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { teamLeadAssignmentsApiService } from '@/api/team-lead-assignments/team-lead-assignments.api.service';
import { AssignmentMultiSelect, IAssignmentOption } from './assignment-multi-select';

interface ProjectTeamLeadsSectionProps {
  projectId: string;
  disabled?: boolean;
}

/** Project settings: pick the Team Leads assigned to this project (a project can have several). */
export const ProjectTeamLeadsSection: React.FC<ProjectTeamLeadsSectionProps> = ({
  projectId,
  disabled = false,
}) => {
  const { t } = useTranslation('team-lead-assignments');

  const load = useCallback(async (): Promise<IAssignmentOption[]> => {
    const res = await teamLeadAssignmentsApiService.getProjectTeamLeads(projectId);
    if (!res.done) throw new Error('Failed to load Team Leads');
    return res.body.map(lead => ({
      id: lead.id,
      label: lead.name || lead.email || lead.id,
      searchText: lead.email ?? '',
      assigned: lead.assigned,
    }));
  }, [projectId]);

  const save = useCallback(
    async (ids: string[]) => {
      const res = await teamLeadAssignmentsApiService.setProjectTeamLeads(projectId, ids);
      if (!res.done) throw new Error('Failed to save Team Leads');
    },
    [projectId]
  );

  return (
    <AssignmentMultiSelect
      title={t('project.title', { defaultValue: 'Team Leads' })}
      description={t('project.description', {
        defaultValue:
          'Team Leads assigned here can see this project, its tasks and its members. A Team Lead only sees the projects they are assigned to. A project can have several Team Leads.',
      })}
      placeholder={t('project.placeholder', { defaultValue: 'Select Team Leads' })}
      ariaLabel={t('project.ariaLabel', { defaultValue: 'Team Leads assigned to this project' })}
      emptyText={t('project.empty', {
        defaultValue: 'There are no Team Leads yet. Give a member the Team Lead role first.',
      })}
      disabled={disabled}
      load={load}
      save={save}
    />
  );
};
