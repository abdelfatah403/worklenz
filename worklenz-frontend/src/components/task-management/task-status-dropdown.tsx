import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useSocket } from '@/socket/socketContext';
import { SocketEvents } from '@/shared/socket-events';
import { Task } from '@/types/task-management.types';
import {
  updateTask,
} from '@/features/task-management/task-management.slice';
import { checkTaskDependencyStatus } from '@/utils/check-task-dependency-status';
import { getContrastColor } from '@/utils/colorUtils';
import alertService from '@/services/alerts/alertService';
import useTaskDoneGate from '@/hooks/useTaskDoneGate';
import { taskApprovalApiService } from '@/api/tasks/task-approval.api.service';
import { applyTaskApproval } from '@/features/task-restrictions/apply-task-approval';
import logger from '@/utils/errorLogger';

interface TaskStatusDropdownProps {
  task: Task;
  projectId: string;
  isDarkMode?: boolean;
  disabled?: boolean;
  /** `inline` renders a status dot and text instead of a filled pill (software Backlog). */
  variant?: 'pill' | 'inline';
}

const TaskStatusDropdown: React.FC<TaskStatusDropdownProps> = ({
  task,
  projectId,
  isDarkMode = false,
  disabled = false,
  variant = 'pill',
}) => {
  const { t } = useTranslation('task-list-table');
  const { t: tPermissions } = useTranslation('task-permissions');
  const dispatch = useAppDispatch();
  const { socket, connected } = useSocket();
  const [isOpen, setIsOpen] = useState(false);
  const [dropdownPosition, setDropdownPosition] = useState({ top: 0, left: 0 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const statusList = useAppSelector(state => state.taskStatusReducer.status);

  // Default status colors for common statuses (fallback when backend doesn't provide colors)
  const defaultStatusColors: Record<string, string> = {
    todo: '#6b7280', // gray-500
    'to do': '#6b7280',
    to_do: '#6b7280',
    doing: '#3b82f6', // blue-500
    'in progress': '#3b82f6',
    'working on it': '#3b82f6',
    in_progress: '#3b82f6',
    done: '#10b981', // emerald-500
  };

  // Find current status details
  const currentStatus = useMemo(() => {
    const normalize = (val: string) => (val || '').toLowerCase().replace(/\s|_/g, '');

    // 1) Try to match by id or exact/normalized name
    const byIdOrName = statusList.find(status => {
      const taskStatus = task.status || '';
      return (
        status.id === taskStatus ||
        status.name?.toLowerCase() === taskStatus.toLowerCase() ||
        normalize(status.name || '') === normalize(taskStatus)
      );
    });
    if (byIdOrName) return byIdOrName;

    // 2) Fallback: task.status might be a category string: 'todo' | 'doing' | 'done'
    const normalized = normalize(task.status || '');
    if (['todo', 'doing', 'done'].includes(normalized)) {
      // Look for common names like "To Do", "Doing", "Done" via normalization
      const byNormalizedName = statusList.find(s => normalize(s.name || '') === normalized);
      if (byNormalizedName) return byNormalizedName;

      // The doing status is not necessarily called "Doing" (the default is "Working on it"):
      // fall back to the first status of that category.
      const byCategory = statusList.find(s => normalize(s.category_name || '') === normalized);
      if (byCategory) return byCategory;
    }

    return undefined;
  }, [statusList, task.status]);

  // Done gate: all subtasks done first, then the Team Lead / Head approval. Looked up when the menu opens.
  const { gate: doneGate, isChecking: isCheckingDoneGate } = useTaskDoneGate({
    taskId: task.id,
    isSubtask: !!task.parent_task_id,
    isDone: currentStatus?.is_done === true,
    approvalState: task.approval_state,
    subTasksCount: task.sub_tasks_count,
    active: isOpen && !disabled,
  });

  // Handle status change
  const handleStatusChange = useCallback(
    async (statusId: string, statusName: string) => {
      if (!task.id || !statusId || !connected) return;

      const isDoneTarget = statusList.find(status => status.id === statusId)?.is_done === true;
      if (isDoneTarget && (doneGate.blocked || isCheckingDoneGate)) return;

      // Check dependencies BEFORE making any changes
      if (task.status !== statusId) {
        const canContinue = await checkTaskDependencyStatus(task.id, statusId);
        if (!canContinue) {
          alertService.error(
            t('errors.taskNotCompleted', { defaultValue: 'Task is not completed' }),
            t('errors.completeTaskDependencies', {
              defaultValue: 'Please complete the task dependencies before proceeding',
            })
          );
          setIsOpen(false);
          return;
        }
      }

      // "Approve and mark done": an authorised approver approves and completes in one step. The
      // server moves the task and broadcasts the status change.
      if (isDoneTarget && doneGate.approveAndComplete) {
        setIsOpen(false);
        try {
          const response = await taskApprovalApiService.setApproval(task.id, {
            mark_done: true,
            status_id: statusId,
          });
          if (response.done && response.body?.approval) {
            dispatch(applyTaskApproval(task.id, response.body.approval.approval_state));
            if (response.body.completed) {
              dispatch(updateTask({ ...task, status: statusId, approval_state: response.body.approval.approval_state, updatedAt: new Date().toISOString() }));
            }
          }
        } catch (error) {
          logger.error('Approve and mark done failed', error);
        }
        return;
      }

      // Optimistic update: immediately update the task status in Redux for instant feedback
      const updatedTask = {
        ...task,
        status: statusId,
        updatedAt: new Date().toISOString(),
      };
      dispatch(updateTask(updatedTask));

      // Emit socket event for server-side update and real-time sync
      socket?.emit(
        SocketEvents.TASK_STATUS_CHANGE.toString(),
        JSON.stringify({
          task_id: task.id,
          status_id: statusId,
          parent_task: task.parent_task_id || null,
          team_id: projectId,
        })
      );
      setIsOpen(false);
    },
    [task, connected, socket, projectId, dispatch, t, statusList, doneGate, isCheckingDoneGate]
  );

  // Calculate dropdown position and handle outside clicks
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (buttonRef.current && buttonRef.current.contains(event.target as Node)) {
        return; // Don't close if clicking the button
      }
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    if (isOpen && buttonRef.current) {
      // Calculate position with better handling of scrollable containers
      const rect = buttonRef.current.getBoundingClientRect();
      const viewportHeight = window.innerHeight;
      const dropdownHeight = 200; // Estimated dropdown height

      // Check if dropdown would go below viewport
      const spaceBelow = viewportHeight - rect.bottom;
      const shouldShowAbove = spaceBelow < dropdownHeight && rect.top > dropdownHeight;

      setDropdownPosition({
        top: shouldShowAbove ? rect.top - dropdownHeight - 4 : rect.bottom + 4,
        left: rect.left,
      });

      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  // Get status color - enhanced dark mode support
  const getStatusColor = useCallback(
    (status: any) => {
      const normalizedName = (status?.name || '').toString().trim().toLowerCase();
      const fallback = defaultStatusColors[normalizedName];
      if (isDarkMode) {
        return status?.color_code_dark || status?.color_code || fallback || '#4b5563';
      }
      return status?.color_code || fallback || '#6b7280';
    },
    [isDarkMode]
  );

  // Status display name - format status names by replacing underscores with spaces
  const getStatusDisplayName = useCallback((status: string) => {
    return status
      .replace(/_/g, ' ') // Replace underscores with spaces
      .replace(/\b\w/g, char => char.toUpperCase()); // Capitalize first letter of each word
  }, []);

  // Format status name for display
  const formatStatusName = useCallback((name: string) => {
    if (!name) return name;
    return name.replace(/_/g, ' '); // Replace underscores with spaces
  }, []);

  if (!task.status) return null;

  const statusColor = currentStatus
    ? getStatusColor(currentStatus)
    : getStatusColor({ name: typeof task.status === 'string' ? task.status : '' });
  const statusTextColor = getContrastColor(statusColor);
  const isInline = variant === 'inline';

  return (
    <>
      {/* Status Button - Rounded Pill Design */}
      <button
        ref={buttonRef}
        onClick={e => {
          if (disabled) return;
          e.preventDefault();
          e.stopPropagation();
          setIsOpen(!isOpen);
        }}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        className={
          isInline
            ? `inline-flex items-center gap-1.5 h-[30px] px-2 rounded-md text-xs font-medium max-w-full
               whitespace-nowrap bg-transparent border border-transparent transition-colors duration-150
               text-gray-800 dark:text-gray-100 hover:border-gray-300 dark:hover:border-gray-600
               focus-visible:outline focus-visible:outline-2
               ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`
            : `
          inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-medium
          transition-all duration-200 hover:opacity-80 border-0 min-w-[70px] max-w-full justify-center
          whitespace-nowrap
          ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}
        `
        }
        style={isInline ? undefined : { backgroundColor: statusColor, color: statusTextColor }}
      >
        {isInline && (
          <span
            aria-hidden="true"
            className="inline-block w-2 h-2 rounded-full flex-none"
            style={{ backgroundColor: statusColor }}
          />
        )}
        <span className="truncate">
          {currentStatus
            ? formatStatusName(currentStatus.name || '')
            : getStatusDisplayName(task.status)}
        </span>
        {!isInline && (
          <svg
            className={`w-3 h-3 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        )}
      </button>

      {/* Dropdown Menu - Redesigned */}
      {isOpen && !disabled &&
        createPortal(
          <div
            ref={dropdownRef}
            className={`
            fixed min-w-[160px] max-w-[220px] 
            rounded border backdrop-blur-xs z-9999
            ${
              isDarkMode
                ? 'bg-gray-900/95 border-gray-600 shadow-2xl shadow-black/50'
                : 'bg-white/95 border-gray-200 shadow-2xl shadow-gray-500/20'
            }
          `}
            style={{
              top: dropdownPosition.top,
              left: dropdownPosition.left,
              zIndex: 9999,
              animation: 'fadeInScale 0.15s ease-out',
            }}
          >
            {/* Status Options */}
            <div className="py-1 max-h-64 overflow-y-auto">
              {statusList.map((status, index) => {
                const isSelected =
                  status.name?.toLowerCase() === task.status?.toLowerCase() ||
                  status.id === task.status;

                // Done gate: the done statuses are disabled until the subtasks are done and the
                // task is approved (an approver gets "Approve and mark done" instead).
                const isGatedDone = status.is_done === true && !isSelected;
                const isDoneLocked = isGatedDone && (doneGate.blocked || isCheckingDoneGate);
                const doneLockReason = !isDoneLocked
                  ? undefined
                  : isCheckingDoneGate
                    ? tPermissions('doneGate.checking', { defaultValue: 'Checking...' })
                    : doneGate.reason === 'subtasks'
                      ? tPermissions('doneGate.subtasksOpen', {
                          defaultValue: 'Finish all subtasks first ({{open}} of {{total}} still open)',
                          open: doneGate.openSubtasks,
                          total: doneGate.totalSubtasks,
                        })
                      : tPermissions('doneGate.needsApproval', {
                          defaultValue: 'Needs Team Lead or Head approval',
                        });
                const offersApproveAndDone = isGatedDone && !isDoneLocked && doneGate.approveAndComplete;

                return (
                  <button
                    key={status.id}
                    onClick={() => handleStatusChange(status.id!, status.name!)}
                    disabled={isDoneLocked}
                    aria-disabled={isDoneLocked}
                    title={doneLockReason}
                    data-done-locked={isDoneLocked ? 'true' : undefined}
                    className={`
                    ${isDoneLocked ? 'opacity-50 cursor-not-allowed' : ''}
                    w-full px-3 py-2.5 text-left text-xs font-medium flex items-center gap-3
                    transition-all duration-150 hover:scale-[1.02] active:scale-[0.98]
                    ${
                      isDarkMode
                        ? 'hover:bg-gray-700/80 text-gray-100'
                        : 'hover:bg-gray-50/70 text-gray-900'
                    }
                    ${
                      isSelected
                        ? isDarkMode
                          ? 'bg-gray-700/60 ring-1 ring-blue-400/40'
                          : 'bg-blue-50/50 ring-1 ring-blue-200'
                        : ''
                    }
                  `}
                    style={{
                      animationDelay: `${index * 30}ms`,
                      animation: 'slideInFromLeft 0.2s ease-out forwards',
                    }}
                  >
                    {/* Status Color Indicator */}
                    <div
                      className={`w-3 h-3 rounded-full shadow-sm border-2 ${
                        isDarkMode ? 'border-gray-800/30' : 'border-white/20'
                      }`}
                      style={{ backgroundColor: getStatusColor(status) }}
                    />

                    {/* Status Name */}
                    <span className="flex-1 min-w-0">
                      <span className="block truncate">{formatStatusName(status.name || '')}</span>
                      {doneLockReason && (
                        <span
                          className={`block whitespace-normal text-[11px] font-normal leading-snug ${
                            isDarkMode ? 'text-gray-400' : 'text-gray-500'
                          }`}
                        >
                          {doneLockReason}
                        </span>
                      )}
                      {offersApproveAndDone && (
                        <span
                          className={`block whitespace-normal text-[11px] font-normal leading-snug ${
                            isDarkMode ? 'text-blue-300' : 'text-blue-600'
                          }`}
                        >
                          {tPermissions('approval.approveAndMarkDone', {
                            defaultValue: 'Approve and mark done',
                          })}
                        </span>
                      )}
                    </span>

                    {/* Current Status Badge */}
                    {isSelected && (
                      <div className="flex items-center gap-1">
                        <div
                          className={`w-1.5 h-1.5 rounded-full ${isDarkMode ? 'bg-blue-400' : 'bg-blue-500'}`}
                        />
                        <span
                          className={`text-xs font-medium ${isDarkMode ? 'text-blue-300' : 'text-blue-600'}`}
                        >
                          Current
                        </span>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body
        )}

      {/* CSS Animations - Injected as style tag */}
      {isOpen &&
        createPortal(
          <style>
            {`
            @keyframes fadeInScale {
              from {
                opacity: 0;
                transform: scale(0.95) translateY(-5px);
              }
              to {
                opacity: 1;
                transform: scale(1) translateY(0);
              }
            }
            
            @keyframes slideInFromLeft {
              from {
                opacity: 0;
                transform: translateX(-10px);
              }
              to {
                opacity: 1;
                transform: translateX(0);
              }
            }
          `}
          </style>,
          document.head
        )}
    </>
  );
};

export default TaskStatusDropdown;
