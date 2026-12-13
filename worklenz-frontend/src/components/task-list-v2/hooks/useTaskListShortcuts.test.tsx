import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const dispatch = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => dispatch }));
vi.mock('@/features/task-management/selection.slice', () => ({
  clearSelection: () => ({ type: 'clearSelection' }),
  selectRange: (ids: string[]) => ({ type: 'selectRange', payload: ids }),
  toggleTaskSelection: (id: string) => ({ type: 'toggleTaskSelection', payload: id }),
}));
vi.mock('@/features/task-management/task-management.slice', () => ({
  toggleTaskExpansion: (id: string) => ({ type: 'toggleTaskExpansion', payload: id }),
}));
vi.mock('@/features/task-drawer/task-drawer.slice', () => ({
  fetchTask: (payload: unknown) => ({ type: 'fetchTask', payload }),
  setNavigationContext: (payload: unknown) => ({ type: 'setNavigationContext', payload }),
  setSelectedTaskId: (id: string) => ({ type: 'setSelectedTaskId', payload: id }),
  setShowTaskDrawer: (open: boolean) => ({ type: 'setShowTaskDrawer', payload: open }),
}));

import { taskListUi } from '@/features/shortcuts/task-list-ui.store';
import type { ClipboardEntry } from '@/features/clipboard/clipboard.slice';
import type { Task } from '@/types/task-management.types';
import { UseTaskListShortcutsOptions, buildShortcutRows, useTaskListShortcuts } from './useTaskListShortcuts';

const G1 = '11111111-1111-4111-8111-111111111111';
const G2 = '22222222-2222-4222-8222-222222222222';
const task = (id: string, extra: Partial<Task> = {}): Task =>
  ({ id, title: id, status: 'todo', priority: 'medium', created_at: '', updated_at: '', ...extra }) as Task;

const groups = [
  {
    id: G1,
    tasks: [
      task('a', { sub_tasks_count: 2, show_sub_tasks: true, sub_tasks: [task('a1'), task('a2')] }),
      task('b', { sub_tasks_count: 1, show_sub_tasks: false, sub_tasks: [task('b1')] }),
      { id: `add-task-${G1}-0`, isAddTaskRow: true },
    ],
  },
  { id: G2, tasks: [task('c', { assignee_scope_readonly: true }), task('d')] },
];

const clipboardEntry: ClipboardEntry = { kind: 'tasks', mode: 'copy', teamId: 't', projectId: 'p', tasks: [{ id: 'x', name: 'x' }], at: 1 };

const makeOptions = (overrides: Partial<UseTaskListShortcutsOptions> = {}): UseTaskListShortcutsOptions => ({
  projectId: 'p1',
  enabled: true,
  readOnly: false,
  canCreateTask: true,
  canEditTasks: true,
  canDeleteTasks: true,
  currentGrouping: 'phase',
  groups,
  collapsedGroups: new Set<string>(),
  selectedTaskIds: [],
  clipboardEntry: null,
  onToggleGroup: vi.fn(),
  onScrollToIndex: vi.fn(),
  onCopy: vi.fn(),
  onPaste: vi.fn(),
  onDuplicate: vi.fn(),
  onClearClipboard: vi.fn(),
  onAssignToMe: vi.fn(),
  ...overrides,
});

const press = (init: KeyboardEventInit, target: EventTarget = document.body) => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
};
const types = () => dispatch.mock.calls.map(call => call[0].type);

beforeEach(() => {
  vi.clearAllMocks();
  act(() => taskListUi.reset());
});
afterEach(() => {
  document.body.innerHTML = '';
});

describe('buildShortcutRows', () => {
  it('walks every visible task, expanded subtasks included, and skips "add task" rows', () => {
    const rows = buildShortcutRows(groups);
    expect(rows.map(row => row.id)).toEqual(['a', 'a1', 'a2', 'b', 'c', 'd']);
    expect(rows.find(row => row.id === 'a1')).toMatchObject({ groupId: G1, isSubtask: true, listIndex: 0 });
    expect(rows.find(row => row.id === 'b')).toMatchObject({ hasSubtasks: true, isExpanded: false, listIndex: 1 });
    // the add-task row still counts for the virtual list index of what follows
    expect(rows.find(row => row.id === 'c')).toMatchObject({ groupId: G2, listIndex: 3, readOnly: true });
  });
});

describe('useTaskListShortcuts', () => {
  it('moves the focus with the arrow keys, Home and End', () => {
    const options = makeOptions();
    renderHook(() => useTaskListShortcuts(options));
    press({ key: 'ArrowDown', code: 'ArrowDown' });
    expect(taskListUi.getState()).toMatchObject({ focusedTaskId: 'a', focusedGroupId: G1 });
    press({ key: 'ArrowDown', code: 'ArrowDown' });
    press({ key: 'ArrowDown', code: 'ArrowDown' });
    press({ key: 'ArrowDown', code: 'ArrowDown' });
    expect(taskListUi.getState().focusedTaskId).toBe('b');
    press({ key: 'ArrowUp', code: 'ArrowUp' });
    expect(taskListUi.getState().focusedTaskId).toBe('a2');
    press({ key: 'End', code: 'End' });
    expect(taskListUi.getState()).toMatchObject({ focusedTaskId: 'd', focusedGroupId: G2 });
    press({ key: 'ArrowDown', code: 'ArrowDown' });
    expect(taskListUi.getState().focusedTaskId).toBe('d');
    press({ key: 'Home', code: 'Home' });
    expect(taskListUi.getState().focusedTaskId).toBe('a');
    // rows that are not rendered (virtual list) are scrolled to by index
    expect(options.onScrollToIndex).toHaveBeenCalled();
  });

  it('selects with Space, Shift+arrows and Ctrl+A (read-only rows are left out of select all)', () => {
    renderHook(() => useTaskListShortcuts(makeOptions()));
    act(() => taskListUi.focusTask('a', G1));
    press({ key: ' ', code: 'Space' });
    expect(dispatch).toHaveBeenCalledWith({ type: 'toggleTaskSelection', payload: 'a' });
    press({ key: 'ArrowDown', code: 'ArrowDown', shiftKey: true });
    expect(dispatch).toHaveBeenCalledWith({ type: 'selectRange', payload: ['a', 'a1'] });
    expect(taskListUi.getState().focusedTaskId).toBe('a1');
    press({ key: 'ش', code: 'KeyA', ctrlKey: true });
    expect(dispatch).toHaveBeenCalledWith({ type: 'selectRange', payload: ['a', 'a1', 'a2', 'b', 'd'] });
  });

  it('copies and cuts the selection (or the focused row) by physical key, and pastes into the focused group', () => {
    const options = makeOptions({ selectedTaskIds: ['a', 'b'], clipboardEntry });
    renderHook(() => useTaskListShortcuts(options));
    const copy = press({ key: 'ؤ', code: 'KeyC', ctrlKey: true });
    expect(options.onCopy).toHaveBeenCalledWith(['a', 'b'], 'copy');
    expect(copy.defaultPrevented).toBe(true);
    press({ key: 'ء', code: 'KeyX', metaKey: true });
    expect(options.onCopy).toHaveBeenCalledWith(['a', 'b'], 'cut');

    act(() => taskListUi.focusTask('d', G2));
    press({ key: 'ر', code: 'KeyV', ctrlKey: true });
    expect(options.onPaste).toHaveBeenCalledWith({ phaseId: G2 });
    press({ key: 'd', code: 'KeyD', ctrlKey: true });
    expect(options.onDuplicate).toHaveBeenCalledWith(['a', 'b']);
  });

  it('pastes into the hovered group when no row is focused, and "here" when there is no usable group', () => {
    const options = makeOptions({ clipboardEntry, currentGrouping: 'status' });
    const { rerender } = renderHook((props: UseTaskListShortcutsOptions) => useTaskListShortcuts(props), { initialProps: options });
    act(() => taskListUi.focusGroup(G1));
    press({ key: 'v', code: 'KeyV', ctrlKey: true });
    expect(options.onPaste).toHaveBeenLastCalledWith({ group: { type: 'status', id: G1 } });
    rerender({ ...options, currentGrouping: 'assignee' });
    press({ key: 'v', code: 'KeyV', ctrlKey: true });
    expect(options.onPaste).toHaveBeenLastCalledWith({});
  });

  it('with nothing selected Ctrl+C is left to the browser, and Ctrl+V with an empty clipboard too', () => {
    const options = makeOptions();
    renderHook(() => useTaskListShortcuts(options));
    expect(press({ key: 'c', code: 'KeyC', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(press({ key: 'v', code: 'KeyV', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(options.onCopy).not.toHaveBeenCalled();
    expect(options.onPaste).not.toHaveBeenCalled();
  });

  it('respects permissions: no create right means no copy / duplicate / new task, no edit right means no cut or field pickers', () => {
    const options = makeOptions({ selectedTaskIds: ['a'], canCreateTask: false, canEditTasks: false, canDeleteTasks: false });
    renderHook(() => useTaskListShortcuts(options));
    press({ key: 'c', code: 'KeyC', ctrlKey: true });
    press({ key: 'x', code: 'KeyX', ctrlKey: true });
    press({ key: 'd', code: 'KeyD', ctrlKey: true });
    press({ key: 's', code: 'KeyS' });
    press({ key: 'm', code: 'KeyM' });
    press({ key: 'Delete', code: 'Delete' });
    press({ key: 'n', code: 'KeyN' });
    press({ key: 'F2', code: 'F2' });
    expect(options.onCopy).not.toHaveBeenCalled();
    expect(options.onDuplicate).not.toHaveBeenCalled();
    expect(options.onAssignToMe).not.toHaveBeenCalled();
    expect(taskListUi.getState().picker).toBeNull();
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('read-only mode (guest, View as) keeps navigation and blocks every change', () => {
    const options = makeOptions({ readOnly: true, selectedTaskIds: ['a'], clipboardEntry });
    renderHook(() => useTaskListShortcuts(options));
    press({ key: 'c', code: 'KeyC', ctrlKey: true });
    press({ key: 'x', code: 'KeyX', ctrlKey: true });
    press({ key: 'v', code: 'KeyV', ctrlKey: true });
    press({ key: 'Delete', code: 'Delete' });
    press({ key: 'p', code: 'KeyP' });
    press({ key: ' ', code: 'Space' });
    expect(options.onCopy).not.toHaveBeenCalled();
    expect(options.onPaste).not.toHaveBeenCalled();
    expect(taskListUi.getState().picker).toBeNull();
    press({ key: 'ArrowDown', code: 'ArrowDown' });
    expect(taskListUi.getState().focusedTaskId).toBe('a');
    expect(types()).not.toContain('toggleTaskSelection');
  });

  it('opens the bulk bar pickers for the selection, selecting the focused row first when needed', () => {
    const options = makeOptions();
    renderHook(() => useTaskListShortcuts(options));
    act(() => taskListUi.focusTask('b', G1));
    press({ key: 's', code: 'KeyS' });
    expect(dispatch).toHaveBeenCalledWith({ type: 'selectRange', payload: ['b'] });
    expect(taskListUi.getState().picker?.name).toBe('status');
    for (const [code, name] of [['KeyP', 'priority'], ['KeyH', 'phase'], ['KeyA', 'assignees'], ['KeyL', 'labels'], ['KeyD', 'dueDate']]) {
      press({ key: code.slice(3).toLowerCase(), code });
      expect(taskListUi.getState().picker?.name).toBe(name);
    }
    press({ key: 'Backspace', code: 'Backspace' });
    expect(taskListUi.getState().picker?.name).toBe('delete');
    press({ key: 'm', code: 'KeyM' });
    expect(options.onAssignToMe).toHaveBeenCalledWith(['b']);
  });

  it('Esc clears the selection first, then the clipboard', () => {
    const options = makeOptions({ selectedTaskIds: ['a'], clipboardEntry });
    const { rerender } = renderHook((props: UseTaskListShortcutsOptions) => useTaskListShortcuts(props), { initialProps: options });
    press({ key: 'Escape', code: 'Escape' });
    expect(types()).toEqual(['clearSelection']);
    expect(options.onClearClipboard).not.toHaveBeenCalled();
    rerender({ ...options, selectedTaskIds: [] });
    press({ key: 'Escape', code: 'Escape' });
    expect(options.onClearClipboard).toHaveBeenCalledTimes(1);
    rerender({ ...options, selectedTaskIds: [], clipboardEntry: null });
    expect(press({ key: 'Escape', code: 'Escape' }).defaultPrevented).toBe(false);
  });

  it('expands and collapses subtasks, then the group', () => {
    const options = makeOptions();
    renderHook(() => useTaskListShortcuts(options));
    act(() => taskListUi.focusTask('b', G1));
    press({ key: 'ArrowRight', code: 'ArrowRight' });
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'toggleTaskExpansion', payload: 'b' });
    act(() => taskListUi.focusTask('a', G1));
    press({ key: 'ArrowLeft', code: 'ArrowLeft' });
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'toggleTaskExpansion', payload: 'a' });
    act(() => taskListUi.focusTask('d', G2));
    press({ key: 'ArrowLeft', code: 'ArrowLeft' });
    expect(options.onToggleGroup).toHaveBeenCalledWith(G2);
  });

  it('opens the focused task, renames it with F2, and starts a new task in its group', () => {
    vi.useFakeTimers();
    const options = makeOptions();
    renderHook(() => useTaskListShortcuts(options));
    act(() => taskListUi.focusTask('d', G2));
    press({ key: 'Enter', code: 'Enter' });
    expect(types()).toEqual(['setNavigationContext', 'setSelectedTaskId', 'setShowTaskDrawer', 'fetchTask']);

    const renamed = vi.fn();
    window.addEventListener('worklenz:rename-task', renamed);
    press({ key: 'F2', code: 'F2' });
    expect((renamed.mock.calls[0][0] as CustomEvent<string>).detail).toBe('d');
    window.removeEventListener('worklenz:rename-task', renamed);

    const button = document.createElement('button');
    button.setAttribute('data-add-task-group', G2);
    button.scrollIntoView = vi.fn();
    const clicked = vi.fn();
    button.addEventListener('click', clicked);
    document.body.appendChild(button);
    press({ key: 'n', code: 'KeyN' });
    act(() => {
      vi.runAllTimers();
    });
    expect(clicked).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('is silent while typing in a field and when disabled', () => {
    const options = makeOptions({ selectedTaskIds: ['a'] });
    const { rerender } = renderHook((props: UseTaskListShortcutsOptions) => useTaskListShortcuts(props), { initialProps: options });
    const input = document.createElement('input');
    document.body.appendChild(input);
    press({ key: 'c', code: 'KeyC', ctrlKey: true }, input);
    press({ key: 'Delete', code: 'Delete' }, input);
    expect(options.onCopy).not.toHaveBeenCalled();
    expect(taskListUi.getState().picker).toBeNull();
    rerender({ ...options, enabled: false });
    press({ key: 'c', code: 'KeyC', ctrlKey: true });
    expect(options.onCopy).not.toHaveBeenCalled();
  });
});
