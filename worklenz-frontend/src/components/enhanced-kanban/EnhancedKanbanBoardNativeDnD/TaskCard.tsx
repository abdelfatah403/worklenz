import { textDirection } from '@/utils/text-direction';
import React, { memo, useCallback, useState, useRef, useEffect } from 'react';
import { useSelector } from 'react-redux';
import { RootState } from '@/app/store';
import { IProjectTask } from '@/types/project/projectTasksViewModel.types';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { setSelectedTaskId, setShowTaskDrawer, setLastDeletedTaskId } from '@/features/task-drawer/task-drawer.slice';
import { roadmapApi } from '@/pages/projects/projectView/gantt/services/roadmap-api.service';
import { useTranslation } from 'react-i18next';
import { SubtaskParentBreadcrumb } from '@/components/task-list-common/subtask-parent-breadcrumb/subtask-parent-breadcrumb';
import AvatarGroup from '@/components/AvatarGroup';
import LazyAssigneeSelectorWrapper from '@/components/task-management/lazy-assignee-selector';
import { format } from 'date-fns';
import logger from '@/utils/errorLogger';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { createPortal } from 'react-dom';

import { useSocket } from '@/socket/socketContext';
import { SocketEvents } from '@/shared/socket-events';
import { getUserSession } from '@/utils/session-helper';
import {
  IGroupBy,
  toggleTaskExpansion,
  fetchBoardSubTasks,
  deleteTask as deleteKanbanTask,
  updateEnhancedKanbanSubtask,
  updateEnhancedKanbanTaskAssignees,
} from '@/features/enhanced-kanban/enhanced-kanban.slice';
import {
  Archive,
  CalendarDays,
  ChevronDown,
  CornerDownRight,
  Flag,
  MessageCircle,
  MoreHorizontal,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { useAppSelector } from '@/hooks/useAppSelector';
import { findTaskStatus } from '@/hooks/useTaskStatusChange';
import StatusCircle from '@/components/task-list-v2/phone/StatusCircle';
import { softChipStyle } from '@/utils/soft-chip';
import BoardCardDetails, { BoardCardDate, getCardDeadline, isCardDone } from './BoardCardDetails';
import {
  Modal,
  Tooltip,
  dayjs,
  theme,
} from '@/shared/antd-imports';
import { isSoftwareProjectType } from '@/lib/project/software-project';
import { formatStoryPoints } from '@/lib/project/story-points';
import { IssueTypeBadge } from '@/components/projects/software/issue-type-badge';
import { tasksApiService } from '@/api/tasks/tasks.api.service';
import { usePastTaskDateGuard } from '@/components/task-deadline/usePastTaskDateGuard';
import { getDeadlineState, isPastTaskDay } from '@/utils/task-date-rules';
import { taskListBulkActionsApiService } from '@/api/tasks/task-list-bulk-actions.api.service';
import useTaskFieldPermissions from '@/hooks/useTaskFieldPermissions';

// Simple Portal component
const Portal: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const portalRoot = document.getElementById('portal-root') || document.body;
  return createPortal(children, portalRoot);
};

interface TaskCardProps {
  task: IProjectTask;
  onTaskDragStart: (e: React.DragEvent, taskId: string, groupId: string) => void;
  onTaskDragOver: (e: React.DragEvent, groupId: string, taskIdx: number) => void;
  onTaskDrop: (e: React.DragEvent, groupId: string, taskIdx: number) => void;
  groupId: string;
  idx: number;
  onDragEnd: (e: React.DragEvent) => void; // <-- add this
  canCreateTask: boolean;
}

/** Mockup-style estimate pill; shows "–" for unestimated issues. */
const StoryPointsBadge = ({ storyPoints }: { storyPoints?: number | null }) => {
  const { t } = useTranslation('kanban-board');
  const { token } = theme.useToken();
  const hasEstimate = typeof storyPoints === 'number';
  const label = hasEstimate
    ? t('storyPointsTooltip', {
        defaultValue: '{{count}} story points',
        count: storyPoints,
      })
    : t('noEstimateTooltip', { defaultValue: 'No estimate' });

  return (
    <Tooltip title={label}>
      <span
        aria-label={label}
        className="mr-1.5 inline-grid h-[20px] min-w-[22px] place-items-center rounded-md px-1.5 text-[11px] font-bold"
        style={{ background: token.colorFillSecondary, color: token.colorTextSecondary }}
      >
        {hasEstimate ? formatStoryPoints(storyPoints) : '–'}
      </span>
    </Tooltip>
  );
};

function getDaysInMonth(year: number, month: number) {
  return new Date(year, month + 1, 0).getDate();
}

function getFirstDayOfWeek(year: number, month: number) {
  return new Date(year, month, 1).getDay();
}

const TaskCard: React.FC<TaskCardProps> = memo(
  ({
    task,
    onTaskDragStart,
    onTaskDragOver,
    onTaskDrop,
    groupId,
    idx,
    onDragEnd, // <-- add this
    canCreateTask,
  }) => {
    const { socket } = useSocket();
    const themeMode = useSelector((state: RootState) => state.themeReducer.mode);
    const { projectId } = useSelector((state: RootState) => state.projectReducer);
    const isSoftwareProject = useSelector((state: RootState) =>
      isSoftwareProjectType(state.projectReducer.project?.project_type)
    );
    const archived = useSelector((state: RootState) => state.enhancedKanbanReducer.archived);
    const dispatch = useAppDispatch();
    const { t } = useTranslation('kanban-board');
    // Members cannot change dates or assignees (server-enforced): no edit affordance on the card.
    const { t: tPermissions } = useTranslation('task-permissions');
    const { canEditRestrictedFields } = useTaskFieldPermissions();
    const isFieldLocked = !canEditRestrictedFields;
    const canEditTaskFields = canCreateTask && canEditRestrictedFields;
    const fieldLockedTooltip = isFieldLocked
      ? tPermissions('fieldLockedTooltip', { defaultValue: 'Only team leads and managers can change this' })
      : undefined;

    const { rejectPastDate } = usePastTaskDateGuard();
    // A finished task's deadline is shown muted, never as overdue.
    const isDeadlineDone = isCardDone(task);

    const [showDatePicker, setShowDatePicker] = useState(false);
    const [selectedDate, setSelectedDate] = useState<Date | null>(() => {
      if (!task.end_date) return null;
      // Parse as local date to avoid timezone issues
      const datePart = task.end_date.includes('T') ? task.end_date.split('T')[0] : task.end_date;
      const [year, month, day] = datePart.split('-').map(Number);
      return new Date(year, month - 1, day);
    });
    const [isUpdating, setIsUpdating] = useState(false);
    const datePickerRef = useRef<HTMLDivElement>(null);
    const dateButtonRef = useRef<HTMLDivElement>(null);
    const [dropdownPosition, setDropdownPosition] = useState<{ top: number; left: number } | null>(
      null
    );
    const [calendarMonth, setCalendarMonth] = useState(() => {
      const d = selectedDate || new Date();
      return new Date(d.getFullYear(), d.getMonth(), 1);
    });
    const [contextMenu, setContextMenu] = useState<{ visible: boolean; x: number; y: number }>({
      visible: false,
      x: 0,
      y: 0,
    });
    const contextMenuRef = useRef<HTMLDivElement>(null);
    const [selectedTask, setSelectedTask] = useState<IProjectTask | null>(null);

    useEffect(() => {
      if (!task.end_date) {
        setSelectedDate(null);
        return;
      }
      // Parse as local date to avoid timezone issues
      const datePart = task.end_date.includes('T') ? task.end_date.split('T')[0] : task.end_date;
      const [year, month, day] = datePart.split('-').map(Number);
      setSelectedDate(new Date(year, month - 1, day));
    }, [task.end_date]);

    // Close date picker when clicking outside
    useEffect(() => {
      const handleClickOutside = (event: MouseEvent) => {
        if (datePickerRef.current && !datePickerRef.current.contains(event.target as Node)) {
          setShowDatePicker(false);
        }
      };

      if (showDatePicker) {
        document.addEventListener('mousedown', handleClickOutside);
      }

      return () => {
        document.removeEventListener('mousedown', handleClickOutside);
      };
    }, [showDatePicker]);

    useEffect(() => {
      if (showDatePicker && dateButtonRef.current) {
        const rect = dateButtonRef.current.getBoundingClientRect();
        setDropdownPosition({
          top: rect.bottom + window.scrollY,
          left: rect.left + window.scrollX,
        });
      }
    }, [showDatePicker]);

    // Hide context menu on click elsewhere
    useEffect(() => {
      const handleClick = (e: MouseEvent) => {
        if (contextMenuRef.current && !contextMenuRef.current.contains(e.target as Node)) {
          setContextMenu({ ...contextMenu, visible: false });
        }
      };
      if (contextMenu.visible) {
        document.addEventListener('mousedown', handleClick);
      }
      return () => {
        document.removeEventListener('mousedown', handleClick);
      };
    }, [contextMenu]);

    const handleCardClick = useCallback(
      (e: React.MouseEvent, id: string) => {
        e.stopPropagation();
        dispatch(setSelectedTaskId(id));
        dispatch(setShowTaskDrawer(true));
      },
      [dispatch]
    );

    const handleDateClick = useCallback((e: React.MouseEvent) => {
      e.stopPropagation();
      setShowDatePicker(true);
    }, []);

    const handleDateChange = useCallback(
      (date: Date | null) => {
        if (!task.id || !projectId) return;
        // A new deadline in the past is never sent (the server refuses it too). Clearing is allowed.
        if (rejectPastDate(date, selectedDate)) return;
        setIsUpdating(true);
        try {
          setSelectedDate(date);
          socket?.emit(
            SocketEvents.TASK_END_DATE_CHANGE.toString(),
            JSON.stringify({
              task_id: task.id,
              end_date: date ? format(date, 'yyyy-MM-dd') : null,
              parent_task: task.parent_task_id,
              time_zone: getUserSession()?.timezone_name
                ? getUserSession()?.timezone_name
                : Intl.DateTimeFormat().resolvedOptions().timeZone,
            })
          );
        } catch (error) {
          logger.error('Failed to update deadline:', error);
        } finally {
          setIsUpdating(false);
          setShowDatePicker(false);
        }
      },
      [task.id, projectId, socket, rejectPastDate, selectedDate]
    );

    const handleClearDate = useCallback(() => {
      handleDateChange(null);
    }, [handleDateChange]);

    const handleToday = useCallback(() => {
      handleDateChange(new Date());
    }, [handleDateChange]);

    const handleTomorrow = useCallback(() => {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      handleDateChange(tomorrow);
    }, [handleDateChange]);

    const handleNextWeek = useCallback(() => {
      const nextWeek = new Date();
      nextWeek.setDate(nextWeek.getDate() + 7);
      handleDateChange(nextWeek);
    }, [handleDateChange]);

    const handleSubTaskExpand = useCallback(() => {
      if (task && task.id && projectId) {
        if (
          task.sub_tasks &&
          task.sub_tasks.length > 0 &&
          task.sub_tasks_count &&
          task.sub_tasks_count > 0
        ) {
          dispatch(toggleTaskExpansion(task.id));
        } else if (task.sub_tasks_count && task.sub_tasks_count > 0) {
          dispatch(toggleTaskExpansion(task.id));
          dispatch(
            fetchBoardSubTasks({
              taskId: task.id,
              projectId,
              parentTaskIdForQuery: task.parent_task_container_id || task.id,
            })
          );
        } else {
          dispatch(toggleTaskExpansion(task.id));
        }
      }
    }, [task, projectId, dispatch]);

    const handleSubtaskButtonClick = useCallback(
      (e: React.MouseEvent) => {
        e.stopPropagation();
        handleSubTaskExpand();
      },
      [handleSubTaskExpand]
    );

    // Delete logic (similar to task-drawer-header)
    const handleDeleteTask = async (task: IProjectTask | null) => {
      if (!task || !task.id) return;
      Modal.confirm({
        title: t('deleteTaskTitle'),
        content: t('deleteTaskContent'),
        okText: t('deleteTaskConfirm'),
        okType: 'danger',
        cancelText: t('deleteTaskCancel'),
        centered: true,
        onOk: async () => {
          if (!task.id) return;
          const res = await tasksApiService.deleteTask(task.id);
          if (res.done) {
            dispatch(setLastDeletedTaskId(task.id));
            dispatch(setSelectedTaskId(null));
            if (task.is_sub_task) {
              dispatch(
                updateEnhancedKanbanSubtask({
                  sectionId: '',
                  subtask: {
                    id: task.id,
                    parent_task_id: task.parent_task_container_id || task.parent_task_id || '',
                    manual_progress: false,
                  },
                  mode: 'delete',
                })
              );
            } else {
              dispatch(deleteKanbanTask(task.id));
            }
            dispatch(setShowTaskDrawer(false));
            dispatch(roadmapApi.util.invalidateTags(['RoadmapTasks', 'ProjectPhases']));
            if (task.parent_task_id) {
              socket?.emit(SocketEvents.GET_TASK_PROGRESS.toString(), task.parent_task_id);
            }
          }
          setContextMenu({ visible: false, x: 0, y: 0 });
          setSelectedTask(null);
        },
        onCancel: () => {
          setContextMenu({ visible: false, x: 0, y: 0 });
          setSelectedTask(null);
        },
      });
    };

    // Archive/Unarchive logic
    const handleArchiveTask = async (task: IProjectTask | null) => {
      if (!task || !task.id || !projectId) return;
      if (task.is_parent_container) return;
      try {
        const body = {
          tasks: [task.id],
          project_id: projectId,
        };

        // Pass archived state to API - when archived=true, it will unarchive
        const res = await taskListBulkActionsApiService.archiveTasks(body, archived);
        if (res.done) {
          // Remove task from current view (it will appear in the other view when user toggles filter)
          if (task.is_sub_task) {
              dispatch(
                updateEnhancedKanbanSubtask({
                  sectionId: '',
                  subtask: {
                    id: task.id,
                    parent_task_id: task.parent_task_container_id || task.parent_task_id || '',
                    manual_progress: false,
                  },
                  mode: 'delete',
                })
            );
          } else {
            dispatch(deleteKanbanTask(task.id));
          }

          // No need to refetch - task is just removed from current view
          // It will appear when user toggles the "Show Archived" filter
        }
      } catch (error) {
        logger.error('Error archiving task:', error);
      } finally {
        setContextMenu({ visible: false, x: 0, y: 0 });
        setSelectedTask(null);
      }
    };

    // Assign to me logic
    const handleAssignToMe = async (task: IProjectTask | null) => {
      if (!task || !task.id || !projectId) return;

      try {
        const body = {
          tasks: [task.id],
          project_id: projectId,
        };

        const res = await taskListBulkActionsApiService.assignToMe(body);
        if (res.done && res.body) {
          // Update the task locally with the new assignees from the API response
          dispatch(updateEnhancedKanbanTaskAssignees(res.body));
        }
      } catch (error) {
        logger.error('Error assigning to me:', error);
      } finally {
        setContextMenu({ visible: false, x: 0, y: 0 });
        setSelectedTask(null);
      }
    };

    // Calendar rendering helpers
    const year = calendarMonth.getFullYear();
    const month = calendarMonth.getMonth();
    const daysInMonth = getDaysInMonth(year, month);
    const firstDayOfWeek = (getFirstDayOfWeek(year, month) + 6) % 7; // Make Monday first
    const today = new Date();

    const weeks: (Date | null)[][] = [];
    let week: (Date | null)[] = Array(firstDayOfWeek).fill(null);
    for (let day = 1; day <= daysInMonth; day++) {
      week.push(new Date(year, month, day));
      if (week.length === 7) {
        weeks.push(week);
        week = [];
      }
    }
    if (week.length > 0) {
      while (week.length < 7) week.push(null);
      weeks.push(week);
    }
    const [isDragged, setIsDragged] = useState(false);
    const isDarkMode = themeMode === 'dark';

    const openContextMenu = (target: IProjectTask, x: number, y: number) => {
      setSelectedTask(target);
      setContextMenu({
        visible: true,
        x: Math.max(8, Math.min(x, window.innerWidth - CONTEXT_MENU_WIDTH - 8)),
        y: Math.min(y, window.innerHeight - CONTEXT_MENU_HEIGHT - 8),
      });
    };

    const statusList = useAppSelector(state => state.taskStatusReducer.status);
    return (
      <>
        {/* Context menu for archive and delete */}
        {contextMenu.visible &&
          createPortal(
            <div
              ref={contextMenuRef}
              className="kb-menu"
              style={{ top: contextMenu.y, left: contextMenu.x }}
            >
              <button type="button" onClick={() => handleAssignToMe(selectedTask || null)}>
                <UserPlus size={16} aria-hidden />
                {t('assignToMe', 'Assign to me')}
              </button>
              <button
                type="button"
                disabled={!canCreateTask}
                onClick={() => handleArchiveTask(selectedTask || null)}
              >
                <Archive size={16} aria-hidden />
                {archived
                  ? t('unarchive', { defaultValue: 'Unarchive' })
                  : t('archive', { defaultValue: 'Archive' })}
              </button>
              <button
                type="button"
                className="is-danger"
                disabled={!canCreateTask}
                onClick={() => handleDeleteTask(selectedTask || null)}
              >
                <Trash2 size={16} aria-hidden />
                {t('delete')}
              </button>
            </div>,
            document.body
          )}
        <div
          className={`enhanced-kanban-task-card${isDeadlineDone ? ' is-done' : ''}${isDragged ? ' is-dragged' : ''}`}
        >
          <div
            className="kb-card__main"
            draggable
            onDragStart={e => {
              onTaskDragStart(e, task.id!, groupId);
              // After the browser has taken its picture of the card
              setTimeout(() => setIsDragged(true), 0);
            }}
            onDragOver={e => {
              e.preventDefault();
              const rect = e.currentTarget.getBoundingClientRect();
              const isLowerHalf = e.clientY - rect.top > rect.height / 2;
              onTaskDragOver(e, groupId, isLowerHalf ? idx + 1 : idx);
            }}
            onDrop={e => onTaskDrop(e, groupId, idx)}
            onDragEnd={e => {
              setIsDragged(false);
              onDragEnd(e);
            }}
            onClick={e => handleCardClick(e, task.id!)}
            onContextMenu={e => {
              if (task.is_parent_container) return;
              e.preventDefault();
              openContextMenu(task, e.clientX, e.clientY);
            }}
          >
            <BoardCardDetails task={task} />

            <div className="kb-card__footer">
              {isSoftwareProject && !task.is_parent_container && (
                <StoryPointsBadge storyPoints={task.story_points} />
              )}
              <div
                ref={dateButtonRef}
                className={`kb-card__date is-${getCardDeadline(task).state}${canEditTaskFields ? ' is-editable' : ''}`}
                onClick={canEditTaskFields ? handleDateClick : undefined}
                title={canEditTaskFields ? t('clickToChangeDate') : fieldLockedTooltip}
                data-field-locked={isFieldLocked ? 'true' : undefined}
              >
                <CalendarDays size={14} aria-hidden />
                {isUpdating ? (
                  <div className="w-3 h-3 border border-gray-300 border-t-blue-600 rounded-full animate-spin"></div>
                ) : (
                  <BoardCardDate task={task} />
                )}
              </div>
                  {/* Custom Calendar Popup */}
                  {showDatePicker && dropdownPosition && (
                    <Portal>
                      <div
                        className="w-52 bg-white dark:bg-gray-800 rounded-md shadow-lg border border-gray-200 dark:border-gray-700 z-[9999] p-1"
                        style={{
                          position: 'absolute',
                          top: dropdownPosition.top,
                          left: dropdownPosition.left,
                        }}
                        ref={datePickerRef}
                        onClick={e => e.stopPropagation()}
                      >
                        <div className="flex items-center justify-between mb-0.5">
                          <button
                            className="px-0.5 py-0.5 text-[10px] rounded hover:bg-gray-100 dark:hover:bg-gray-700"
                            onClick={() => setCalendarMonth(new Date(year, month - 1, 1))}
                            type="button"
                          >
                            &lt;
                          </button>
                          <span className="font-semibold text-xs text-gray-800 dark:text-gray-100">
                            {calendarMonth.toLocaleString('default', { month: 'long' })} {year}
                          </span>
                          <button
                            className="px-0.5 py-0.5 text-[10px] rounded hover:bg-gray-100 dark:hover:bg-gray-700"
                            onClick={() => setCalendarMonth(new Date(year, month + 1, 1))}
                            type="button"
                          >
                            &gt;
                          </button>
                        </div>
                        <div className="grid grid-cols-7 gap-0.5 mb-0.5 text-[10px] text-center">
                          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => (
                            <div key={d} className="font-medium text-gray-500 dark:text-gray-400">
                              {d}
                            </div>
                          ))}
                          {weeks.map((week, i) => (
                            <React.Fragment key={i}>
                              {week.map((date, j) => {
                                const isSelected =
                                  date &&
                                  selectedDate &&
                                  date.toDateString() === selectedDate.toDateString();
                                const isToday =
                                  date && date.toDateString() === today.toDateString();
                                // Days before today cannot be picked.
                                const isPastDay = !!date && isPastTaskDay(date);
                                return (
                                  <button
                                    key={j}
                                    className={
                                      'w-5 h-5 rounded-full flex items-center justify-center text-[10px] ' +
                                      (isSelected
                                        ? 'bg-blue-600 text-white'
                                        : isPastDay
                                          ? 'cursor-not-allowed text-gray-300 dark:text-gray-600'
                                          : isToday
                                            ? 'bg-blue-100 dark:bg-blue-900 text-blue-700 dark:text-blue-200'
                                            : 'hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-100')
                                    }
                                    style={{ outline: 'none' }}
                                    disabled={!date || isPastDay}
                                    aria-disabled={!date || isPastDay}
                                    onClick={() => date && handleDateChange(date)}
                                    type="button"
                                  >
                                    {date ? date.getDate() : ''}
                                  </button>
                                );
                              })}
                            </React.Fragment>
                          ))}
                        </div>
                        <div className="flex gap-0.5 mt-1">
                          <button
                            type="button"
                            className="flex-1 px-0.5 py-0.5 text-[10px] bg-blue-600 text-white rounded hover:bg-blue-700 transition-colors"
                            onClick={handleToday}
                          >
                            {t('today')}
                          </button>
                          <button
                            type="button"
                            className="px-1 py-0.5 text-xs text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 rounded transition-colors"
                            onClick={handleClearDate}
                          >
                            {t('clear')}
                          </button>
                        </div>
                        <div className="flex gap-1 mt-1">
                          <button
                            type="button"
                            className="flex-1 px-1 py-0.5 text-xs bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-100 rounded hover:bg-gray-300 dark:hover:bg-gray-600 transition-colors"
                            onClick={handleTomorrow}
                          >
                            {t('tomorrow')}
                          </button>
                          <button
                            type="button"
                            className="flex-1 px-1 py-0.5 text-xs bg-gray-200 dark:bg-gray-700 text-gray-800 dark:text-gray-100 rounded hover:bg-gray-300 dark:hover:bg-gray-600 transition-colors"
                            onClick={handleNextWeek}
                          >
                            {t('nextWeek')}
                          </button>
                        </div>
                      </div>
                    </Portal>
                  )}
              {(task.sub_tasks_count ?? 0) > 0 && (
                <button
                  type="button"
                  className="kb-card__count is-button"
                  onClick={handleSubtaskButtonClick}
                  aria-expanded={!!task.show_sub_tasks}
                  title={task.show_sub_tasks ? t('hideSubtasks') : t('showSubtasks')}
                >
                  <CornerDownRight size={14} aria-hidden />
                  {task.sub_tasks_count}
                  <ChevronDown size={13} aria-hidden className="kb-card__caret" />
                </button>
              )}
              {!!task.comments_count && (
                <span className="kb-card__count">
                  <MessageCircle size={14} aria-hidden />
                  {task.comments_count}
                </span>
              )}
              <div className={`kb-card__people${task.names?.length ? '' : ' is-empty'}`}>
                {canEditTaskFields && (
                  <LazyAssigneeSelectorWrapper
                    task={task}
                    groupId={groupId}
                    isDarkMode={isDarkMode}
                    kanbanMode={true}
                  />
                )}
                <AvatarGroup members={task.names || []} maxCount={3} isDarkMode={isDarkMode} size={26} />
              </div>
            </div>
          </div>
          {!task.is_parent_container && (
            <button
              type="button"
              className="kb-card__menu"
              aria-label={t('moreActions', { defaultValue: 'More actions' })}
              aria-haspopup="menu"
              onClick={e => {
                const rect = e.currentTarget.getBoundingClientRect();
                openContextMenu(task, rect.right - CONTEXT_MENU_WIDTH, rect.bottom + 4);
              }}
            >
              <MoreHorizontal size={17} />
            </button>
          )}
          <div
            className={`kb-subtasks${task.show_sub_tasks ? ' is-open' : ''}`}
            // Closed lists stay out of the Tab order
            inert={!task.show_sub_tasks}
          >
            <div className="kb-subtasks__inner">
              {/* Loading state */}
              {task.sub_tasks_loading && (
                <div className="h-4 rounded bg-gray-200 dark:bg-gray-700 animate-pulse" />
              )}
              {/* Loaded subtasks */}
              {!task.sub_tasks_loading &&
                Array.isArray(task.sub_tasks) &&
                task.sub_tasks.length > 0 && (
                  <ul>
                    {task.sub_tasks.map(sub => (
                      <li
                        key={sub.id}
                        onClick={e => handleCardClick(e, sub.id!)}
                        className="kb-subtask"
                        onContextMenu={e => {
                          e.preventDefault();
                          openContextMenu(sub, e.clientX, e.clientY);
                        }}
                      >
                        {!sub.is_parent_container && (
                          <StatusCircle
                            status={findTaskStatus(statusList, sub.status_id || sub.status)}
                            size={18}
                          />
                        )}
                        <span
                          className="kb-subtask__name"
                          title={decodeHtmlEntities(sub.name)}
                        >
                          {decodeHtmlEntities(sub.name)}
                        </span>
                        {sub.end_date && (
                          <span className="kb-subtask__date">
                            {dayjs(sub.end_date.slice(0, 10)).format('MMM D')}
                          </span>
                        )}
                        <span className="kb-card__people">
                          {sub.names && sub.names.length > 0 && (
                            <AvatarGroup
                              members={sub.names}
                              maxCount={2}
                              isDarkMode={isDarkMode}
                              size={20}
                            />
                          )}
                          {canEditTaskFields && (
                            <LazyAssigneeSelectorWrapper
                              task={sub}
                              groupId={groupId}
                              isDarkMode={isDarkMode}
                              kanbanMode={true}
                            />
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              {/* Empty state */}
              {!task.sub_tasks_loading &&
                (!Array.isArray(task.sub_tasks) || task.sub_tasks.length === 0) && (
                  <div className="kb-subtasks__empty">
                    {t('noSubtasks', 'No subtasks')}
                  </div>
                )}
            </div>
          </div>
        </div>
      </>
    );
  }
);

TaskCard.displayName = 'TaskCard';

const CONTEXT_MENU_WIDTH = 184;
const CONTEXT_MENU_HEIGHT = 132;

export default TaskCard;
