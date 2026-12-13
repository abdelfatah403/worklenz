import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import {
  clearSelection,
  selectRange,
  toggleTaskSelection,
} from '@/features/task-management/selection.slice';
import { toggleTaskExpansion } from '@/features/task-management/task-management.slice';
import {
  fetchTask as fetchTaskDrawer,
  setNavigationContext,
  setSelectedTaskId,
  setShowTaskDrawer,
} from '@/features/task-drawer/task-drawer.slice';
import { PasteTarget, pasteTargetForGroup } from '@/features/clipboard/useTaskClipboard';
import type { ClipboardEntry, ClipboardMode } from '@/features/clipboard/clipboard.slice';
import { ShortcutHandlers, useShortcuts } from '@/features/shortcuts/useShortcuts';
import { BulkPicker, requestRenameTask, taskListUi } from '@/features/shortcuts/task-list-ui.store';
import type { Task } from '@/types/task-management.types';

export interface ShortcutRow {
  id: string;
  groupId: string;
  /** Index of the top-level row in the virtual list (to scroll to it when it is not rendered). */
  listIndex: number;
  hasSubtasks: boolean;
  isExpanded: boolean;
  isSubtask: boolean;
  readOnly: boolean;
}

interface ShortcutGroupInput {
  id: string;
  tasks: Array<Task | { isAddTaskRow?: boolean; id?: string }>;
}

/** The rows the arrow keys walk through: every visible task, expanded subtasks included. */
export const buildShortcutRows = (groups: ShortcutGroupInput[]): ShortcutRow[] => {
  const rows: ShortcutRow[] = [];
  let listIndex = 0;
  const addTask = (task: Task, groupId: string, isSubtask: boolean, index: number) => {
    const children = task.sub_tasks || [];
    const isExpanded = !!task.show_sub_tasks;
    rows.push({
      id: task.id,
      groupId,
      listIndex: index,
      hasSubtasks: (task.sub_tasks_count ?? children.length) > 0,
      isExpanded,
      isSubtask,
      readOnly: !!task.assignee_scope_readonly,
    });
    if (isExpanded) children.forEach(child => addTask(child, groupId, true, index));
  };
  for (const group of groups) {
    for (const item of group.tasks) {
      if (!('isAddTaskRow' in item) && item.id) addTask(item as Task, group.id, false, listIndex);
      listIndex += 1;
    }
  }
  return rows;
};

export interface UseTaskListShortcutsOptions {
  projectId: string | undefined;
  enabled: boolean;
  /** Guest / view-only: navigation only. */
  readOnly: boolean;
  canCreateTask: boolean;
  canEditTasks: boolean;
  canDeleteTasks: boolean;
  currentGrouping: string | null | undefined;
  groups: ShortcutGroupInput[];
  collapsedGroups: Set<string>;
  selectedTaskIds: string[];
  clipboardEntry: ClipboardEntry | null;
  onToggleGroup: (groupId: string) => void;
  onScrollToIndex?: (index: number) => void;
  onCopy: (taskIds: string[], mode: ClipboardMode) => void;
  onPaste: (target: PasteTarget) => void;
  onDuplicate: (taskIds: string[]) => void;
  onClearClipboard: () => void;
  onAssignToMe: (taskIds: string[]) => void;
}

const findRowElement = (taskId: string): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-task-id="${CSS.escape(taskId)}"]`);

/** Keyboard shortcuts of the project task list (see shortcuts-registry.ts for the list). */
export const useTaskListShortcuts = (options: UseTaskListShortcutsOptions) => {
  const dispatch = useAppDispatch();
  const rows = useMemo(() => buildShortcutRows(options.groups), [options.groups]);
  const latest = useRef({ ...options, rows });
  latest.current = { ...options, rows };

  // Leaving the list forgets the keyboard focus.
  useEffect(() => () => taskListUi.reset(), [options.projectId]);

  const focusRow = useCallback((row: ShortcutRow | undefined) => {
    if (!row) return;
    taskListUi.focusTask(row.id, row.groupId);
    const element = findRowElement(row.id);
    if (element) element.scrollIntoView({ block: 'nearest' });
    else latest.current.onScrollToIndex?.(row.listIndex);
  }, []);

  const currentIndex = useCallback(() => {
    const { focusedTaskId } = taskListUi.getState();
    return focusedTaskId ? latest.current.rows.findIndex(row => row.id === focusedTaskId) : -1;
  }, []);

  /** The tasks an action applies to: the selection, else the focused row. */
  const targetIds = useCallback((): string[] => {
    const { selectedTaskIds, rows: currentRows } = latest.current;
    if (selectedTaskIds.length) return selectedTaskIds;
    const { focusedTaskId } = taskListUi.getState();
    return focusedTaskId && currentRows.some(row => row.id === focusedTaskId) ? [focusedTaskId] : [];
  }, []);

  /** The group Ctrl+V / N act on: the focused row's group, else the focused (hovered, clicked) group. */
  const focusedGroupId = useCallback((): string | null => {
    const { focusedTaskId, focusedGroupId: groupId } = taskListUi.getState();
    const row = focusedTaskId ? latest.current.rows.find(item => item.id === focusedTaskId) : undefined;
    return row?.groupId ?? groupId ?? null;
  }, []);

  const move = useCallback(
    (delta: number, extend: boolean) => {
      const currentRows = latest.current.rows;
      if (!currentRows.length) return false;
      const index = currentIndex();
      const nextIndex = index < 0 ? (delta > 0 ? 0 : currentRows.length - 1) : Math.min(currentRows.length - 1, Math.max(0, index + delta));
      const next = currentRows[nextIndex];
      if (extend && !latest.current.readOnly) {
        const ids = [index >= 0 ? currentRows[index].id : next.id, next.id];
        dispatch(selectRange([...new Set(ids)]));
      }
      focusRow(next);
      return true;
    },
    [currentIndex, dispatch, focusRow]
  );

  const openPicker = useCallback(
    (name: BulkPicker) => {
      const ids = targetIds();
      if (!ids.length) return false;
      if (!latest.current.selectedTaskIds.length) dispatch(selectRange(ids));
      taskListUi.requestPicker(name);
      return true;
    },
    [dispatch, targetIds]
  );

  const handlers = useMemo<ShortcutHandlers>(() => {
    const can = () => latest.current;
    return {
      copy: () => {
        const ids = targetIds();
        // Nothing selected: let the browser copy the highlighted text as usual.
        if (!ids.length || !can().canCreateTask) return false;
        can().onCopy(ids, 'copy');
        return true;
      },
      cut: () => {
        const ids = targetIds();
        if (!ids.length || !can().canEditTasks) return false;
        can().onCopy(ids, 'cut');
        return true;
      },
      paste: () => {
        if (!can().clipboardEntry || can().clipboardEntry?.kind === 'project') return false;
        const target = pasteTargetForGroup(can().currentGrouping, focusedGroupId());
        can().onPaste(target ?? {});
        return true;
      },
      duplicate: () => {
        const ids = targetIds();
        if (!ids.length || !can().canCreateTask) return false;
        can().onDuplicate(ids);
        return true;
      },
      moveDown: () => move(1, false),
      moveUp: () => move(-1, false),
      extendDown: () => move(1, true),
      extendUp: () => move(-1, true),
      first: () => {
        focusRow(can().rows[0]);
        return can().rows.length > 0;
      },
      last: () => {
        focusRow(can().rows[can().rows.length - 1]);
        return can().rows.length > 0;
      },
      toggleSelect: () => {
        const { focusedTaskId } = taskListUi.getState();
        if (!focusedTaskId) return false;
        dispatch(toggleTaskSelection(focusedTaskId));
        return true;
      },
      selectAll: () => {
        const ids = can().rows.filter(row => !row.readOnly).map(row => row.id);
        if (!ids.length) return false;
        dispatch(selectRange(ids));
        return true;
      },
      collapse: () => {
        const row = can().rows[currentIndex()];
        if (row?.hasSubtasks && row.isExpanded) {
          dispatch(toggleTaskExpansion(row.id));
          return true;
        }
        const groupId = focusedGroupId();
        if (!groupId || can().collapsedGroups.has(groupId)) return false;
        can().onToggleGroup(groupId);
        taskListUi.focusTask(null, groupId);
        return true;
      },
      expand: () => {
        const row = can().rows[currentIndex()];
        if (row?.hasSubtasks && !row.isExpanded) {
          dispatch(toggleTaskExpansion(row.id));
          return true;
        }
        const groupId = focusedGroupId();
        if (!groupId || !can().collapsedGroups.has(groupId)) return false;
        can().onToggleGroup(groupId);
        return true;
      },
      open: () => {
        const { focusedTaskId } = taskListUi.getState();
        const projectId = can().projectId;
        if (!focusedTaskId || !projectId) return false;
        const taskIds = can().rows.filter(row => !row.isSubtask).map(row => row.id);
        dispatch(
          setNavigationContext({
            taskIds,
            currentIndex: Math.max(0, taskIds.indexOf(focusedTaskId)),
            sourceView: 'task-list',
            projectId,
          })
        );
        dispatch(setSelectedTaskId(focusedTaskId));
        dispatch(setShowTaskDrawer(true));
        dispatch(fetchTaskDrawer({ taskId: focusedTaskId, projectId }));
        return true;
      },
      escape: () => {
        if (can().selectedTaskIds.length) {
          dispatch(clearSelection());
          return true;
        }
        if (can().clipboardEntry) {
          can().onClearClipboard();
          return true;
        }
        return false;
      },
      newTask: () => {
        if (!can().canCreateTask) return false;
        const groupId = focusedGroupId() ?? can().groups[0]?.id;
        if (!groupId) return false;
        if (can().collapsedGroups.has(groupId)) can().onToggleGroup(groupId);
        // The group's own "Add task" row does the rest (same as clicking it).
        window.setTimeout(() => {
          const button = document.querySelector<HTMLElement>(`[data-add-task-group="${CSS.escape(groupId)}"]`);
          if (button) {
            button.scrollIntoView({ block: 'nearest' });
            button.click();
          }
        }, 0);
        return true;
      },
      newSubtask: () => {
        const row = can().rows[currentIndex()];
        if (!row || !can().canCreateTask || row.readOnly) return false;
        if (!row.isExpanded) dispatch(toggleTaskExpansion(row.id));
        window.setTimeout(() => {
          const button = document.querySelector<HTMLElement>(`[data-add-subtask-parent="${CSS.escape(row.id)}"]`);
          button?.click();
        }, 150);
        return true;
      },
      rename: () => {
        const row = can().rows[currentIndex()];
        if (!row || !can().canEditTasks || row.readOnly) return false;
        requestRenameTask(row.id);
        return true;
      },
      delete: () => (can().canDeleteTasks ? openPicker('delete') : false),
      status: () => (can().canEditTasks ? openPicker('status') : false),
      priority: () => (can().canEditTasks ? openPicker('priority') : false),
      phase: () => (can().canEditTasks ? openPicker('phase') : false),
      assignees: () => (can().canEditTasks && can().canCreateTask ? openPicker('assignees') : false),
      labels: () => (can().canEditTasks ? openPicker('labels') : false),
      dueDate: () => (can().canEditTasks && can().canCreateTask ? openPicker('dueDate') : false),
      assignMe: () => {
        const ids = targetIds();
        if (!ids.length || !can().canEditTasks) return false;
        can().onAssignToMe(ids);
        return true;
      },
    };
  }, [currentIndex, dispatch, focusRow, focusedGroupId, move, openPicker, targetIds]);

  useShortcuts({
    scopes: ['taskList'],
    handlers,
    enabled: options.enabled,
    readOnly: options.readOnly,
  });

  return { rows };
};
