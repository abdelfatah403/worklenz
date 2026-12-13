import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ColumnsType } from 'antd/es/table';
import {
  Alert,
  CrownFilled,
  Flex,
  Select,
  Table,
  Tag,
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
import { IPhaseAssigneeCandidate, ITaskPhase } from '@/types/tasks/taskPhase.types';
import { getPhaseAssigneeViews, getPhaseOwnerId } from '@/utils/phase-owner.utils';

interface PhaseOwnersSettingsSectionProps {
  projectId: string;
  /** Same permission as editing phase assignees (the project's `phases` permission). */
  canManage: boolean;
}

/**
 * Project Settings > Phase owners: one row per phase with its assignees and a select to choose which of
 * them is the phase's owner ("No owner" clears it). A phase without assignees lets the manager pick any
 * eligible person instead: they are added to the phase and made its owner in one step.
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
    async (phase: ITaskPhase, value: string) => {
      const ownerTeamMemberId = value === NO_OWNER_VALUE ? null : value;
      const hasAssignees = getPhaseAssigneeViews(phase).length > 0;
      setSavingPhaseId(phase.id);
      try {
        await dispatch(
          updatePhaseOwner({
            phaseId: phase.id,
            projectId,
            ownerTeamMemberId,
            // A phase without assignees: the chosen person is added to the phase as its owner.
            addAsAssignee: Boolean(ownerTeamMemberId) && !hasAssignees,
          })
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
        width: 280,
        render: (_: unknown, phase: ITaskPhase) => {
          const assignees = getPhaseAssigneeViews(phase);
          const ownerId = getPhaseOwnerId(phase);
          const owner = assignees.find(assignee => assignee.id === ownerId);
          const noOwnerLabel = t('phaseOwnersNoOwner', { defaultValue: 'No owner' });

          if (!canManage) {
            return owner ? (
              <Flex align="center" gap={6}>
                <CrownFilled aria-hidden style={{ color: token.colorWarning }} />
                <Typography.Text>{owner.name}</Typography.Text>
              </Flex>
            ) : (
              <Typography.Text type="secondary">{noOwnerLabel}</Typography.Text>
            );
          }

          const hasAssignees = assignees.length > 0;
          const options = hasAssignees
            ? assignees.map(assignee => ({
                value: assignee.id,
                label: assignee.name,
                searchText: assignee.name,
              }))
            : candidates
                .filter(candidate => !candidate.pending_invitation)
                .map(candidate => ({
                  value: candidate.id,
                  label: <CandidateOptionLabel candidate={candidate} phaseOnlyTag={t('phaseOwnersPhaseOnlyTag', { defaultValue: 'Phase only' })} phaseOnlyHint={t('phaseOwnersPhaseOnlyHint', { defaultValue: 'Not a project member. They will see only the phases they are assigned to.' })} />,
                  searchText: `${candidate.name || ''} ${candidate.email || ''}`,
                }));

          return (
            <Flex vertical gap={4}>
              <Select
                size="small"
                style={{ width: '100%' }}
                value={ownerId ?? (hasAssignees ? NO_OWNER_VALUE : undefined)}
                placeholder={t('phaseOwnersPickPerson', { defaultValue: 'Choose a person' })}
                aria-label={t('phaseOwnersSelectLabel', {
                  defaultValue: 'Owner of {{phase}}',
                  phase: phase.name,
                })}
                showSearch
                optionFilterProp="searchText"
                loading={savingPhaseId === phase.id || (!hasAssignees && isLoadingCandidates)}
                disabled={savingPhaseId === phase.id}
                options={[
                  ...(hasAssignees
                    ? [{ value: NO_OWNER_VALUE, label: noOwnerLabel, searchText: noOwnerLabel }]
                    : []),
                  ...options,
                ]}
                onChange={(value: string) => void handleOwnerChange(phase, value)}
              />
              {!hasAssignees && (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {t('phaseOwnersNoAssigneesHint', {
                    defaultValue:
                      'This phase has no assignees. The person you choose is added to the phase and becomes its owner.',
                  })}
                </Typography.Text>
              )}
            </Flex>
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
              'Choose who owns each phase. The owner is one of the phase assignees and is shown first, with a crown. It is a label: it does not change what they can do.',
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

interface CandidateOptionLabelProps {
  candidate: IPhaseAssigneeCandidate;
  phaseOnlyTag: string;
  phaseOnlyHint: string;
}

const CandidateOptionLabel = ({ candidate, phaseOnlyTag, phaseOnlyHint }: CandidateOptionLabelProps) => (
  <Flex align="center" gap={6} style={{ minWidth: 0 }}>
    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
      {candidate.name || candidate.email}
    </span>
    {!candidate.is_project_member && (
      <Tag title={phaseOnlyHint} style={{ marginInlineEnd: 0, fontSize: 10, lineHeight: '16px', paddingInline: 4 }}>
        {phaseOnlyTag}
      </Tag>
    )}
  </Flex>
);

const NO_OWNER_VALUE = '__no_owner__';

export default PhaseOwnersSettingsSection;
