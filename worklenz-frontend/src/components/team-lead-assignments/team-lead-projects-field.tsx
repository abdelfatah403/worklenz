import React, { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { teamLeadAssignmentsApiService } from '@/api/team-lead-assignments/team-lead-assignments.api.service';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { AssignmentMultiSelect, IAssignmentOption } from './assignment-multi-select';

interface TeamLeadProjectsFieldProps {
  /** The Team Lead's team member id. */
  teamMemberId: string;
  disabled?: boolean;
}

/** Member drawer: pick the projects a Team Lead is assigned to (they only see these projects). */
export const TeamLeadProjectsField: React.FC<TeamLeadProjectsFieldProps> = ({
  teamMemberId,
  disabled = false,
}) => {
  const { t } = useTranslation('team-lead-assignments');

  const load = useCallback(async (): Promise<IAssignmentOption[]> => {
    const res = await teamLeadAssignmentsApiService.getTeamLeadProjects(teamMemberId);
    if (!res.done) throw new Error('Failed to load projects');
    return res.body.map(project => ({
      id: project.id,
      label: decodeHtmlEntities(project.name),
      assigned: project.assigned,
    }));
  }, [teamMemberId]);

  const save = useCallback(
    async (ids: string[]) => {
      const res = await teamLeadAssignmentsApiService.setTeamLeadProjects(teamMemberId, ids);
      if (!res.done) throw new Error('Failed to save projects');
    },
    [teamMemberId]
  );

  return (
    <AssignmentMultiSelect
      title={t('member.title', { defaultValue: 'Assigned projects' })}
      description={t('member.description', {
        defaultValue:
          'This Team Lead only sees the projects selected here, plus the tasks of the members they manage. A Team Lead can be assigned to several projects.',
      })}
      placeholder={t('member.placeholder', { defaultValue: 'Select projects' })}
      ariaLabel={t('member.ariaLabel', { defaultValue: 'Projects assigned to this Team Lead' })}
      emptyText={t('member.empty', { defaultValue: 'There are no projects yet.' })}
      disabled={disabled}
      load={load}
      save={save}
    />
  );
};
