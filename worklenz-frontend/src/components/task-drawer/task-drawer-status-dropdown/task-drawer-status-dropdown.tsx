import { updateBoardTaskStatus } from '@/features/board/board-slice';
import { setTaskStatus } from '@/features/task-drawer/task-drawer.slice';
import { updateTaskStatus } from '@/features/tasks/tasks.slice';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import useTabSearchParam from '@/hooks/useTabSearchParam';
import { isListTabKey } from '@/features/projects/singleProject/saved-views/saved-view-config';
import alertService from '@/services/alerts/alertService';
import { SocketEvents } from '@/shared/socket-events';
import { useSocket } from '@/socket/socketContext';
import { ITaskListStatusChangeResponse } from '@/types/tasks/task-list-status.types';
import { ITaskViewModel } from '@/types/tasks/task.types';
import { ITaskStatus } from '@/types/tasks/taskStatus.types';
import { checkTaskDependencyStatus } from '@/utils/check-task-dependency-status';
import { getContrastColor } from '@/utils/colorUtils';
import { Select } from '@/shared/antd-imports';
import { CSSProperties, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import './task-drawer-status-dropdown.css';
import { updateEnhancedKanbanTaskStatus } from '@/features/enhanced-kanban/enhanced-kanban.slice';
import { updateTask } from '@/features/task-management/task-management.slice';
import { store } from '@/app/store';
import { useMixpanelTracking } from '@/hooks/useMixpanelTracking';
import { evt_task_completed } from '@/shared/worklenz-analytics-events';
import useTaskDoneGate from '@/hooks/useTaskDoneGate';
import { taskApprovalApiService } from '@/api/tasks/task-approval.api.service';
import { applyTaskApproval } from '@/features/task-restrictions/apply-task-approval';
import logger from '@/utils/errorLogger';

const NO_STATUSES: ITaskStatus[] = [];

interface TaskDrawerStatusDropdownProps {
  statuses: ITaskStatus[];
  task: ITaskViewModel;
  teamId: string;
  disabled?: boolean;
}

const TaskDrawerStatusDropdown = ({ statuses, task, teamId, disabled = false }: TaskDrawerStatusDropdownProps) => {
  const { socket } = useSocket();
  const dispatch = useAppDispatch();
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const { tab } = useTabSearchParam();
  const { trackMixpanelEvent } = useMixpanelTracking();
  const { t: tPermissions } = useTranslation('task-permissions');

  const getTaskProgress = (taskId: string) => {
    socket?.emit(SocketEvents.GET_TASK_PROGRESS.toString(), taskId);
  };

  // Done gate: all subtasks done first, then the Team Lead / Head approval. Looked up when the menu opens.
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const storeStatuses = useAppSelector(state => state.taskStatusReducer?.status ?? NO_STATUSES);
  const isDoneStatus = useCallback(
    (statusId?: string) => {
      const status = statuses.find(item => item.id === statusId);
      return (
        status?.is_done === true ||
        storeStatuses.some(item => item.id === statusId && item.is_done === true)
      );
    },
    [statuses, storeStatuses]
  );
  const { gate: doneGate, isChecking: isCheckingDoneGate } = useTaskDoneGate({
    taskId: task.id,
    isSubtask: !!task.parent_task_id,
    isDone: isDoneStatus(task.status_id),
    approvalState: task.approval_state,
    subTasksCount: task.sub_tasks_count,
    active: isMenuOpen && !disabled,
  });
  const doneLockReason = isCheckingDoneGate
    ? tPermissions('doneGate.checking', { defaultValue: 'Checking...' })
    : doneGate.reason === 'subtasks'
      ? tPermissions('doneGate.subtasksOpen', {
          defaultValue: 'Finish all subtasks first ({{open}} of {{total}} still open)',
          open: doneGate.openSubtasks,
          total: doneGate.totalSubtasks,
        })
      : doneGate.reason === 'approval'
        ? tPermissions('doneGate.needsApproval', { defaultValue: 'Needs Team Lead or Head approval' })
        : undefined;
  const isDoneLocked = doneGate.blocked || isCheckingDoneGate;

  const handleStatusChange = async (statusId: string) => {
    if (!task.id || !statusId) return;

    const isDoneTarget = isDoneStatus(statusId) && statusId !== task.status_id;
    if (isDoneTarget && isDoneLocked) return;

    // Check dependencies BEFORE emitting the socket event
    if (task.status_id !== statusId) {
      const canContinue = await checkTaskDependencyStatus(task.id, statusId);
      if (!canContinue) {
        alertService.error(
          'Task is not completed',
          'Please complete the task dependencies before proceeding'
        );
        return;
      }
    }

    // "Approve and mark done": an authorised approver approves and completes in one step; the server
    // moves the task and broadcasts the status change to the project.
    if (isDoneTarget && doneGate.approveAndComplete) {
      try {
        const response = await taskApprovalApiService.setApproval(task.id, {
          mark_done: true,
          status_id: statusId,
        });
        if (response.done && response.body?.approval) {
          dispatch(applyTaskApproval(task.id, response.body.approval.approval_state));
          if (response.body.completed) {
            dispatch(setTaskStatus({ id: task.id, status_id: statusId } as ITaskListStatusChangeResponse));
            socket?.emit(SocketEvents.GET_TASK_PROGRESS.toString(), task.id);
          }
        }
      } catch (error) {
        logger.error('Approve and mark done failed', error);
      }
      return;
    }

    socket?.emit(
      SocketEvents.TASK_STATUS_CHANGE.toString(),
      JSON.stringify({
        task_id: task.id,
        status_id: statusId,
        parent_task: task.parent_task_id || null,
        team_id: teamId,
      })
    );

    // Update task drawer state and emit progress request
    // The global useTaskSocketHandlers will handle updating all slices
    socket?.once(
      SocketEvents.TASK_STATUS_CHANGE.toString(),
      (data: ITaskListStatusChangeResponse) => {
        // The done gate refused the change (open subtasks, or no approval): nothing to apply.
        if (data?.done_blocked) return;
        dispatch(setTaskStatus(data));
        // Track task completion if status changed to done category
        if (data.statusCategory?.is_done) {
          trackMixpanelEvent(evt_task_completed, {
            task_id: task.id,
            project_id: task.project_id,
            status_id: data.status_id,
          });
        }
        // Update task-management slice for task-list-v2
        const currentTask = store.getState().taskManagement.entities[task.id];
        if (currentTask) {
          dispatch(
            updateTask({
              ...currentTask,
              status: data.status_id || currentTask.status,
              progress:
                typeof data.complete_ratio === 'number'
                  ? data.complete_ratio
                  : currentTask.progress,
              complete_ratio: data.complete_ratio,
              updatedAt: new Date().toISOString(),
            })
          );
        }

        // Update old tasks slice
        if (isListTabKey(tab)) {
          dispatch(updateTaskStatus(data));
        }

        // Update enhanced kanban slice
        if (tab === 'board') {
          dispatch(updateEnhancedKanbanTaskStatus(data));
        }

        socket?.emit(SocketEvents.GET_TASK_PROGRESS.toString(), task.id);
        if (data.parent_task) getTaskProgress(data.parent_task);
      }
    );
  };

  const options = useMemo(
    () =>
      statuses.map(status => {
        const isGatedDone = isDoneStatus(status.id) && status.id !== task.status_id;
        const isLocked = isGatedDone && isDoneLocked;
        return {
          value: status.id,
          label: status.name,
          disabled: isLocked,
          title: isLocked ? doneLockReason : undefined,
          hint: isLocked
            ? doneLockReason
            : isGatedDone && doneGate.approveAndComplete
              ? tPermissions('approval.approveAndMarkDone', { defaultValue: 'Approve and mark done' })
              : undefined,
        };
      }),
    [statuses, isDoneStatus, isDoneLocked, doneLockReason, doneGate.approveAndComplete, task.status_id, tPermissions]
  );

  const selectedStatus = useMemo(
    () => statuses.find(status => status.id === task.status_id),
    [statuses, task.status_id]
  );

  const resolvedStatusBackground = useMemo(() => {
    const statusColor =
      themeMode === 'dark'
        ? selectedStatus?.color_code_dark ||
        selectedStatus?.color_code ||
        task.status_color_dark ||
        task.status_color
        : selectedStatus?.color_code || task.status_color || task.status_color_dark;

    return statusColor || (themeMode === 'dark' ? '#4b5563' : '#9ca3af');
  }, [
    selectedStatus?.color_code,
    selectedStatus?.color_code_dark,
    task.status_color,
    task.status_color_dark,
    themeMode,
  ]);
  const resolvedStatusTextColor = getContrastColor(
    resolvedStatusBackground,
    themeMode === 'dark' ? '#1f1f1f' : '#ffffff'
  );

  return (
    <>
      {task.status_id && (
        <Select
          className="task-drawer-status-select"
          variant="borderless"
          value={task.status_id}
          onChange={handleStatusChange}
          onOpenChange={setIsMenuOpen}
          optionRender={option => (
            <span data-done-locked={option.data.disabled ? 'true' : undefined}>
              <span className="block truncate">{option.data.label}</span>
              {option.data.hint && (
                <span className="block whitespace-normal text-[11px] leading-snug opacity-70">
                  {option.data.hint}
                </span>
              )}
            </span>
          )}
          disabled={disabled}
          dropdownStyle={{ borderRadius: 8, minWidth: 150, maxWidth: 200 }}
          popupMatchSelectWidth={false}
          style={
            {
              width: 'fit-content',
              minWidth: 90,
              maxWidth: 160,
              backgroundColor: resolvedStatusBackground,
              borderRadius: 16,
              '--task-drawer-status-bg': resolvedStatusBackground,
              '--task-drawer-status-fg': resolvedStatusTextColor,
              opacity: disabled ? 0.6 : 1,
              cursor: disabled ? 'not-allowed' : 'pointer',
            } as CSSProperties
          }
          labelRender={status => {
            return (
              <span
                title={String(status.label ?? '')}
                style={{
                  display: 'block',
                  width: '100%',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  fontSize: 13,
                  color: resolvedStatusTextColor,
                }}
              >
                {status.label}
              </span>
            );
          }}
          options={options}
        />
      )}
    </>
  );
};

export default TaskDrawerStatusDropdown;
