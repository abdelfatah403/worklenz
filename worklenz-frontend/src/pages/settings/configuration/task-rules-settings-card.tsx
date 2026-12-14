import React, { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, Flex, Switch, Typography } from '@/shared/antd-imports';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import { IOrgConfig, updateOrgConfig } from '@/features/org-config/org-config.slice';

type TaskRuleKey =
  | 'members_cannot_edit_task_fields'
  | 'leads_assign_own_team_only'
  | 'parent_done_requires_subtasks_done'
  | 'require_approval_before_done';

interface TaskRulesSettingsCardProps {
  /** Only Owners and Admins may change the rules (the server checks it too). */
  canEdit: boolean;
}

/**
 * Organization-level task rules, ON by default except the optional own-team assignment rule: what Members may edit on a task, and what a task
 * needs before it can be marked Done. Enforced by the server on every path.
 */
export const TaskRulesSettingsCard: React.FC<TaskRulesSettingsCardProps> = ({ canEdit }) => {
  const { t } = useTranslation('task-permissions');
  const dispatch = useAppDispatch();
  const orgConfig = useAppSelector(state => state.orgConfigReducer);

  const handleToggle = useCallback(
    (key: TaskRuleKey, checked: boolean) => {
      if (!canEdit) return;
      const change: Partial<IOrgConfig> = { [key]: checked };
      void dispatch(updateOrgConfig(change));
    },
    [canEdit, dispatch]
  );

  const rules: Array<{ key: TaskRuleKey; label: string; description: string }> = [
    {
      key: 'members_cannot_edit_task_fields',
      label: t('settings.membersCannotEditFields', {
        defaultValue: "Members can't edit dates, assignees, labels, phase and priority",
      }),
      description: t('settings.membersCannotEditFieldsDescription', {
        defaultValue:
          'Only Team Leads, Heads, Project Managers, Admins and Owners can change these fields on a task.',
      }),
    },
    {
      key: 'leads_assign_own_team_only',
      label: t('settings.leadsAssignOwnTeamOnly', {
        defaultValue: 'Team Leads and Heads only assign tasks to their own team',
      }),
      description: t('settings.leadsAssignOwnTeamOnlyDescription', {
        defaultValue:
          'Optional, off by default. A Team Lead or Head can only assign a task to themselves and to the people who report to them (Settings > Team hierarchy). Admins and Owners can assign anyone.',
      }),
    },
    {
      key: 'parent_done_requires_subtasks_done',
      label: t('settings.parentDoneRequiresSubtasksDone', {
        defaultValue: "Parent task can't be done until all subtasks are done",
      }),
      description: t('settings.parentDoneRequiresSubtasksDoneDescription', {
        defaultValue:
          'A task with subtasks can only be marked Done once every subtask is Done. Archived subtasks are ignored.',
      }),
    },
    {
      key: 'require_approval_before_done',
      label: t('settings.requireApprovalBeforeDone', {
        defaultValue: 'Require approval before Done',
      }),
      description: t('settings.requireApprovalBeforeDoneDescription', {
        defaultValue:
          'A task can only be marked Done after a Team Lead or Head approved it. Members cannot change the approval.',
      }),
    },
  ];

  return (
    <Card
      title={
        <Typography.Text strong>{t('settings.title', { defaultValue: 'Task rules' })}</Typography.Text>
      }
    >
      <Flex vertical gap={16}>
        {rules.map(rule => (
          <Flex key={rule.key} justify="space-between" align="flex-start" gap={16}>
            <Flex vertical gap={2} style={{ minWidth: 0 }}>
              <Typography.Text id={`task-rule-${rule.key}`}>{rule.label}</Typography.Text>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {rule.description}
              </Typography.Text>
            </Flex>
            <Switch
              checked={orgConfig[rule.key]}
              disabled={!canEdit}
              loading={orgConfig.isLoading}
              onChange={checked => handleToggle(rule.key, checked)}
              aria-labelledby={`task-rule-${rule.key}`}
              data-testid={`task-rule-${rule.key}`}
            />
          </Flex>
        ))}
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {t('settings.note', {
            defaultValue:
              'Changes take effect immediately for the whole organization. Automations and integrations are not affected.',
          })}
        </Typography.Text>
      </Flex>
    </Card>
  );
};

export default TaskRulesSettingsCard;
