import { useSyncExternalStore } from 'react';

/**
 * Small UI state shared by the task list's keyboard shortcuts:
 *  - which task row / group has the keyboard focus (arrow keys, paste target)
 *  - a request for the bulk bar to open one of its pickers (S, P, H, A, L, D)
 *  - whether the "Keyboard shortcuts" dialog is open
 *
 * Kept outside Redux on purpose: the focused row changes on every arrow key press, and only the two
 * rows involved must re-render (each row subscribes to "am I focused?", a boolean).
 */

export type BulkPicker = 'status' | 'priority' | 'phase' | 'assignees' | 'labels' | 'dueDate' | 'delete';

interface State {
  focusedTaskId: string | null;
  focusedGroupId: string | null;
  picker: { name: BulkPicker; seq: number } | null;
  helpOpen: boolean;
}

let state: State = { focusedTaskId: null, focusedGroupId: null, picker: null, helpOpen: false };
const listeners = new Set<() => void>();
let pickerSeq = 0;

const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  listeners.forEach(listener => listener());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const taskListUi = {
  getState: (): State => state,
  focusTask: (taskId: string | null, groupId?: string | null) => {
    if (state.focusedTaskId === taskId && (groupId === undefined || state.focusedGroupId === groupId)) return;
    set({ focusedTaskId: taskId, ...(groupId !== undefined ? { focusedGroupId: groupId } : {}) });
  },
  focusGroup: (groupId: string | null) => {
    if (state.focusedGroupId === groupId) return;
    set({ focusedGroupId: groupId });
  },
  requestPicker: (name: BulkPicker) => set({ picker: { name, seq: (pickerSeq += 1) } }),
  clearPicker: () => {
    if (state.picker) set({ picker: null });
  },
  setHelpOpen: (helpOpen: boolean) => {
    if (state.helpOpen !== helpOpen) set({ helpOpen });
  },
  reset: () => set({ focusedTaskId: null, focusedGroupId: null, picker: null }),
};

export const useIsTaskFocused = (taskId: string): boolean =>
  useSyncExternalStore(
    subscribe,
    () => state.focusedTaskId === taskId,
    () => false
  );

export const useFocusedGroupId = (): string | null =>
  useSyncExternalStore(
    subscribe,
    () => state.focusedGroupId,
    () => null
  );

export const usePickerRequest = (): State['picker'] =>
  useSyncExternalStore(
    subscribe,
    () => state.picker,
    () => null
  );

export const useShortcutsHelpOpen = (): boolean =>
  useSyncExternalStore(
    subscribe,
    () => state.helpOpen,
    () => false
  );

/** Asks the focused row to start renaming (F2). Only the focused row listens. */
export const RENAME_TASK_EVENT = 'worklenz:rename-task';
export const requestRenameTask = (taskId: string) => {
  window.dispatchEvent(new CustomEvent<string>(RENAME_TASK_EVENT, { detail: taskId }));
};
