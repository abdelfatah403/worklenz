import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { Provider } from 'react-redux';
import { configureStore, Middleware } from '@reduxjs/toolkit';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ pasteTasks: vi.fn(), pastePhase: vi.fn(), undoPaste: vi.fn() }));
const feedback = vi.hoisted(() => ({ showSuccess: vi.fn(), showError: vi.fn(), showInfo: vi.fn() }));

vi.mock('react-i18next', async () => {
  const { mockUseTranslation } = await import('@/test/i18n-mock');
  return { useTranslation: mockUseTranslation };
});
vi.mock('@/api/clipboard/clipboard.api.service', () => ({ clipboardApiService: api }));
vi.mock('@/hooks/useAuth', () => ({ useAuthService: () => ({ getCurrentSession: () => ({ team_id: 'team-1' }) }) }));
vi.mock('@/features/task-management/task-management.slice', () => ({
  fetchTasksV3: (projectId: string) => ({ type: 'test/fetchTasksV3', payload: projectId }),
}));
vi.mock('@/features/projects/singleProject/phase/phases.slice', () => ({
  fetchPhasesByProjectId: (projectId: string) => ({ type: 'test/fetchPhases', payload: projectId }),
}));
vi.mock('@/features/task-management/selection.slice', () => ({
  clearSelection: () => ({ type: 'test/clearSelection' }),
}));
vi.mock('./clipboard-feedback', async importOriginal => {
  const original = await importOriginal<typeof import('./clipboard-feedback')>();
  return { ...original, ...feedback };
});

import clipboardReducer, { CLIPBOARD_STORAGE_KEY } from './clipboard.slice';
import { pasteTargetForGroup, useTaskClipboard } from './useTaskClipboard';
import { clearUndoStack, getUndoStack } from '@/features/undo/undo-stack';

const PHASE = '11111111-1111-4111-8111-111111111111';
const STATUS = '22222222-2222-4222-8222-222222222222';

const makeStore = () => {
  const actions: Array<{ type: string }> = [];
  const recordActions: Middleware = () => next => action => {
    actions.push(action as { type: string });
    return next(action);
  };
  const store = configureStore({
    reducer: {
      clipboardReducer,
      projectReducer: () => ({ project: { name: 'The Vie' } }),
      taskManagement: () => ({ entities: { t1: { id: 't1', title: 'Facade' }, t2: { id: 't2', name: 'Lobby' } } }),
    },
    middleware: getDefault => getDefault().concat(recordActions),
  });
  return { store, actions };
};

const setup = (projectId = 'p2') => {
  const { store, actions } = makeStore();
  const wrapper = ({ children }: { children: React.ReactNode }) => <Provider store={store}>{children}</Provider>;
  const hook = renderHook(() => useTaskClipboard(projectId), { wrapper });
  return { ...hook, store, actions };
};

const pasteResult = (overrides = {}) => ({
  done: true,
  body: {
    mode: 'copy', noop: false, task_ids: ['n1', 'n2'], count: 2, total_count: 3, attachments_copied: 0,
    source_project_ids: ['p1'], target_project_id: 'p2', target_phase_id: PHASE,
    skipped: { assignees_removed: 2, custom_columns_skipped: 0, dependencies_removed: 0, statuses_reset: 0 },
    undo_token: 'tok-1',
    ...overrides,
  },
});

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  clearUndoStack('p2');
});

describe('pasteTargetForGroup', () => {
  it('maps a group of the list to where pasted tasks go', () => {
    expect(pasteTargetForGroup('phase', PHASE)).toEqual({ phaseId: PHASE });
    expect(pasteTargetForGroup('status', STATUS)).toEqual({ group: { type: 'status', id: STATUS } });
    expect(pasteTargetForGroup('priority', STATUS)).toEqual({ group: { type: 'priority', id: STATUS } });
  });

  it('has no target for the Unmapped group, assignee groups or unknown ids', () => {
    expect(pasteTargetForGroup('phase', 'Unmapped')).toBeNull();
    expect(pasteTargetForGroup('assignee', STATUS)).toBeNull();
    expect(pasteTargetForGroup('status', 'not-an-id')).toBeNull();
    expect(pasteTargetForGroup(null, STATUS)).toBeNull();
    expect(pasteTargetForGroup('phase', null)).toBeNull();
  });
});

describe('useTaskClipboard', () => {
  it('copies the selected tasks with their names and persists the clipboard', () => {
    const { result, store } = setup('p1');
    act(() => result.current.copyTasks(['t1', 't2'], 'copy'));
    expect(store.getState().clipboardReducer.entry).toMatchObject({
      kind: 'tasks', mode: 'copy', teamId: 'team-1', projectId: 'p1', projectName: 'The Vie',
      tasks: [{ id: 't1', name: 'Facade' }, { id: 't2', name: 'Lobby' }],
    });
    expect(JSON.parse(localStorage.getItem(CLIPBOARD_STORAGE_KEY) as string).tasks).toHaveLength(2);
    expect(feedback.showInfo).toHaveBeenCalledWith('2 tasks copied');
    expect(result.current.entry?.kind).toBe('tasks');
  });

  it('pastes into a phase of the open project, refreshes, reports what was skipped and keeps a copy on the clipboard', async () => {
    const { result, store, actions } = setup('p2');
    act(() => result.current.copyTasks(['t1', 't2'], 'copy'));
    api.pasteTasks.mockResolvedValueOnce(pasteResult());

    await act(async () => {
      await result.current.pasteTasks({ phaseId: PHASE });
    });

    expect(api.pasteTasks).toHaveBeenCalledWith({
      mode: 'copy', task_ids: ['t1', 't2'], target_project_id: 'p2', target_phase_id: PHASE, target_group: null,
    });
    expect(actions.map(action => action.type)).toEqual(expect.arrayContaining(['test/fetchTasksV3', 'test/fetchPhases']));
    const toast = feedback.showSuccess.mock.calls[0][0];
    expect(toast.title).toBe('2 tasks pasted');
    expect(toast.lines).toEqual(['With 1 subtask.', '2 assignees who are not in this project were removed.']);
    expect(toast.undoEntry).toBeDefined();
    // a copy can be pasted again somewhere else
    expect(store.getState().clipboardReducer.entry).not.toBeNull();
    expect(getUndoStack('p2').size).toBe(1);
  });

  it('a pasted cut empties the clipboard and the selection', async () => {
    const { result, store, actions } = setup('p2');
    act(() => result.current.copyTasks(['t1'], 'cut'));
    api.pasteTasks.mockResolvedValueOnce(pasteResult({ mode: 'cut', count: 1, total_count: 1, task_ids: ['t1'] }));
    await act(async () => {
      await result.current.pasteTasks({ group: { type: 'status', id: STATUS } });
    });
    expect(api.pasteTasks.mock.calls[0][0]).toMatchObject({ mode: 'cut', target_group: { type: 'status', id: STATUS }, target_phase_id: null });
    expect(feedback.showSuccess.mock.calls[0][0].title).toBe('1 task moved');
    expect(store.getState().clipboardReducer.entry).toBeNull();
    expect(actions.some(action => action.type === 'test/clearSelection')).toBe(true);
  });

  it('undo calls the server with the paste token; redo pastes again', async () => {
    const { result } = setup('p2');
    act(() => result.current.copyTasks(['t1'], 'copy'));
    api.pasteTasks.mockResolvedValue(pasteResult());
    api.undoPaste.mockResolvedValue({ done: true, body: { kind: 'tasks_copy', count: 2 } });
    await act(async () => {
      await result.current.pasteTasks({});
    });

    const stack = getUndoStack('p2');
    await act(async () => {
      expect(await stack.undo()).toMatchObject({ status: 'done' });
    });
    expect(api.undoPaste).toHaveBeenCalledWith('tok-1');
    expect(stack.getSnapshot()).toMatchObject({ canUndo: false, canRedo: true });

    await act(async () => {
      await stack.redo();
    });
    expect(api.pasteTasks).toHaveBeenCalledTimes(2);
    expect(stack.getSnapshot()).toMatchObject({ canUndo: true, canRedo: false });
  });

  it('a stale undo is reported by the stack as failed and the entry is gone', async () => {
    const { result } = setup('p2');
    act(() => result.current.copyTasks(['t1'], 'copy'));
    api.pasteTasks.mockResolvedValueOnce(pasteResult());
    api.undoPaste.mockRejectedValueOnce({ response: { status: 409, data: { body: { code: 'UNDO_STALE' } } } });
    await act(async () => {
      await result.current.pasteTasks({});
    });
    const stack = getUndoStack('p2');
    await act(async () => {
      expect(await stack.undo()).toMatchObject({ status: 'failed' });
    });
    expect(stack.getSnapshot()).toMatchObject({ canUndo: false, canRedo: false });
  });

  it('a refused paste changes nothing, keeps the clipboard and explains why', async () => {
    const { result, store } = setup('p2');
    act(() => result.current.copyTasks(['t1'], 'cut'));
    api.pasteTasks.mockRejectedValueOnce({ response: { status: 403, data: { message: 'no', body: null } } });
    await act(async () => {
      await result.current.pasteTasks({ phaseId: PHASE });
    });
    expect(feedback.showError).toHaveBeenCalledWith('Could not paste', 'You do not have permission to do this here.');
    expect(feedback.showSuccess).not.toHaveBeenCalled();
    expect(store.getState().clipboardReducer.entry).not.toBeNull();
    expect(getUndoStack('p2').size).toBe(0);
  });

  it('pasting a cut where the tasks already are is a friendly no-op', async () => {
    const { result, store } = setup('p1');
    act(() => result.current.copyTasks(['t1'], 'cut'));
    api.pasteTasks.mockResolvedValueOnce(pasteResult({ noop: true, undo_token: null }));
    await act(async () => {
      await result.current.pasteTasks({});
    });
    expect(feedback.showInfo).toHaveBeenLastCalledWith(expect.stringContaining('already here'));
    expect(store.getState().clipboardReducer.entry).not.toBeNull();
    expect(getUndoStack('p1').size).toBe(0);
    clearUndoStack('p1');
  });

  it('Ctrl+D duplicates in place without touching the clipboard', async () => {
    const { result, store } = setup('p2');
    api.pasteTasks.mockResolvedValueOnce(pasteResult({ skipped: { assignees_removed: 0, custom_columns_skipped: 0, dependencies_removed: 0, statuses_reset: 0 }, total_count: 2 }));
    await act(async () => {
      await result.current.duplicateTasks(['t1', 't2']);
    });
    expect(api.pasteTasks).toHaveBeenCalledWith({ mode: 'copy', task_ids: ['t1', 't2'], target_project_id: 'p2', target_phase_id: null, target_group: null });
    expect(feedback.showSuccess.mock.calls[0][0].title).toBe('2 tasks duplicated');
    expect(store.getState().clipboardReducer.entry).toBeNull();
  });

  it('copies and pastes a phase', async () => {
    const { result, store } = setup('p2');
    act(() => result.current.copyPhase(PHASE, 'Design', 'cut'));
    expect(store.getState().clipboardReducer.entry).toMatchObject({ kind: 'phase', mode: 'cut', phaseId: PHASE, phaseName: 'Design' });
    api.pastePhase.mockResolvedValueOnce({
      done: true,
      body: {
        mode: 'cut', noop: false, phase_id: PHASE, phase_name: 'Design (copy)', renamed: true, phase_assignees_removed: 1,
        tasks: { total_count: 4, count: 2, skipped: { assignees_removed: 0, custom_columns_skipped: 1, dependencies_removed: 0, statuses_reset: 0 } },
        source_project_id: 'p1', target_project_id: 'p2', undo_token: 'tok-9',
      },
    });
    await act(async () => {
      await result.current.paste({});
    });
    expect(api.pastePhase).toHaveBeenCalledWith({ mode: 'cut', phase_id: PHASE, target_project_id: 'p2' });
    const toast = feedback.showSuccess.mock.calls[0][0];
    expect(toast.title).toBe('Phase "Design (copy)" moved here');
    expect(toast.lines).toEqual([
      'With 4 tasks.',
      '1 custom column does not exist here, so its values were left out.',
      '1 phase assignee was not kept: this project does not use phase assignees.',
    ]);
    expect(store.getState().clipboardReducer.entry).toBeNull();
    expect(getUndoStack('p2').size).toBe(1);
  });

  it('says so when there is nothing to paste, and ignores a clipboard of another team', async () => {
    const { result } = setup('p2');
    await act(async () => {
      await result.current.paste({});
    });
    expect(feedback.showInfo).toHaveBeenCalledWith('Nothing to paste. Copy or cut tasks first.');
    expect(api.pasteTasks).not.toHaveBeenCalled();

    localStorage.setItem(CLIPBOARD_STORAGE_KEY, JSON.stringify({ kind: 'tasks', mode: 'copy', teamId: 'other-team', projectId: 'x', tasks: [{ id: 'z', name: 'z' }], at: Date.now() }));
    const { store } = makeStore();
    store.dispatch({ type: 'clipboard/syncClipboard', payload: JSON.parse(localStorage.getItem(CLIPBOARD_STORAGE_KEY) as string) });
    const wrapper = ({ children }: { children: React.ReactNode }) => <Provider store={store}>{children}</Provider>;
    const other = renderHook(() => useTaskClipboard('p2'), { wrapper });
    expect(other.result.current.entry).toBeNull();
  });
});
