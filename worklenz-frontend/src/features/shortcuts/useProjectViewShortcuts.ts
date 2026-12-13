import { useEffect, useMemo } from 'react';
import { clearUndoStack } from '@/features/undo/undo-stack';
import { useProjectUndo } from '@/features/undo/useProjectUndo';
import { isViewAsActive } from '@/utils/view-as';
import { taskListUi } from './task-list-ui.store';
import { ShortcutHandlers, useShortcuts } from './useShortcuts';

/** Tabs where Ctrl+Z belongs to the task undo stack (the Reference board and Docs have their own undo). */
export const UNDO_TABS = ['tasks-list', 'board'];

export interface UseProjectViewShortcutsOptions {
  projectId: string | undefined;
  activeTab: string;
  /** Keys of the tabs the user can open, in display order. */
  tabKeys: string[];
  onTabChange: (key: string) => void;
  /** Guests and "View as" change nothing: no undo / redo for them. */
  readOnly?: boolean;
}

/** The next / previous tab key, wrapping around. Pure. */
export const neighbourTab = (tabKeys: string[], activeTab: string, delta: 1 | -1): string | null => {
  if (!tabKeys.length) return null;
  const index = tabKeys.indexOf(activeTab);
  if (index < 0) return tabKeys[0];
  return tabKeys[(index + delta + tabKeys.length) % tabKeys.length];
};

/**
 * Shortcuts that work across a project's views: undo / redo (Task List and Board), switching tabs
 * and the shortcuts help. Also owns the lifetime of the project's undo stack: it is cleared when
 * the user leaves the project.
 */
export const useProjectViewShortcuts = ({
  projectId,
  activeTab,
  tabKeys,
  onTabChange,
  readOnly = false,
}: UseProjectViewShortcutsOptions) => {
  const { undo, redo } = useProjectUndo(projectId);
  const isReadOnly = readOnly || isViewAsActive();

  useEffect(() => {
    if (!projectId) return undefined;
    return () => clearUndoStack(projectId);
  }, [projectId]);

  const handlers = useMemo<ShortcutHandlers>(() => {
    const undoHere = UNDO_TABS.includes(activeTab);
    const go = (key: string) => {
      if (!tabKeys.includes(key) || key === activeTab) return false;
      onTabChange(key);
      return true;
    };
    return {
      undo: () => {
        if (!undoHere) return false;
        void undo();
        return true;
      },
      redo: () => {
        if (!undoHere) return false;
        void redo();
        return true;
      },
      help: () => {
        taskListUi.setHelpOpen(true);
        return true;
      },
      goList: () => go('tasks-list'),
      goBoard: () => go('board'),
      nextTab: () => {
        const next = neighbourTab(tabKeys, activeTab, 1);
        return next ? go(next) : false;
      },
      previousTab: () => {
        const previous = neighbourTab(tabKeys, activeTab, -1);
        return previous ? go(previous) : false;
      },
    };
  }, [activeTab, onTabChange, redo, tabKeys, undo]);

  useShortcuts({
    scopes: ['project'],
    handlers,
    enabled: !!projectId,
    readOnly: isReadOnly,
  });
};
