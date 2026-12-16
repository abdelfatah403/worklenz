import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ColumnsType } from 'antd/es/table';
import {
  Alert,
  CrownFilled,
  Flex,
  Select,
  Table,
  Typography,
  message,
  theme,
} from '@/shared/antd-imports';
import { PhaseAssigneeAvatars } from '@/components/phase-owner/PhaseAssigneeAvatars';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import { usePhaseAssigneeCandidates } from '@/hooks/usePhaseAssigneeCandidates';
import {
  fetchPhasesByProjectId,
  updatePhaseOwner,
} from '@/features/projects/singleProject/phase/phases.slice';
import { ITaskPhase } from '@/types/tasks/taskPhase.types';
import { getPhaseAssigneeViews, getPhaseOwnerIds } from '@/utils/phase-owner.utils';

interface PhaseOwnersSettingsSectionProps {
  projectId: string;
  /** Same permission as editing phase assignees (the project's `phases` permission). */
  canManage: boolean;
}

/**
 * Project Settings > Phase owners: one row per phase with its assignees and a multi-select to choose the
 * phase's owners (a phase can have several; clearing the select leaves it without an owner). Any eligible
 * person can be picked: they are added to the phase as an assignee and to the project as a member.
 * Every change is saved at once, per row. Read-only without the `phases` permission.
 */
const PhaseOwnersSettingsSection = ({ projectId, canManage }: PhaseOwnersSettingsSectionProps) => {
  const { t } = useTranslation('project-drawer');
  const dispatch = useAppDispatch();
  const { token } = theme.useToken();
  const isDarkMode = useAppSelector(state => state.themeReducer?.mode === 'dark');

  const drawerProject = useAppSelector(state => state.projectDrawerReducer.project);
  const { phaseList, loadingPhases, loadedProjectId } = useAppSelector(state => state.phaseReducer);
  const phaseAssigneesEnabled = Boolean(
    drawerProject?.id === projectId && drawerProject.phase_assignees_enabled
  );

  const [savingPhaseId, setSavingPhaseId] = useState<string | null>(null);

  // Candidates are only needed (and only allowed) for people who can edit phase assignees.
  const { candidates, isLoading: isLoadingCandidates } = usePhaseAssigneeCandidates(
    projectId,
    canManage && phaseAssigneesEnabled
  );

  useEffect(() => {
    if (projectId) dispatch(fetchPhasesByProjectId(projectId));
  }, [projectId, dispatch]);

  const phases = useMemo(
    () => (loadedProjectId && loadedProjectId !== projectId ? [] : phaseList),
    [phaseList, loadedProjectId, projectId]
  );

  const handleOwnerChange = useCallback(
    async (phase: ITaskPhase, ownerTeamMemberIds: string[]) => {
      setSavingPhaseId(phase.id);
      try {
        await dispatch(
          updatePhaseOwner({ phaseId: phase.id, projectId, ownerTeamMemberIds })
        ).unwrap();
      } catch {
        message.error(
          t('phaseOwnerSaveError', { defaultValue: 'Could not save the phase owner. Try again.' })
        );
      } finally {
        setSavingPhaseId(null);
      }
    },
    [dispatch, projectId, t]
  );

  const columns = useMemo<ColumnsType<ITaskPhase>>(
    () => [
      {
        title: t('phaseOwnersPhaseColumn', { defaultValue: 'Phase' }),
        key: 'phase',
        render: (_: unknown, phase: ITaskPhase) => (
          <Flex align="center" gap={8} style={{ minWidth: 0 }}>
            <span
              aria-hidden
              style={{
                width: 10,
                height: 10,
                borderRadius: '50%',
                background: phase.color_code || token.colorTextQuaternary,
                flexShrink: 0,
              }}
            />
            <Typography.Text ellipsis={{ tooltip: phase.name }}>{phase.name}</Typography.Text>
          </Flex>
        ),
      },
      {
        title: t('phaseOwnersAssigneesColumn', { defaultValue: 'Assignees' }),
        key: 'assignees',
        width: 150,
        render: (_: unknown, phase: ITaskPhase) => {
          const assignees = getPhaseAssigneeViews(phase);
          return assignees.length > 0 ? (
            <PhaseAssigneeAvatars members={assignees} maxCount={4} size={24} isDarkMode={isDarkMode} />
          ) : (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {t('phaseOwnersNoAssignees', { defaultValue: 'No assignees yet' })}
            </Typography.Text>
          );
        },
      },
      {
        title: t('phaseOwnersOwnerColumn', { defaultValue: 'Owner' }),
        key: 'owner',
        width: 320,
        render: (_: unknown, phase: ITaskPhase) => {
          const assignees = getPhaseAssigneeViews(phase);
          const ownerIds = getPhaseOwnerIds(phase);
          const owners = assignees.filter(assignee => ownerIds.includes(assignee.id));
          const noOwnerLabel = t('phaseOwnersNoOwner', { defaultValue: 'No owner' });

          if (!canManage) {
            return owners.length > 0 ? (
              <Flex vertical gap={2}>
                {owners.map(owner => (
                  <Flex key={owner.id} align="center" gap={6}>
                    <CrownFilled aria-hidden style={{ color: token.colorWarning }} />
                    <Typography.Text>{owner.name}</Typography.Text>
                  </Flex>
                ))}
              </Flex>
            ) : (
              <Typography.Text type="secondary">{noOwnerLabel}</Typography.Text>
            );
          }

          // Anyone eligible can be picked; an owner who is not in the candidate list (e.g. while it loads)
          // keeps their own option so the select never shows a bare id.
          const options = new Map<string, { value: string; label: string; searchText: string }>();
          candidates
            .filter(candidate => !candidate.pending_invitation)
            .forEach(candidate =>
              options.set(candidate.id, {
                value: candidate.id,
                label: candidate.name || candidate.email || candidate.id,
                searchText: `${candidate.name || ''} ${candidate.email || ''}`,
              })
            );
          owners.forEach(owner => {
            if (!options.has(owner.id)) {
              options.set(owner.id, { value: owner.id, label: owner.name, searchText: owner.name });
            }
          });

          return (
            <Select
              mode="multiple"
              size="small"
              style={{ width: '100%' }}
              value={ownerIds}
              placeholder={t('phaseOwnersPickPerson', { defaultValue: 'Choose a person' })}
              aria-label={t('phaseOwnersSelectLabel', {
                defaultValue: 'Owner of {{phase}}',
                phase: phase.name,
              })}
              showSearch
              allowClear
              maxTagCount={2}
              optionFilterProp="searchText"
              loading={savingPhaseId === phase.id || isLoadingCandidates}
              disabled={savingPhaseId === phase.id}
              options={[...options.values()]}
              onChange={(values: string[]) => void handleOwnerChange(phase, values)}
            />
          );
        },
      },
    ],
    [t, token, isDarkMode, canManage, candidates, isLoadingCandidates, savingPhaseId, handleOwnerChange]
  );

  return (
    <Flex vertical gap={16}>
      <div>
        <Typography.Title level={5} style={{ marginTop: 0, marginBottom: 4 }}>
          {t('phaseOwnersSectionTitle', { defaultValue: 'Phase owners' })}
        </Typography.Title>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: 0 }}>
          {t('phaseOwnersSectionDescription', {
            defaultValue:
              'Choose who owns each phase. A phase can have several owners. Each owner is added to the phase and to the project members, and is shown first, with a crown.',
          })}
        </Typography.Paragraph>
      </div>

      {!phaseAssigneesEnabled ? (
        <Alert
          type="info"
          showIcon
          message={t('phaseOwnersNeedAssigneesTitle', {
            defaultValue: 'Phase assignees are turned off',
          })}
          description={t('phaseOwnersNeedAssigneesDescription', {
            defaultValue:
              'Turn on "Enable Phase Assignees" in the Phases section and save, then choose the owner of each phase here.',
          })}
        />
      ) : (
        <>
          {!canManage && (
            <Alert
              type="info"
              showIcon
              message={t('phaseOwnersReadOnly', {
                defaultValue: 'Only people who can manage the phases of this project can change phase owners.',
              })}
            />
          )}
          <Table<ITaskPhase>
            size="small"
            rowKey="id"
            columns={columns}
            dataSource={phases}
            loading={loadingPhases && phases.length === 0}
            pagination={false}
            locale={{
              emptyText: t('phaseOwnersNoPhases', {
                defaultValue: 'This project has no phases yet. Add phases in the Phases section first.',
              }),
            }}
          />
        </>
      )}
    </Flex>
  );
};

export default PhaseOwnersSettingsSection;
