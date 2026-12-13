import { beforeEach, describe, expect, it } from 'vitest';
import reducer, {
  CLIPBOARD_MAX_AGE_MS,
  CLIPBOARD_STORAGE_KEY,
  ClipboardEntry,
  clearClipboard,
  clipboardForTeam,
  loadClipboard,
  selectCutPhaseId,
  selectCutTaskIds,
  selectIsTaskCut,
  setClipboard,
  syncClipboard,
} from './clipboard.slice';
import type { RootState } from '@/app/store';

const tasksEntry = (mode: 'copy' | 'cut' = 'copy'): ClipboardEntry => ({
  kind: 'tasks',
  mode,
  teamId: 'team-1',
  projectId: 'p1',
  projectName: 'The Vie',
  tasks: [
    { id: 't1', name: 'Facade' },
    { id: 't2', name: 'Lobby' },
  ],
  at: Date.now(),
});
const stateOf = (entry: ClipboardEntry | null) => ({ clipboardReducer: { entry } }) as unknown as RootState;

beforeEach(() => localStorage.clear());

describe('clipboard slice', () => {
  it('keeps the copied tasks and mirrors them to localStorage', () => {
    const entry = tasksEntry();
    const state = reducer({ entry: null }, setClipboard(entry));
    expect(state.entry).toEqual(entry);
    expect(JSON.parse(localStorage.getItem(CLIPBOARD_STORAGE_KEY) as string)).toEqual(entry);
  });

  it('survives a reload / another project: the entry is read back from storage', () => {
    reducer({ entry: null }, setClipboard(tasksEntry('cut')));
    const loaded = loadClipboard();
    expect(loaded).toMatchObject({ kind: 'tasks', mode: 'cut', projectId: 'p1' });
  });

  it('clear empties the state and the storage', () => {
    const state = reducer({ entry: tasksEntry() }, clearClipboard());
    expect(state.entry).toBeNull();
    expect(localStorage.getItem(CLIPBOARD_STORAGE_KEY)).toBeNull();
  });

  it('replaces the previous entry (one clipboard, like the system one)', () => {
    let state = reducer({ entry: null }, setClipboard(tasksEntry()));
    const phase: ClipboardEntry = { kind: 'phase', mode: 'cut', teamId: 'team-1', projectId: 'p1', phaseId: 'ph1', phaseName: 'Design', at: Date.now() };
    state = reducer(state, setClipboard(phase));
    expect(state.entry).toEqual(phase);
  });

  it('ignores stored garbage and expired entries', () => {
    localStorage.setItem(CLIPBOARD_STORAGE_KEY, '{not json');
    expect(loadClipboard()).toBeNull();
    localStorage.setItem(CLIPBOARD_STORAGE_KEY, JSON.stringify({ kind: 'tasks', mode: 'copy', tasks: [] }));
    expect(loadClipboard()).toBeNull();
    localStorage.setItem(CLIPBOARD_STORAGE_KEY, JSON.stringify({ ...tasksEntry(), mode: 'steal' }));
    expect(loadClipboard()).toBeNull();
    const old = { ...tasksEntry(), at: Date.now() - CLIPBOARD_MAX_AGE_MS - 1 };
    localStorage.setItem(CLIPBOARD_STORAGE_KEY, JSON.stringify(old));
    expect(loadClipboard()).toBeNull();
    expect(localStorage.getItem(CLIPBOARD_STORAGE_KEY)).toBeNull();
  });

  it('syncs from another tab without writing back', () => {
    const state = reducer({ entry: tasksEntry() }, syncClipboard(null));
    expect(state.entry).toBeNull();
  });

  it('is only usable inside the team it was copied in', () => {
    const entry = tasksEntry();
    expect(clipboardForTeam(entry, 'team-1')).toBe(entry);
    expect(clipboardForTeam(entry, 'team-2')).toBeNull();
    expect(clipboardForTeam(entry, undefined)).toBeNull();
    expect(clipboardForTeam(null, 'team-1')).toBeNull();
  });

  it('knows which tasks and phase are cut (shown dimmed until pasted)', () => {
    const cut = stateOf(tasksEntry('cut'));
    expect(selectCutTaskIds(cut)).toEqual(['t1', 't2']);
    // stable reference for the same entry (no needless re-renders)
    expect(selectCutTaskIds(cut)).toBe(selectCutTaskIds(cut));
    expect(selectIsTaskCut(cut, 't1')).toBe(true);
    expect(selectIsTaskCut(cut, 't9')).toBe(false);
    expect(selectCutTaskIds(stateOf(tasksEntry('copy')))).toEqual([]);
    expect(selectCutTaskIds(stateOf(null))).toEqual([]);
    const phase = stateOf({ kind: 'phase', mode: 'cut', teamId: 't', projectId: 'p', phaseId: 'ph1', phaseName: 'x', at: 1 });
    expect(selectCutPhaseId(phase)).toBe('ph1');
    expect(selectCutPhaseId(cut)).toBeNull();
  });
});
