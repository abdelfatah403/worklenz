import React, { memo, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Dropdown, Spin, Tag, Tooltip } from '@/shared/antd-imports';
import type { MenuProps } from 'antd';
import { taskApprovalApiService } from '@/api/tasks/task-approval.api.service';
import useTaskFieldPermissions from '@/hooks/useTaskFieldPermissions';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { applyTaskApproval } from '@/features/task-restrictions/apply-task-approval';
import {
  allowedApprovalStates,
  highestApproval,
  isApprovedState,
} from '@/features/task-restrictions/task-restrictions.utils';
import { ITaskApprovalView, TaskApprovalState } from '@/types/tasks/task-approval.types';
import alertService from '@/services/alerts/alertService';
import logger from '@/utils/errorLogger';

interface TaskApprovalControlProps {
  taskId: string;
  approvalState?: TaskApprovalState | null;
  /** The task is already in a done status: "Approve and mark done" is not offered. */
  isDone?: boolean;
  /** Read-only whatever the user's role (guest / read-only views). */
  disabled?: boolean;
  /** Called after the task was approved and completed in one step, with the new status id. */
  onCompleted?: (statusId: string) => void;
}

const MARK_DONE_KEY = 'approve-and-mark-done';

/**
 * The approval of a parent task: a read-only tag for people who cannot approve, a menu for Team
 * Leads, Heads and managers. What the menu offers for this task comes from the server when it opens.
 */
export const TaskApprovalControl: React.FC<TaskApprovalControlProps> = memo(
  ({ taskId, approvalState, isDone = false, disabled = false, onCompleted }) => {
    const { t } = useTranslation('task-permissions');
    const permissions = useTaskFieldPermissions();
    const dispatch = useAppDispatch();
    const state: TaskApprovalState = approvalState || 'none';
    const [isOpen, setIsOpen] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [approval, setApproval] = useState<ITaskApprovalView | null>(null);

    const canOpen = permissions.mayApproveTasks && !disabled;

    const handleOpenChange = useCallback(
      async (open: boolean) => {
        setIsOpen(open);
        if (!open) return;
        setIsLoading(true);
        try {
          const response = await taskApprovalApiService.getApproval(taskId);
          setApproval(response.done ? response.body : null);
        } catch (error) {
          logger.error('Failed to load the task approval', error);
          setApproval(null);
        } finally {
          setIsLoading(false);
        }
      },
      [taskId]
    );

    const save = useCallback(
      async (next: TaskApprovalState | null, markDone: boolean) => {
        setIsSaving(true);
        try {
          const response = await taskApprovalApiService.setApproval(taskId, {
            ...(next ? { state: next } : {}),
            ...(markDone ? { mark_done: true } : {}),
          });
          const result = response.body;
          if (!response.done || !result?.approval) return;
          dispatch(applyTaskApproval(taskId, result.approval.approval_state));
          if (markDone && result.completed && result.status_id) {
            onCompleted?.(result.status_id);
            alertService.success(
              t('approval.approvedAndDone', { defaultValue: 'Approved and marked done' }),
              ''
            );
          } else if (markDone) {
            alertService.warning(
              t('approval.approvedNotDoneTitle', { defaultValue: 'Approved, but not marked done' }),
              result.completion_blocker === 'phase_assignee'
                ? t('approval.blockedByPhaseAssignee', {
                    defaultValue: 'Only the phase assignee can complete this task',
                  })
                : t('approval.blockedByDependencies', {
                    defaultValue: 'Complete the task dependencies first',
                  })
            );
          }
          setIsOpen(false);
        } catch (error) {
          // The server's own (translated) message is shown by the API client.
          logger.error('Failed to update the task approval', error);
        } finally {
          setIsSaving(false);
        }
      },
      [taskId, onCompleted, t, dispatch]
    );

    const items = useMemo<MenuProps['items']>(() => {
      if (isLoading) {
        return [
          {
            key: 'loading',
            disabled: true,
            label: (
              <span className="flex items-center gap-2">
                <Spin size="small" />
                {t('approval.loading', { defaultValue: 'Checking...' })}
              </span>
            ),
          },
        ];
      }
      const states = allowedApprovalStates(approval);
      if (!states.length) {
        return [
          {
            key: 'none-allowed',
            disabled: true,
            label: t('approval.noRightsTooltip', {
              defaultValue: 'You cannot change the approval of this task',
            }),
          },
        ];
      }
      const stateItems: NonNullable<MenuProps['items']> = states.map(next => ({
        key: next,
        disabled: isSaving,
        label: <ApprovalTag state={next} t={t} />,
      }));
      const canMarkDone = !isDone && highestApproval(approval) !== null;
      if (!canMarkDone) return stateItems;
      const openSubtasks = approval?.subtasks_must_be_done ? approval.open_subtasks : 0;
      return [
        {
          key: MARK_DONE_KEY,
          disabled: isSaving || openSubtasks > 0,
          label:
            openSubtasks > 0 ? (
              <Tooltip
                title={t('doneGate.subtasksOpen', {
                  defaultValue: 'Finish all subtasks first ({{open}} of {{total}} still open)',
                  open: openSubtasks,
                  total: approval?.total_subtasks ?? openSubtasks,
                })}
              >
                <span>{t('approval.approveAndMarkDone', { defaultValue: 'Approve and mark done' })}</span>
              </Tooltip>
            ) : (
              <span className="font-medium">
                {t('approval.approveAndMarkDone', { defaultValue: 'Approve and mark done' })}
              </span>
            ),
        },
        { type: 'divider' as const },
        ...stateItems,
      ];
    }, [approval, isDone, isLoading, isSaving, t]);

    const handleMenuClick = useCallback<NonNullable<MenuProps['onClick']>>(
      ({ key, domEvent }) => {
        domEvent.stopPropagation();
        if (key === MARK_DONE_KEY) {
          // Keeps an existing approval; otherwise the server gives the highest one this user holds.
          void save(isApprovedState(approval?.approval_state) ? null : highestApproval(approval), true);
          return;
        }
        void save(key as TaskApprovalState, false);
      },
      [approval, save]
    );

    if (!canOpen) {
      return (
        <Tooltip
          title={t('approval.readOnlyTooltip', {
            defaultValue: 'Only a Team Lead, Head or manager can change the approval',
          })}
        >
          <span data-testid="task-approval-readonly" className="inline-flex max-w-full">
            <ApprovalTag state={state} t={t} />
          </span>
        </Tooltip>
      );
    }

    return (
      <Dropdown
        trigger={['click']}
        open={isOpen}
        onOpenChange={open => void handleOpenChange(open)}
        menu={{ items, onClick: handleMenuClick }}
      >
        <button
          type="button"
          data-testid="task-approval-trigger"
          aria-label={t('approval.changeAria', { defaultValue: 'Change approval' })}
          aria-haspopup="menu"
          aria-expanded={isOpen}
          onClick={event => event.stopPropagation()}
          className="inline-flex max-w-full cursor-pointer items-center border-0 bg-transparent p-0"
        >
          <ApprovalTag state={state} t={t} isInteractive />
        </button>
      </Dropdown>
    );
  }
);

TaskApprovalControl.displayName = 'TaskApprovalControl';

interface ApprovalTagProps {
  state: TaskApprovalState;
  t: TFunction<'task-permissions'>;
  isInteractive?: boolean;
}

/** The approval as a coloured tag (Ant Design preset colours, so it follows the theme). */
export const ApprovalTag: React.FC<ApprovalTagProps> = ({ state, t, isInteractive = false }) => (
  <Tag
    color={APPROVAL_TAG_COLORS[state]}
    className={`m-0 max-w-full truncate ${isInteractive ? 'cursor-pointer' : 'cursor-default'}`}
    data-approval-state={state}
  >
    {approvalStateLabel(state, t)}
  </Tag>
);

// Helper functions
export const approvalStateLabel = (state: TaskApprovalState, t: TFunction<'task-permissions'>): string => {
  switch (state) {
    case 'pending':
      return t('approval.states.pending', { defaultValue: 'Pending approval' });
    case 'team_lead_approved':
      return t('approval.states.team_lead_approved', { defaultValue: 'Team Lead approved' });
    case 'head_approved':
      return t('approval.states.head_approved', { defaultValue: 'Head approved' });
    case 'rejected':
      return t('approval.states.rejected', { defaultValue: 'Rejected' });
    default:
      return t('approval.states.none', { defaultValue: 'Not approved' });
  }
};

// Static content
const APPROVAL_TAG_COLORS: Record<TaskApprovalState, string> = {
  none: 'default',
  pending: 'gold',
  team_lead_approved: 'blue',
  head_approved: 'green',
  rejected: 'red',
};

export default TaskApprovalControl;
