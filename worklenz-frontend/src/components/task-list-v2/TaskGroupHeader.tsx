import React, { useMemo, useCallback, useState, useRef } from 'react';
// @ts-ignore: Heroicons module types
import {
  ChevronRightIcon,
  EllipsisHorizontalIcon,
  PencilIcon,
  ArrowPathIcon,
  PlusIcon,
} from '@heroicons/react/24/outline';
import { Checkbox, Dropdown, Input, Badge } from '@/shared/antd-imports';
import GroupProgressBar from './GroupProgressBar';
import { useTranslation } from 'react-i18next';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import {
  selectSelectedTaskIds,
  selectTask,
  deselectTask,
} from '@/features/task-management/selection.slice';
import {
  selectGroups,
  fetchTasksV3,
  selectAllTasksArray,
} from '@/features/task-management/task-management.slice';
import { selectCurrentGrouping } from '@/features/task-management/grouping.slice';
import { statusApiService } from '@/api/taskAttributes/status/status.api.service';
import { phasesApiService } from '@/api/taskAttributes/phases/phases.api.service';
import { fetchStatuses } from '@/features/taskAttributes/taskStatusSlice';
import { fetchPhasesByProjectId } from '@/features/projects/singleProject/phase/phases.slice';
import { isSoftwareProjectType } from '@/lib/project/software-project';
import { UNASSIGNED_GROUP_ID } from '@/utils/assign-task-to-member';
import { useAuthService } from '@/hooks/useAuth';
import useIsProjectManager from '@/hooks/useIsProjectManager';
import { useTaskListMode } from '@/features/task-management/task-list-mode-context';
import { SprintSectionHeader } from './SprintSectionHeader';
import { ITaskStatusUpdateModel } from '@/types/tasks/task-status-update-model.types';
import { ITaskPhase } from '@/types/tasks/taskPhase.types';
import logger from '@/utils/errorLogger';
import { useMixpanelTracking } from '@/hooks/useMixpanelTracking';
import { evt_project_board_column_setting_click } from '@/shared/worklenz-analytics-events';
import PhaseAssigneeSelector from './PhaseAssigneeSelector';
import { CopyOutlined, ScissorOutlined, SnippetsOutlined } from '@ant-design/icons';
import useTaskCreationPermission from '@/hooks/useTaskCreationPermission';
import { pasteTargetForGroup, useTaskClipboard } from '@/features/clipboard/useTaskClipboard';
import { selectCutPhaseId } from '@/features/clipboard/clipboard.slice';
import { withShortcutHint } from '@/features/shortcuts/shortcuts-registry';
import { taskListUi } from '@/features/shortcuts/task-list-ui.store';
import { PhaseAssigneeAvatars } from '@/components/phase-owner/PhaseAssigneeAvatars';
import { getPhaseAssigneeViews } from '@/utils/phase-owner.utils';

// ✅ FIX: Max character limit for phase names
const PHASE_NAME_MAX_LENGTH = 50;
const STATUS_NAME_MAX_LENGTH = 50;

interface TaskGroupHeaderProps {
  group: {
    id: string;
    name: string;
    count: number;
    color?: string;
    todo_progress?: number;
    doing_progress?: number;
    done_progress?: number;
    groupType?: string;
  };
  isCollapsed: boolean;
  onToggle: () => void;
  /** Opens the group's "add task" row (the "+ Add task" button in the header). */
  onAddTask?: () => void;
  projectId: string;
}

const TaskGroupHeader: React.FC<TaskGroupHeaderProps> = ({
  group,
  isCollapsed,
  onToggle,
  onAddTask,
  projectId,
}) => {
  const { t } = useTranslation('task-management');
  const dispatch = useAppDispatch();
  const selectedTaskIds = useAppSelector(selectSelectedTaskIds);
  const groups = useAppSelector(selectGroups);
  const allTasks = useAppSelector(selectAllTasksArray);
  const currentGrouping = useAppSelector(selectCurrentGrouping);
  const { statusCategories, status: statusList } = useAppSelector(state => state.taskStatusReducer);
  const themeMode = useAppSelector(state => (state as any).themeReducer?.mode || 'light');
  const isDarkMode = themeMode === 'dark';
  const { trackMixpanelEvent } = useMixpanelTracking();
  const isOwnerOrAdmin = useAuthService().isOwnerOrAdmin();
  const isProjectManager = useIsProjectManager();
  const listMode = useTaskListMode();

  const [dropdownVisible, setDropdownVisible] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const [isChangingCategory, setIsChangingCategory] = useState(false);
  const [isEditingName, setIsEditingName] = useState(false);
  const [isPhaseAssigneeSelectorOpen, setIsPhaseAssigneeSelectorOpen] = useState(false);

  // Refs for buttons
  const assigneeButtonRef = useRef<HTMLDivElement>(null);

  // Get phase data if grouping by phase
  const { phaseList } = useAppSelector(state => state.phaseReducer);
  const { project } = useAppSelector(state => state.projectReducer);
  const isSoftwareProject = isSoftwareProjectType(project?.project_type);
  const phaseAssigneesEnabled = project?.phase_assignees_enabled || false;
  const isGuest = project?.is_guest === true;
  // Only people who manage the project's phases change phase assignees (the API enforces it too).
  // Without permissions loaded yet, keep the control as before.
  const canManagePhaseAssignees = !project?.permissions || project.permissions.phases === true;

  const currentPhaseData = useMemo(() => {
    if (currentGrouping !== 'phase') return null;
    const phaseId = group.id.replace('phase-', '');
    return phaseList.find(p => p.id === phaseId);
  }, [currentGrouping, group.id, phaseList]);

  const canManageGroups = (isOwnerOrAdmin || isProjectManager) && !isGuest;

  // Worklenz clipboard: paste tasks into this group, copy / cut / paste the phase
  const { t: tClipboard } = useTranslation('clipboard');
  const { canCreateTask } = useTaskCreationPermission();
  const { entry: clipboardEntry, pasteTasks, copyPhase, pastePhase } = useTaskClipboard(projectId);
  const cutPhaseId = useAppSelector(selectCutPhaseId);
  const pasteTarget = useMemo(() => pasteTargetForGroup(currentGrouping, group.id), [currentGrouping, group.id]);
  const canEditTasks = project?.task_role_permissions?.edit_tasks !== false;
  const canManagePhases = !isGuest && (!project?.permissions || project.permissions.phases === true);
  const clipboardTaskCount = clipboardEntry?.kind === 'tasks' ? clipboardEntry.tasks.length : 0;
  const canPasteTasksHere =
    !isGuest &&
    !!pasteTarget &&
    clipboardEntry?.kind === 'tasks' &&
    (canCreateTask || (clipboardEntry.mode === 'cut' && clipboardEntry.projectId === projectId && canEditTasks));
  const isPhaseGroup = currentGrouping === 'phase' && !!currentPhaseData?.id;
  const isCutPhase = isPhaseGroup && cutPhaseId === currentPhaseData?.id;
  const pasteTasksLabel = tClipboard('actions.pasteTasks', {
    count: clipboardTaskCount,
    defaultValue_one: 'Paste {{count}} task',
    defaultValue_other: 'Paste {{count}} tasks',
  });

  const clipboardMenuItems = useMemo(() => {
    const items: Array<{ key: string; icon: React.ReactNode; label: string; onClick: (info: { domEvent?: { stopPropagation: () => void } }) => void }> = [];
    const close = (info: { domEvent?: { stopPropagation: () => void } }) => {
      info?.domEvent?.stopPropagation();
      setDropdownVisible(false);
    };
    if (canPasteTasksHere && pasteTarget) {
      items.push({
        key: 'pasteTasks',
        icon: <SnippetsOutlined />,
        label: withShortcutHint(pasteTasksLabel, 'paste'),
        onClick: info => {
          close(info);
          void pasteTasks(pasteTarget);
        },
      });
    }
    if (isPhaseGroup && currentPhaseData?.id && !isGuest) {
      const phaseId = currentPhaseData.id;
      const phaseName = currentPhaseData.name || group.name;
      if (canCreateTask || canManagePhases) {
        items.push({
          key: 'copyPhase',
          icon: <CopyOutlined />,
          label: tClipboard('actions.copyPhase', { defaultValue: 'Copy phase' }),
          onClick: info => {
            close(info);
            copyPhase(phaseId, phaseName, 'copy');
          },
        });
      }
      if (canManagePhases) {
        items.push({
          key: 'cutPhase',
          icon: <ScissorOutlined />,
          label: tClipboard('actions.cutPhase', { defaultValue: 'Cut phase' }),
          onClick: info => {
            close(info);
            copyPhase(phaseId, phaseName, 'cut');
          },
        });
      }
    }
    if (currentGrouping === 'phase' && clipboardEntry?.kind === 'phase' && canManagePhases) {
      items.push({
        key: 'pastePhase',
        icon: <SnippetsOutlined />,
        label: tClipboard('actions.pastePhaseNamed', { name: clipboardEntry.phaseName, defaultValue: 'Paste phase "{{name}}"' }),
        onClick: info => {
          close(info);
          void pastePhase();
        },
      });
    }
    return items;
  }, [
    canPasteTasksHere, pasteTarget, pasteTasksLabel, pasteTasks, isPhaseGroup, currentPhaseData, isGuest, group.name,
    canCreateTask, canManagePhases, tClipboard, copyPhase, currentGrouping, clipboardEntry, pastePhase,
  ]);

  // ✅ FIX: Trim to 50 chars on init if phase (handles existing long DB values)
  const [editingName, setEditingName] = useState(
    currentGrouping === 'phase'
      ? (group.name || '').slice(0, PHASE_NAME_MAX_LENGTH)
      : group.name
  );

  // The group sits on a white card: the name is in the text color, its own color shows as a small mark.
  const groupMarkColor = group.color || '#8a94a3';
  const headerTextColor = 'var(--tl-group-text, #1d2129)';

  const currentGroup = useMemo(() => {
    return groups.find(g => g.id === group.id);
  }, [groups, group.id]);

  const tasksInGroup = useMemo(() => {
    return currentGroup?.taskIds || [];
  }, [currentGroup]);

  const groupProgressValues = useMemo(() => {
    if (!currentGroup || !allTasks.length) {
      return { todoProgress: 0, doingProgress: 0, doneProgress: 0 };
    }

    const tasksInCurrentGroup = currentGroup.taskIds
      .map(taskId => allTasks.find(task => task.id === taskId))
      .filter(task => task !== undefined);

    if (tasksInCurrentGroup.length === 0) {
      return { todoProgress: 0, doingProgress: 0, doneProgress: 0 };
    }

    if (currentGrouping === 'status') {
      const progressStats = tasksInCurrentGroup.reduce(
        (acc, task) => {
          const progress = task.progress || 0;
          if (progress === 0) {
            acc.todo += 1;
          } else if (progress === 100) {
            acc.done += 1;
          } else {
            acc.doing += 1;
          }
          return acc;
        },
        { todo: 0, doing: 0, done: 0 }
      );

      const totalTasks = tasksInCurrentGroup.length;

      return {
        todoProgress: totalTasks > 0 ? Math.round((progressStats.todo / totalTasks) * 100) || 0 : 0,
        doingProgress:
          totalTasks > 0 ? Math.round((progressStats.doing / totalTasks) * 100) || 0 : 0,
        doneProgress: totalTasks > 0 ? Math.round((progressStats.done / totalTasks) * 100) || 0 : 0,
      };
    } else {
      const statusCounts = tasksInCurrentGroup.reduce(
        (acc, task) => {
          const statusInfo = statusList.find(s => s.id === task.status);
          const statusName = statusInfo?.name?.toLowerCase() || task.status?.toLowerCase() || '';

          if (
            statusName.includes('todo') ||
            statusName.includes('to do') ||
            statusName.includes('pending') ||
            statusName.includes('open') ||
            statusName.includes('backlog')
          ) {
            acc.todo += 1;
          } else if (
            statusName.includes('doing') ||
            statusName.includes('progress') ||
            statusName.includes('active') ||
            statusName.includes('working') ||
            statusName.includes('development')
          ) {
            acc.doing += 1;
          } else if (
            statusName.includes('done') ||
            statusName.includes('completed') ||
            statusName.includes('finished') ||
            statusName.includes('closed') ||
            statusName.includes('resolved')
          ) {
            acc.done += 1;
          } else {
            acc.doing += 1;
          }
          return acc;
        },
        { todo: 0, doing: 0, done: 0 }
      );

      const totalTasks = tasksInCurrentGroup.length;

      return {
        todoProgress: totalTasks > 0 ? Math.round((statusCounts.todo / totalTasks) * 100) || 0 : 0,
        doingProgress:
          totalTasks > 0 ? Math.round((statusCounts.doing / totalTasks) * 100) || 0 : 0,
        doneProgress: totalTasks > 0 ? Math.round((statusCounts.done / totalTasks) * 100) || 0 : 0,
      };
    }
  }, [currentGroup, allTasks, statusList, currentGrouping]);

  const { isAllSelected, isPartiallySelected } = useMemo(() => {
    if (tasksInGroup.length === 0) {
      return { isAllSelected: false, isPartiallySelected: false };
    }

    const selectedTasksInGroup = tasksInGroup.filter(taskId => selectedTaskIds.includes(taskId));
    const allSelected = selectedTasksInGroup.length === tasksInGroup.length;
    const partiallySelected =
      selectedTasksInGroup.length > 0 && selectedTasksInGroup.length < tasksInGroup.length;

    return { isAllSelected: allSelected, isPartiallySelected: partiallySelected };
  }, [tasksInGroup, selectedTaskIds]);

  const handleSelectAllChange = useCallback(
    (e: any) => {
      e.stopPropagation();
      if (isGuest) return;
      if (isAllSelected) {
        tasksInGroup.forEach(taskId => dispatch(deselectTask(taskId)));
      } else {
        tasksInGroup.forEach(taskId => dispatch(selectTask(taskId)));
      }
    },
    [dispatch, isAllSelected, tasksInGroup, isGuest]
  );

  const handleNameSave = useCallback(async () => {
    if (!editingName.trim() || editingName.trim() === group.name || isRenaming) {
      setIsEditingName(false);
      setEditingName(group.name);
      return;
    }

    setIsRenaming(true);
    try {
      if (currentGrouping === 'status') {
        const statusId = group.id.replace('status-', '');
        const currentStatus = statusList.find(s => s.id === statusId) as any;

        if (!currentStatus || !currentStatus.category_id) {
          logger.error('Cannot rename status: missing category_id', {
            statusId,
            projectId,
            hasStatus: !!currentStatus,
            hasCategoryId: !!currentStatus?.category_id,
          });
          setIsEditingName(false);
          setEditingName(group.name);
          return;
        }

        const body: ITaskStatusUpdateModel = {
          name: editingName.trim(),
          project_id: projectId,
          category_id: currentStatus.category_id,
        };

        await statusApiService.updateNameOfStatus(statusId, body, projectId);
        trackMixpanelEvent(evt_project_board_column_setting_click, { Rename: 'Status' });
        dispatch(fetchStatuses(projectId));
      } else if (currentGrouping === 'phase') {
        const phaseId = group.id.replace('phase-', '');
        const body = { id: phaseId, name: editingName.trim() };

        await phasesApiService.updateNameOfPhase(phaseId, body as ITaskPhase, projectId);
        trackMixpanelEvent(evt_project_board_column_setting_click, { Rename: 'Phase' });
        dispatch(fetchPhasesByProjectId(projectId));
      }

      dispatch(fetchTasksV3(projectId));
    } catch (error) {
      logger.error('Error renaming group:', error);
      setEditingName(group.name);
    } finally {
      setIsEditingName(false);
      setIsRenaming(false);
    }
  }, [
    editingName,
    group.name,
    group.id,
    currentGrouping,
    projectId,
    dispatch,
    trackMixpanelEvent,
    isRenaming,
    statusList,
  ]);

  const isUnmappedPhaseForClick =
    currentGrouping === 'phase' && (group.id === 'Unmapped' || group.name === 'Unmapped');
  // Assignee groups are people, not editable attributes.
  const isAssigneeGrouping = currentGrouping === 'assignee';

  const handleNameClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!canManageGroups) return;
      if (isUnmappedPhaseForClick || isAssigneeGrouping) return;
      setIsEditingName(true);
      // ✅ FIX: Trim to 50 chars when starting to edit
      setEditingName(
        currentGrouping === 'phase'
          ? (group.name || '').slice(0, PHASE_NAME_MAX_LENGTH)
          : group.name
      );
    },
    [group.name, canManageGroups, isUnmappedPhaseForClick, isAssigneeGrouping, currentGrouping]
  );

  const handleNameKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter') {
        handleNameSave();
      } else if (e.key === 'Escape') {
        setIsEditingName(false);
        setEditingName(group.name);
      }
      e.stopPropagation();
    },
    [group.name, handleNameSave]
  );

  const handleNameBlur = useCallback(() => {
    handleNameSave();
  }, [handleNameSave]);

  const handleRenameGroup = useCallback(() => {
    setDropdownVisible(false);
    setIsEditingName(true);
    // ✅ FIX: Trim to 50 chars when starting to edit from dropdown
    setEditingName(
      currentGrouping === 'phase'
        ? (group.name || '').slice(0, PHASE_NAME_MAX_LENGTH)
        : group.name
    );
  }, [group.name, currentGrouping]);

  const handleCategoryChange = useCallback(
    async (categoryId: string) => {
      if (isChangingCategory) return;
      setIsChangingCategory(true);
      setDropdownVisible(false);
      try {
        const statusId = group.id.replace('status-', '');
        await statusApiService.updateStatusCategory(statusId, categoryId, projectId);
        trackMixpanelEvent(evt_project_board_column_setting_click, { 'Change category': 'Status' });
        dispatch(fetchStatuses(projectId));
        dispatch(fetchTasksV3(projectId));
      } catch (error) {
        logger.error('Error changing category:', error);
      } finally {
        setIsChangingCategory(false);
      }
    },
    [group.id, projectId, dispatch, trackMixpanelEvent, isChangingCategory]
  );

  const isUnmappedPhase = useMemo(() => {
    return currentGrouping === 'phase' && (group.id === 'Unmapped' || group.name === 'Unmapped');
  }, [currentGrouping, group.id, group.name]);

  const groupDisplayName = (() => {
    if (isUnmappedPhase && isSoftwareProject) {
      return t('backlogGroupName', { defaultValue: 'Backlog' });
    }
    if (isAssigneeGrouping && group.id === UNASSIGNED_GROUP_ID) {
      return t('unassignedGroupName', { defaultValue: 'Unassigned' });
    }
    return group.name;
  })();

  const menuItems = useMemo(() => {
    if (!canManageGroups) return [];
    if (isUnmappedPhase) return [];

    const items = [
      {
        key: 'rename',
        icon: <PencilIcon className="h-4 w-4" />,
        label:
          currentGrouping === 'status'
            ? t('renameStatus')
            : currentGrouping === 'phase'
              ? t('renamePhase')
              : t('renameGroup'),
        onClick: (e: any) => {
          e?.domEvent?.stopPropagation();
          handleRenameGroup();
        },
      },
    ];

    if (currentGrouping === 'status') {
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

    return items;
  }, [
    currentGrouping,
    handleRenameGroup,
    handleCategoryChange,
    canManageGroups,
    isUnmappedPhase,
    statusCategories,
    t,
  ]);

  const allMenuItems = useMemo(
    () =>
      menuItems.length && clipboardMenuItems.length
        ? [...menuItems, { type: 'divider' as const, key: 'clipboard-divider' }, ...clipboardMenuItems]
        : [...menuItems, ...clipboardMenuItems],
    [menuItems, clipboardMenuItems]
  );

  // Owner first (with a crown badge), then the other assignees.
  const phaseAssignees = useMemo(() => getPhaseAssigneeViews(currentPhaseData), [currentPhaseData]);

  const phaseAssigneeControl =
    currentGrouping === 'phase' && currentPhaseData && phaseAssigneesEnabled ? (
      <div ref={assigneeButtonRef} className="flex items-center ml-2">
        {!canManagePhaseAssignees ? (
          phaseAssignees.length > 0 ? (
            <PhaseAssigneeAvatars members={phaseAssignees} maxCount={3} size={24} isDarkMode={false} />
          ) : null
        ) : phaseAssignees.length > 0 ? (
          // When assignees exist: show avatar group, clicking opens multi-select dropdown
          <button
            className="flex items-center hover:opacity-80 transition-opacity focus:outline-none cursor-pointer"
            onClick={e => {
              e.preventDefault();
              e.stopPropagation();
              setIsPhaseAssigneeSelectorOpen(true);
            }}
            aria-label={t('phases-drawer:manageAssignee', { defaultValue: 'Manage phase assignees' })}
          >
            <PhaseAssigneeAvatars members={phaseAssignees} maxCount={3} size={24} isDarkMode={false} />
          </button>
        ) : (
          // When no assignee: show plus button
          <button
            className="flex items-center justify-center rounded-full hover:opacity-80 transition-opacity focus:outline-none"
            style={{ width: '28px', height: '28px' }}
            onClick={e => {
              e.preventDefault();
              e.stopPropagation();
              setIsPhaseAssigneeSelectorOpen(true);
            }}
            title={t('phases-drawer:manageAssignee', { defaultValue: 'Manage phase assignees' })}
            aria-label={t('phases-drawer:manageAssignee', { defaultValue: 'Manage phase assignees' })}
          >
            <div
              className="text-xs font-semibold rounded-full flex items-center justify-center cursor-pointer transition-all hover:scale-110"
              style={{
                width: '28px',
                height: '28px',
                backgroundColor: 'rgba(255, 255, 255, 0.3)',
                color: headerTextColor,
              }}
            >
              +
            </div>
          </button>
        )}
      </div>
    ) : null;

  const phaseAssigneeSelector =
    currentGrouping === 'phase' &&
    currentPhaseData &&
    phaseAssigneesEnabled &&
    canManagePhaseAssignees &&
    isPhaseAssigneeSelectorOpen ? (
      <PhaseAssigneeSelector
        phase={currentPhaseData}
        projectId={projectId}
        isDarkMode={isDarkMode}
        isOpen={isPhaseAssigneeSelectorOpen}
        onClose={() => setIsPhaseAssigneeSelectorOpen(false)}
        triggerRef={assigneeButtonRef}
      />
    ) : null;

  const isSprintPlanningSection =
    listMode === 'backlog' &&
    isSoftwareProject &&
    currentGrouping === 'phase' &&
    (isUnmappedPhase || (!!currentPhaseData && currentPhaseData.sprint_status !== 'completed'));

  if (isSprintPlanningSection) {
    return (
      <>
        <SprintSectionHeader
          sprint={isUnmappedPhase ? null : currentPhaseData ?? null}
          taskIds={tasksInGroup}
          isCollapsed={isCollapsed}
          onToggle={onToggle}
          projectId={projectId}
          canManage={canManageGroups}
          extraControls={phaseAssigneeControl}
        />
        {phaseAssigneeSelector}
      </>
    );
  }

  const showGroupProgress =
    (currentGrouping === 'priority' || currentGrouping === 'phase') &&
    !(
      groupProgressValues.todoProgress === 0 &&
      groupProgressValues.doingProgress === 0 &&
      groupProgressValues.doneProgress === 0
    );

  return (
    <div
      className="tl-group-head relative flex items-center"
      style={
        {
          width: '100%',
          minWidth: 'max-content',
          '--tl-group-tint': groupMarkColor,
        } as React.CSSProperties
      }
    >
      <div
        className="tl-group-head__main inline-flex w-max items-center px-1 cursor-pointer pr-2"
        style={{
          color: headerTextColor,
          position: 'sticky',
          left: 0,
          zIndex: 25,
          opacity: isCutPhase ? 0.5 : undefined,
        }}
        data-group-id={group.id}
        onMouseEnter={() => taskListUi.focusGroup(group.id)}
        onClick={onToggle}
      >
        {/* Chevron button */}
        <div style={{ width: '20px' }} className="flex items-center justify-center">
          <button
            className="p-0 rounded-sm hover:shadow-lg hover:scale-105 transition-all duration-300 ease-out"
            style={{ backgroundColor: 'transparent', color: headerTextColor }}
            onClick={e => {
              e.stopPropagation();
              onToggle();
            }}
          >
            <div
              className="transition-transform duration-300 ease-out"
              style={{
                transform: isCollapsed ? 'rotate(0deg)' : 'rotate(90deg)',
                transformOrigin: 'center',
              }}
            >
              <ChevronRightIcon className="h-3.5 w-3.5" style={{ color: 'var(--tl-group-muted, #7d8795)' }} />
            </div>
          </button>
        </div>

        {/* Select All Checkbox */}
        <div style={{ width: '28px' }} className="flex items-center justify-center">
          <Checkbox
            checked={isAllSelected}
            indeterminate={isPartiallySelected}
            disabled={isGuest}
            onChange={handleSelectAllChange}
            onClick={e => e.stopPropagation()}
            style={{ color: headerTextColor }}
          />
        </div>

        {/* Group name and count */}
        <div className="flex items-center flex-1 ml-1">
          <div className="flex items-center">
            <span className="tl-group-head__mark" style={{ background: groupMarkColor }} aria-hidden />
            {isEditingName ? (
              <div onClick={e => e.stopPropagation()}>
                <Input
                  value={editingName}
                  onChange={e => {
                    const value = e.target.value;

                    if (
                      (currentGrouping === 'phase' && value.length > PHASE_NAME_MAX_LENGTH) ||
                      (currentGrouping === 'status' && value.length > STATUS_NAME_MAX_LENGTH)
                    ) {
                      return;
                    }

                    setEditingName(value);
                  }}
                  onKeyDown={handleNameKeyDown}
                  onBlur={handleNameBlur}
                  autoFocus
                  size="small"
                  className="text-sm font-semibold"
                  maxLength={
                    currentGrouping === 'phase'
                      ? PHASE_NAME_MAX_LENGTH
                      : currentGrouping === 'status'
                        ? STATUS_NAME_MAX_LENGTH
                        : undefined
                  }
                  style={{
                    width: 'auto',
                    minWidth: '150px',
                    backgroundColor: 'rgba(255, 255, 255, 0.1)',
                    color: headerTextColor,
                    border: '1px solid rgba(255, 255, 255, 0.3)',
                  }}
                  suffix={
                    currentGrouping === 'phase' || currentGrouping === 'status' ? (
                      <span
                        style={{
                          fontSize: '11px',
                          color:
                            editingName.length >=
                              (currentGrouping === 'phase'
                                ? PHASE_NAME_MAX_LENGTH
                                : STATUS_NAME_MAX_LENGTH)
                              ? '#ff4d4f'
                              : headerTextColor,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {editingName.length}/
                        {currentGrouping === 'phase'
                          ? PHASE_NAME_MAX_LENGTH
                          : STATUS_NAME_MAX_LENGTH}
                      </span>
                    ) : undefined
                  }
                />
              </div>
            ) : (
              <span
                className={`tl-group-head__name pr-2 ${isUnmappedPhase || isAssigneeGrouping ? '' : 'cursor-pointer hover:underline'}`}
                style={{ color: headerTextColor }}
                onClick={handleNameClick}
              >
                {groupDisplayName}
              </span>
            )}
            <span className="tl-group-head__count">{group.count}</span>
            {isSoftwareProject && currentGrouping === 'phase' && currentPhaseData?.sprint_status && (
              <span
                className="ml-2 text-[10px] font-semibold uppercase tracking-wide opacity-80"
                style={{ color: headerTextColor }}
              >
                {currentPhaseData.sprint_status === 'active'
                  ? t('sprintStatusActive', { defaultValue: 'Active' })
                  : currentPhaseData.sprint_status === 'completed'
                    ? t('sprintStatusCompleted', { defaultValue: 'Completed' })
                    : t('sprintStatusPlanned', { defaultValue: 'Planned' })}
              </span>
            )}
          </div>
        </div>

        {phaseAssigneeControl}

        {/* Paste the copied / cut tasks into this group */}
        {canPasteTasksHere && pasteTarget && (
          <button
            type="button"
            data-testid="group-paste-tasks"
            title={withShortcutHint(pasteTasksLabel, 'paste')}
            className="ml-2 inline-flex items-center gap-1 rounded-sm px-2 py-0.5 text-xs font-medium hover:bg-black hover:bg-opacity-10 transition-colors duration-200"
            style={{ color: headerTextColor, border: `1px dashed ${headerTextColor}` }}
            onClick={e => {
              e.stopPropagation();
              void pasteTasks(pasteTarget);
            }}
          >
            <SnippetsOutlined />
            {pasteTasksLabel}
          </button>
        )}

        {/* Three-dot menu */}
        {allMenuItems.length > 0 && ['status', 'phase', 'priority'].includes(currentGrouping || '') && (
          <div className="flex items-center ml-2">
            <Dropdown
              menu={{ items: allMenuItems }}
              trigger={['click']}
              open={dropdownVisible}
              onOpenChange={setDropdownVisible}
              placement="bottomRight"
              overlayStyle={{ zIndex: 1000 }}
            >
              <button
                className="p-1 rounded-sm hover:bg-black hover:bg-opacity-10 transition-colors duration-200"
                style={{ color: headerTextColor }}
                onClick={e => {
                  e.stopPropagation();
                  setDropdownVisible(!dropdownVisible);
                }}
              >
                <EllipsisHorizontalIcon className="h-4 w-4" />
              </button>
            </Dropdown>
          </div>
        )}
      </div>

      {/* Progress and "Add task" at the right end of the header */}
      {(showGroupProgress || (onAddTask && !isCollapsed)) && (
        <div
          className="tl-group-head__end ml-auto"
          style={{ position: 'sticky', right: '16px', zIndex: 35 }}
        >
          {showGroupProgress && (
            <GroupProgressBar
              todoProgress={groupProgressValues.todoProgress}
              doingProgress={groupProgressValues.doingProgress}
              doneProgress={groupProgressValues.doneProgress}
              groupType={group.groupType || currentGrouping || ''}
            />
          )}
          {onAddTask && !isCollapsed && (
            <button
              type="button"
              className="tl-group-head__add"
              onClick={event => {
                event.stopPropagation();
                onAddTask();
              }}
            >
              <PlusIcon className="h-3.5 w-3.5" aria-hidden />
              {t('addTask', { defaultValue: 'Add task' })}
            </button>
          )}
        </div>
      )}

      {phaseAssigneeSelector}
    </div>
  );
};

export default TaskGroupHeader;
