import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const undoApi = vi.hoisted(() => ({ undo: vi.fn(), redo: vi.fn() }));
const viewAs = vi.hoisted(() => ({ active: false }));
vi.mock('@/features/undo/useProjectUndo', () => ({ useProjectUndo: () => undoApi }));
vi.mock('@/utils/view-as', () => ({ isViewAsActive: () => viewAs.active }));

import { getUndoStack } from '@/features/undo/undo-stack';
import { taskListUi } from './task-list-ui.store';
import { neighbourTab, useProjectViewShortcuts } from './useProjectViewShortcuts';

const tabs = ['tasks-list', 'board', 'reference', 'files'];
const press = (init: KeyboardEventInit) => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => {
    document.body.dispatchEvent(event);
  });
  return event;
};

beforeEach(() => {
  vi.clearAllMocks();
  viewAs.active = false;
  act(() => taskListUi.setHelpOpen(false));
});

describe('neighbourTab', () => {
  it('wraps around in both directions', () => {
    expect(neighbourTab(tabs, 'tasks-list', 1)).toBe('board');
    expect(neighbourTab(tabs, 'files', 1)).toBe('tasks-list');
    expect(neighbourTab(tabs, 'tasks-list', -1)).toBe('files');
    expect(neighbourTab(tabs, 'unknown', 1)).toBe('tasks-list');
    expect(neighbourTab([], 'x', 1)).toBeNull();
  });
});

describe('useProjectViewShortcuts', () => {
  const setup = (activeTab = 'tasks-list', extra = {}) => {
    const onTabChange = vi.fn();
    const hook = renderHook(() => useProjectViewShortcuts({ projectId: 'p1', activeTab, tabKeys: tabs, onTabChange, ...extra }));
    return { onTabChange, ...hook };
  };

  it('Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y undo and redo on the Task List and the Board (physical keys)', () => {
    setup('board');
    press({ key: 'ئ', code: 'KeyZ', ctrlKey: true });
    expect(undoApi.undo).toHaveBeenCalledTimes(1);
    press({ key: 'ئ', code: 'KeyZ', ctrlKey: true, shiftKey: true });
    press({ key: 'غ', code: 'KeyY', metaKey: true });
    expect(undoApi.redo).toHaveBeenCalledTimes(2);
  });

  it('leaves Ctrl+Z alone on tabs with their own undo (Reference board, Docs)', () => {
    setup('reference');
    const event = press({ key: 'z', code: 'KeyZ', ctrlKey: true });
    expect(undoApi.undo).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('guests and "View as" get no undo, but still the help and tab switching', () => {
    viewAs.active = true;
    const { onTabChange } = setup('tasks-list');
    press({ key: 'z', code: 'KeyZ', ctrlKey: true });
    expect(undoApi.undo).not.toHaveBeenCalled();
    press({ key: '?', code: 'Slash', shiftKey: true });
    expect(taskListUi.getState().helpOpen).toBe(true);
    act(() => taskListUi.setHelpOpen(false));
    press({ key: 'g', code: 'KeyG' });
    press({ key: 'b', code: 'KeyB' });
    expect(onTabChange).toHaveBeenCalledWith('board');
  });

  it('G then L / G then B and Ctrl+Alt+arrows switch tabs', () => {
    const { onTabChange } = setup('board');
    press({ key: 'g', code: 'KeyG' });
    press({ key: 'l', code: 'KeyL' });
    expect(onTabChange).toHaveBeenLastCalledWith('tasks-list');
    press({ key: 'ArrowRight', code: 'ArrowRight', ctrlKey: true, altKey: true });
    expect(onTabChange).toHaveBeenLastCalledWith('reference');
    press({ key: 'ArrowLeft', code: 'ArrowLeft', ctrlKey: true, altKey: true });
    expect(onTabChange).toHaveBeenLastCalledWith('tasks-list');
    // already there: nothing to do
    onTabChange.mockClear();
    press({ key: 'g', code: 'KeyG' });
    press({ key: 'b', code: 'KeyB' });
    expect(onTabChange).not.toHaveBeenCalled();
  });

  it('forgets the undo history when the user leaves the project', () => {
    const { unmount } = setup();
    const stack = getUndoStack('p1');
    stack.push({ label: 'x', undo: async () => undefined });
    expect(stack.size).toBe(1);
    unmount();
    expect(stack.size).toBe(0);
  });
});
