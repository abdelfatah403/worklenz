import React, { memo, useMemo, useState, useRef, useEffect } from 'react';
import type { InputRef } from 'antd';
import { useAppSelector } from '@/hooks/useAppSelector';
import { isSoftwareProjectType } from '@/lib/project/software-project';
import { ITaskListGroup } from '@/types/tasks/taskList.types';
import TaskCard from './TaskCard';
import { themeWiseColor } from '@/utils/themeWiseColor';
import EnhancedKanbanCreateTaskCard from '../EnhancedKanbanCreateTaskCard';
import { useTranslation } from 'react-i18next';
import { useAuthService } from '@/hooks/useAuth';
import useIsProjectManager from '@/hooks/useIsProjectManager';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { ITaskStatusUpdateModel } from '@/types/tasks/task-status-update-model.types';
import { statusApiService } from '@/api/taskAttributes/status/status.api.service';
import { fetchStatuses } from '@/features/taskAttributes/taskStatusSlice';
import logger from '@/utils/errorLogger';
import { evt_project_board_column_setting_click } from '@/shared/worklenz-analytics-events';
import { phasesApiService } from '@/api/taskAttributes/phases/phases.api.service';
import { ITaskPhase } from '@/types/tasks/taskPhase.types';
import { useMixpanelTracking } from '@/hooks/useMixpanelTracking';
import { decodeHtmlEntities } from '@/utils/html-entities';
import {
  deleteStatusToggleDrawer,
  seletedStatusCategory,
} from '@/features/projects/status/DeleteStatusSlice';
import {
  fetchEnhancedKanbanGroups,
  IGroupBy,
  toggleGroupCollapse,
} from '@/features/enhanced-kanban/enhanced-kanban.slice';
import { Modal, Dropdown, Badge, Tooltip, Input } from '@/shared/antd-imports';
import { ChevronDown, MoreHorizontal, Plus } from 'lucide-react';
// @ts-ignore: Heroicons module types
import {
  PencilIcon,
  ArrowPathIcon,
  TrashIcon,
} from '@heroicons/react/24/outline';
import useTaskCreationPermission from '@/hooks/useTaskCreationPermission';
import { canCreateTopLevelTaskInGroup } from '@/utils/phase-only-task-creation';
import { UNASSIGNED_GROUP_ID } from '@/utils/assign-task-to-member';
import { openCreateIssueModal } from '@/features/projects/singleProject/create-issue/create-issue-modal.slice';

// Simple Portal component - removed as it's no longer used

const ExampleKanbanCards = ({ onClick }: { onClick: () => void }) => {
  const { t } = useTranslation('kanban-board');
  const egPrefix = t('exampleTasks.prefix', { defaultValue: 'e.g.' });
  const exampleNames = [
    t('exampleTasks.task1', { defaultValue: 'Define project scope' }),
    t('exampleTasks.task2', { defaultValue: 'Review with stakeholders' }),
    t('exampleTasks.task3', { defaultValue: 'Schedule kickoff' }),
  ];

  return (
    <>
      {exampleNames.map(name => (
        <button key={name} type="button" className="kb-example" onClick={onClick}>
          {egPrefix} {name}
        </button>
      ))}
    </>
  );
};

interface KanbanGroupProps {
  group: ITaskListGroup;
  onGroupDragStart: (e: React.DragEvent, groupId: string) => void;
  onGroupDragOver: (e: React.DragEvent) => void;
  onGroupDrop: (e: React.DragEvent, groupId: string) => void;
  onTaskDragStart: (e: React.DragEvent, taskId: string, groupId: string) => void;
  onTaskDragOver: (e: React.DragEvent, groupId: string, taskIdx: number | null) => void;
  onTaskDrop: (e: React.DragEvent, groupId: string, taskIdx: number | null) => void;
  onDragEnd: (e: React.DragEvent) => void;
  hoveredTaskIdx: number | null;
  hoveredGroupId: string | null;
  /** No column has a task yet. */
  isBoardEmpty: boolean;
}

const KanbanGroup: React.FC<KanbanGroupProps> = memo(
  ({
    group,
    onGroupDragStart,
    onGroupDragOver,
    onGroupDrop,
    onTaskDragStart,
    onTaskDragOver,
    onTaskDrop,
    onDragEnd,
    hoveredTaskIdx,
    hoveredGroupId,
    isBoardEmpty,
  }) => {
    const isOwnerOrAdmin = useAuthService().isOwnerOrAdmin();
    const [isEditable, setIsEditable] = useState(false);
    const isProjectManager = useIsProjectManager();
    const { canCreateTask: canCreateTaskPermission } = useTaskCreationPermission();
    const [name, setName] = useState(group.name);
    const inputRef = useRef<InputRef>(null);
    const [dropdownVisible, setDropdownVisible] = useState(false);
    const [isChangingCategory, setIsChangingCategory] = useState(false);
    const themeMode = useAppSelector(state => state.themeReducer.mode);
    const dispatch = useAppDispatch();
    const { projectId, project } = useAppSelector(state => state.projectReducer);
    const { groupBy, collapsedGroups } = useAppSelector(state => state.enhancedKanbanReducer);
    const { statusCategories, status } = useAppSelector(state => state.taskStatusReducer);
    const phaseList = useAppSelector(state => state.phaseReducer.phaseList);
    const isSoftwareProject = isSoftwareProjectType(project?.project_type);
    const canCreateTask = canCreateTaskPermission;
    // A new task may be added to this column (phase-only users: their own phases only).
    const canAddTaskInGroup =
      canCreateTask && canCreateTopLevelTaskInGroup(project?.task_role_permissions, groupBy, group.id);
    const { trackMixpanelEvent } = useMixpanelTracking();
    const [showNewCardTop, setShowNewCardTop] = useState(false);
    const [showNewCardBottom, setShowNewCardBottom] = useState(false);
    const { t } = useTranslation('kanban-board');

    // Track if user is dragging (to prevent click-to-expand during drag)
    const [isDragging, setIsDragging] = useState(false);
    const dragStartPos = useRef<{ x: number; y: number } | null>(null);
    const dragTimeoutRef = useRef<NodeJS.Timeout | null>(null);

    // Check if this group is collapsed
    const isCollapsed = collapsedGroups[group.id] || false;

    const handleToggleCollapse = (e: React.MouseEvent) => {
      e.stopPropagation();
      dispatch(toggleGroupCollapse(group.id));
    };

    // Handle drag start - track position and set dragging state
    const handleHeaderDragStart = (e: React.DragEvent) => {
      setIsDragging(true);
      dragStartPos.current = { x: e.clientX, y: e.clientY };
      onGroupDragStart(e, group.id);
    };

    // Handle drag end - reset dragging state after a small delay
    const handleHeaderDragEnd = (e: React.DragEvent) => {
      onDragEnd(e);

      // Clear any existing timeout
      if (dragTimeoutRef.current) {
        clearTimeout(dragTimeoutRef.current);
      }

      // Reset dragging state after a small delay to prevent click event
      dragTimeoutRef.current = setTimeout(() => {
        setIsDragging(false);
        dragStartPos.current = null;
      }, 100);
    };

    // Cleanup timeout on unmount
    useEffect(() => {
      return () => {
        if (dragTimeoutRef.current) {
          clearTimeout(dragTimeoutRef.current);
        }
      };
    }, []);

    // Handle click - only expand if not dragging
    const handleHeaderClick = (e: React.MouseEvent) => {
      e.stopPropagation();

      // Don't expand if user was dragging
      if (isDragging) {
        return;
      }

      // When collapsed, clicking anywhere expands
      if (isCollapsed) {
        handleToggleCollapse(e);
      } else if (
        (isProjectManager || isOwnerOrAdmin) &&
        group.name !== t('unmapped') &&
        groupBy !== IGroupBy.ASSIGNEE
      ) {
        setIsEditable(true);
      }
    };

    // #RRGGBB: some colours carry a two-character alpha at the end
    const groupColor = (
      (themeMode === 'dark' && group.color_code_dark) ||
      group.color_code ||
      '#8a94a3'
    ).slice(0, 7);
    const updateStatus = async (category = group.category_id ?? null) => {
      if (!category || !projectId || !group.id) return;
      const body: ITaskStatusUpdateModel = {
        name: name.trim(),
        project_id: projectId,
        category_id: category,
      };
      const res = await statusApiService.updateStatus(group.id, body, projectId);
      if (res.done) {
        dispatch(fetchEnhancedKanbanGroups(projectId));
        dispatch(fetchStatuses(projectId));
        setName(name.trim());
      } else {
        setName(group.name);
        logger.error('Error updating status', res.message);
      }
    };

    const handleChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
      const taskName = e.target.value;
      setName(taskName);
    };

    const handleBlur = async () => {
      setIsEditable(false);
      if (name === group.name) return;
      if (name === t('untitledSection')) {
        dispatch(fetchEnhancedKanbanGroups(projectId ?? ''));
      }

      if (!projectId || !group.id) return;

      if (groupBy === IGroupBy.STATUS) {
        await updateStatus();
      }

      if (groupBy === IGroupBy.PHASE) {
        const body = {
          id: group.id,
          name: name,
        };

        const res = await phasesApiService.updateNameOfPhase(
          group.id,
          body as ITaskPhase,
          projectId
        );
        if (res.done) {
          trackMixpanelEvent(evt_project_board_column_setting_click, { Rename: 'Phase' });
          dispatch(fetchEnhancedKanbanGroups(projectId));
        }
      }
    };

    const handlePressEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') {
        if (!isSoftwareProject) {
          setShowNewCardTop(true);
          setShowNewCardBottom(false);
        }
        handleBlur();
      }
    };

    const handleDeleteSection = async () => {
      if (!projectId || !group.id) return;

      try {
        if (groupBy === IGroupBy.STATUS) {
          const replacingStatusId = '';
          const res = await statusApiService.deleteStatus(group.id, projectId, replacingStatusId);
          if (res.message === 'At least one status should exists under each category.') return;
          if (res.done) {
            dispatch(fetchEnhancedKanbanGroups(projectId));
          } else {
            dispatch(
              seletedStatusCategory({
                id: group.id,
                name: name,
                category_id: group.category_id ?? '',
                message: res.message ?? '',
              })
            );
            dispatch(deleteStatusToggleDrawer());
          }
        } else if (groupBy === IGroupBy.PHASE) {
          const res = await phasesApiService.deletePhaseOption(group.id, projectId);
          if (res.done) {
            dispatch(fetchEnhancedKanbanGroups(projectId));
          }
        }
      } catch (error) {
        logger.error('Error deleting section', error);
      }
    };

    const handleRename = () => {
      setIsEditable(true);
      setDropdownVisible(false);
      setTimeout(() => {
        if (inputRef.current) {
          inputRef.current.focus();
          inputRef.current.select(); // Select all text on focus
        }
      }, 100);
    };

    const handleCategoryChange = async (categoryId: string) => {
      if (!projectId || !group.id || isChangingCategory) return;

      setIsChangingCategory(true);
      setDropdownVisible(false);
      try {
        await statusApiService.updateStatusCategory(group.id, categoryId, projectId);
        trackMixpanelEvent(evt_project_board_column_setting_click, { 'Change category': 'Status' });
        dispatch(fetchEnhancedKanbanGroups(projectId));
        dispatch(fetchStatuses(projectId));
      } catch (error) {
        logger.error('Error changing category', error);
      } finally {
        setIsChangingCategory(false);
      }
    };

    const handleDelete = () => {
      if (groupBy === IGroupBy.STATUS) {
        Modal.confirm({
          title: t('deleteStatusTitle'),
          content: t('deleteStatusContent'),
          okText: t('deleteTaskConfirm'),
          okType: 'danger',
          cancelText: t('deleteTaskCancel'),
          centered: true,
          onOk: async () => {
            await handleDeleteSection();
          },
        });
      } else if (groupBy === IGroupBy.PHASE) {
        Modal.confirm({
          title: t('deletePhaseTitle'),
          content: t('deletePhaseContent'),
          okText: t('deleteTaskConfirm'),
          okType: 'danger',
          cancelText: t('deleteTaskCancel'),
          centered: true,
          onOk: async () => {
            await handleDeleteSection();
          },
        });
      } else {
        Modal.confirm({
          title: t('deleteConfirmationTitle'),
          okText: t('deleteTaskConfirm'),
          okType: 'danger',
          cancelText: t('deleteTaskCancel'),
          centered: true,
          onOk: async () => {
            await handleDeleteSection();
          },
        });
      }
      setDropdownVisible(false);
    };

    // Check if this is the Unmapped phase (should not be editable)
    const isUnmappedPhase = useMemo(() => {
      return (
        groupBy === IGroupBy.PHASE && (group.id === 'Unmapped' || group.name === t('unmapped'))
      );
    }, [groupBy, group.id, group.name, t]);

    const isUnassignedGroup = groupBy === IGroupBy.ASSIGNEE && group.id === UNASSIGNED_GROUP_ID;

    const getCreateIssueTarget = () => {
      if (groupBy === IGroupBy.PHASE) {
        return { sprintId: isUnmappedPhase ? null : group.id };
      }
      const activeSprintId = phaseList.find(phase => phase.sprint_status === 'active')?.id ?? null;
      if (groupBy === IGroupBy.STATUS) {
        return { sprintId: activeSprintId, statusId: group.id };
      }
      return { sprintId: activeSprintId };
    };

    const handleOpenCreateCard = (position: 'top' | 'bottom') => {
      if (!canAddTaskInGroup) return;
      if (isSoftwareProject) {
        dispatch(openCreateIssueModal(getCreateIssueTarget()));
        return;
      }
      setShowNewCardTop(position === 'top');
      setShowNewCardBottom(position === 'bottom');
    };

    const displayName = (() => {
      if (isUnmappedPhase && isSoftwareProjectType(project?.project_type)) {
        return t('backlogGroupName', { defaultValue: 'Backlog' });
      }
      if (isUnassignedGroup) {
        return t('unassignedGroupName', { defaultValue: 'Unassigned' });
      }
      return name;
    })();

    // Create dropdown menu items
    const menuItems = useMemo(() => {
      if (!isOwnerOrAdmin && !isProjectManager) return [];

      if (isUnmappedPhase || groupBy === IGroupBy.PRIORITY || groupBy === IGroupBy.ASSIGNEE) {
        return [];
      }

      const items = [
        {
          key: 'rename',
          icon: <PencilIcon className="h-4 w-4" />,
          label:
            groupBy === IGroupBy.STATUS
              ? t('renameStatus')
              : groupBy === IGroupBy.PHASE
                ? t('renamePhase')
                : t('rename'),
          onClick: (e: any) => {
            e?.domEvent?.stopPropagation();
            handleRename();
          },
        },
      ];

      // Only show "Change Category" when grouped by status
      if (groupBy === IGroupBy.STATUS && statusCategories) {
        const categorySubMenuItems = statusCategories.map(category => ({
          key: `category-${category.id}`,
          label: (
            <div className="flex items-center gap-2">
              <Badge color={category.color_code} />
              <span>{decodeHtmlEntities(category.name)}</span>
            </div>
          ),
          onClick: (info: any) => {
            info?.domEvent?.stopPropagation();
            handleCategoryChange(category.id || '');
          },
        }));

        items.push({
          key: 'changeCategory',
          icon: <ArrowPathIcon className="h-4 w-4" />,
          label: t('changeCategory'),
          children: categorySubMenuItems,
          onTitleClick: (info: any) => {
            info?.domEvent?.stopPropagation();
          },
        } as any);
      }

      // Add delete option
      items.push({
        key: 'delete',
        icon: <TrashIcon className="h-4 w-4" />,
        label: t('delete'),
        onClick: (e: any) => {
          e?.domEvent?.stopPropagation();
          handleDelete();
        },
        danger: true,
      } as any);

      return items;
    }, [
      groupBy,
      handleRename,
      handleCategoryChange,
      handleDelete,
      isOwnerOrAdmin,
      isProjectManager,
      isUnmappedPhase,
      statusCategories,
      t,
    ]);

    // Close dropdown when clicking outside - remove this since we're using Ant Design Dropdown
    // useEffect(() => {
    //   const handleClickOutside = (event: MouseEvent) => {
    //     if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
    //       setShowDropdown(false);
    //     }
    //   };

    //   if (showDropdown) {
    //     document.addEventListener('mousedown', handleClickOutside);
    //   }

    //   return () => {
    //     document.removeEventListener('mousedown', handleClickOutside);
    //   };
    // }, [showDropdown]);

    return (
      <div
        className={`enhanced-kanban-group${isCollapsed ? ' collapsed' : ''}`}
        style={{ '--kb-group': groupColor } as React.CSSProperties}
      >
        {/* The whole height of the board takes drops: under a short column they land at its end */}
        {!isCollapsed && (
          <div
            className="kb-group__backdrop"
            onDragOver={e => {
              e.preventDefault();
              onTaskDragOver(e, group.id, group.tasks.length);
            }}
            onDrop={e => {
              e.preventDefault();
              onTaskDrop(e, group.id, group.tasks.length);
            }}
          />
        )}

        <div className="kb-group__content">
          <div
            className="enhanced-kanban-group-header"
            draggable={true} // Always draggable for group reordering
            onDragStart={handleHeaderDragStart}
            onDragOver={onGroupDragOver}
            onDrop={e => onGroupDrop(e, group.id)}
            onDragEnd={handleHeaderDragEnd}
          >
              <div
                className="kb-group__title"
                onClick={handleHeaderClick}
                onMouseDown={e => {
                  e.stopPropagation();
                }}
              >
                <button
                  type="button"
                  className="kb-icon-button is-small"
                  onClick={handleToggleCollapse}
                  aria-expanded={!isCollapsed}
                  title={isCollapsed ? t('expand', { defaultValue: 'Expand' }) : t('collapse', { defaultValue: 'Collapse' })}
                >
                  <ChevronDown size={16} aria-hidden />
                </button>
                <i className="kb-group__mark" aria-hidden />

                {isEditable && !isCollapsed ? (
                  <Input
                    ref={inputRef}
                    value={name}
                    maxLength={50}
                    showCount
                    className="kb-group__input"
                    onChange={handleChange}
                    onBlur={handleBlur}
                    onPressEnter={handlePressEnter}
                    onMouseDown={e => {
                      e.stopPropagation();
                    }}
                    onClick={e => {
                      e.stopPropagation();
                    }}
                  />
                ) : (
                  <Tooltip title={displayName} placement="top">
                    <div
                      className="kb-group__name"
                      onMouseDown={e => {
                        e.stopPropagation();
                        e.preventDefault();
                      }}
                      onMouseUp={e => {
                        e.stopPropagation();
                      }}
                      onClick={e => {
                        e.stopPropagation();
                      }}
                    >
                      {displayName}
                    </div>
                  </Tooltip>
                )}
                {!isEditable && <span className="kb-group__count">{group.tasks.length}</span>}
              </div>

              {/* Only show action buttons when expanded */}
              {!isCollapsed && canAddTaskInGroup && (
                <div className="kb-group__actions">
                  <button
                    type="button"
                    className="kb-icon-button"
                    onClick={() => handleOpenCreateCard('top')}
                    aria-label={
                      isSoftwareProject
                        ? t('createIssue', { defaultValue: 'Create work item' })
                        : t('addTask')
                    }
                  >
                    <Plus size={17} aria-hidden />
                  </button>

                  {(isOwnerOrAdmin || isProjectManager) && menuItems.length > 0 && (
                    <Dropdown
                      menu={{ items: menuItems }}
                      trigger={['click']}
                      open={dropdownVisible}
                      onOpenChange={setDropdownVisible}
                      placement="bottomRight"
                      overlayStyle={{ zIndex: 1000 }}
                    >
                      <button
                        type="button"
                        className="kb-icon-button"
                        aria-label={t('moreActions', { defaultValue: 'More actions' })}
                        onClick={e => {
                          e.stopPropagation();
                          setDropdownVisible(!dropdownVisible);
                        }}
                      >
                        <MoreHorizontal size={17} aria-hidden />
                      </button>
                    </Dropdown>
                  )}
                </div>
              )}
          </div>

          {/* Simple Delete Confirmation */}
          {/* Portal-based confirmation removed, now handled by Modal.confirm */}

          {/* Tasks section - hidden when collapsed */}
          {!isCollapsed && (
            <div
              className="enhanced-kanban-group-tasks"
              // The gaps between the cards; the cards answer for themselves
              onDragOver={e => {
                if (e.target !== e.currentTarget) return;
                e.preventDefault();
              }}
              onDrop={e => {
                if (e.target !== e.currentTarget) return;
                e.preventDefault();
                onTaskDrop(e, group.id, hoveredTaskIdx);
              }}
            >
              {/* Create card at top */}
              {(showNewCardTop && canAddTaskInGroup) && (
                <EnhancedKanbanCreateTaskCard
                  sectionId={group.id}
                  setShowNewCard={setShowNewCardTop}
                  position="top"
                />
              )}

            {/* An empty column is a drop zone; example tasks only show on a board without any task */}
            {group.tasks.length === 0 &&
              !showNewCardTop &&
              !showNewCardBottom &&
              hoveredGroupId !== group.id && (
                <div
                  className="kb-group__empty"
                  onDragOver={e => {
                    e.preventDefault();
                    onTaskDragOver(e, group.id, 0);
                  }}
                  onDrop={e => {
                    e.preventDefault();
                    onTaskDrop(e, group.id, 0);
                  }}
                >
                  {isBoardEmpty ? (
                    <ExampleKanbanCards onClick={() => handleOpenCreateCard('top')} />
                  ) : (
                    t('emptyColumn', { defaultValue: 'No tasks here' })
                  )}
                </div>
              )}

              {group.tasks.map((task, idx) => (
                <React.Fragment key={task.id}>
                  {/* Drop indicator before this card */}
                  {hoveredGroupId === group.id && hoveredTaskIdx === idx && (
                    <div
                      onDragOver={e => onTaskDragOver(e, group.id, idx)}
                      onDrop={e => onTaskDrop(e, group.id, idx)}
                    >
                      <div className="kb-drop" />
                    </div>
                  )}
                <TaskCard
                  task={task}
                  onTaskDragStart={onTaskDragStart}
                  onTaskDragOver={onTaskDragOver}
                  onTaskDrop={onTaskDrop}
                  groupId={group.id}
                  idx={idx}
                  onDragEnd={onDragEnd}
                  canCreateTask={canCreateTask}
                />
              </React.Fragment>
            ))}
            {/* Drop indicator at the end of the group */}
            {hoveredGroupId === group.id && hoveredTaskIdx === group.tasks.length && (
              <div
                onDragOver={e => onTaskDragOver(e, group.id, group.tasks.length)}
                onDrop={e => onTaskDrop(e, group.id, group.tasks.length)}
              >
                <div className="kb-drop" />
              </div>
            )}

            {/* Create card at bottom */}
            {(showNewCardBottom && canAddTaskInGroup) && (
              <EnhancedKanbanCreateTaskCard
                sectionId={group.id}
                setShowNewCard={setShowNewCardBottom}
                position="bottom"
              />
            )}

            {/* Footer Add Task Button */}
            {!showNewCardTop && !showNewCardBottom && canAddTaskInGroup && (
              <button
                type="button"
                className="kb-add"
                onClick={() => handleOpenCreateCard('bottom')}
              >
                <Plus size={16} aria-hidden />
                {isSoftwareProject
                  ? t('createIssue', { defaultValue: 'Create work item' })
                  : t('addTask')}
              </button>
            )}
          </div>
          )}
        </div>
      </div>
    );
  }
);

KanbanGroup.displayName = 'KanbanGroup';

export default KanbanGroup;
