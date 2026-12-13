import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import type { RootState } from '@/app/store';

/**
 * The Worklenz clipboard: what the user copied or cut (tasks, a phase, or a project), kept in
 * Redux and mirrored to localStorage so it is still there after opening another project.
 * It is NOT the operating system clipboard: only ids and names are stored, and Paste asks the
 * server to do the work (which checks permissions again).
 */

export type ClipboardMode = 'copy' | 'cut';

export interface ClipboardTask {
  id: string;
  name: string;
}

interface ClipboardBase {
  mode: ClipboardMode;
  teamId: string;
  projectId: string;
  projectName?: string;
  at: number;
}

export interface TasksClipboardEntry extends ClipboardBase {
  kind: 'tasks';
  tasks: ClipboardTask[];
}

export interface PhaseClipboardEntry extends ClipboardBase {
  kind: 'phase';
  phaseId: string;
  phaseName: string;
}

export interface ProjectClipboardEntry extends ClipboardBase {
  kind: 'project';
  mode: 'cut';
  categoryId: string | null;
}

export type ClipboardEntry = TasksClipboardEntry | PhaseClipboardEntry | ProjectClipboardEntry;

export interface ClipboardState {
  entry: ClipboardEntry | null;
}

export const CLIPBOARD_STORAGE_KEY = 'worklenz.clipboard.v1';
/** A forgotten clipboard does not live forever. */
export const CLIPBOARD_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const isEntry = (value: unknown): value is ClipboardEntry => {
  if (typeof value !== 'object' || value === null) return false;
  const entry = value as Record<string, unknown>;
  if (entry.mode !== 'copy' && entry.mode !== 'cut') return false;
  if (typeof entry.teamId !== 'string' || typeof entry.projectId !== 'string') return false;
  if (typeof entry.at !== 'number') return false;
  if (entry.kind === 'tasks') {
    return (
      Array.isArray(entry.tasks) &&
      entry.tasks.length > 0 &&
      entry.tasks.every(
        task => typeof task === 'object' && task !== null && typeof (task as ClipboardTask).id === 'string'
      )
    );
  }
  if (entry.kind === 'phase') return typeof entry.phaseId === 'string';
  if (entry.kind === 'project') return entry.mode === 'cut';
  return false;
};

export const loadClipboard = (now = Date.now()): ClipboardEntry | null => {
  try {
    const raw = localStorage.getItem(CLIPBOARD_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isEntry(parsed) || now - parsed.at > CLIPBOARD_MAX_AGE_MS) {
      localStorage.removeItem(CLIPBOARD_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
};

const persist = (entry: ClipboardEntry | null) => {
  try {
    if (entry) localStorage.setItem(CLIPBOARD_STORAGE_KEY, JSON.stringify(entry));
    else localStorage.removeItem(CLIPBOARD_STORAGE_KEY);
  } catch {
    // Storage unavailable (private mode, quota): the clipboard still works for this page.
  }
};

const initialState: ClipboardState = { entry: loadClipboard() };

const clipboardSlice = createSlice({
  name: 'clipboard',
  initialState,
  reducers: {
    setClipboard: (state, action: PayloadAction<ClipboardEntry>) => {
      state.entry = action.payload;
      persist(action.payload);
    },
    clearClipboard: state => {
      state.entry = null;
      persist(null);
    },
    /** Another tab changed the clipboard (storage event). */
    syncClipboard: (state, action: PayloadAction<ClipboardEntry | null>) => {
      state.entry = action.payload;
    },
  },
});

export const { setClipboard, clearClipboard, syncClipboard } = clipboardSlice.actions;

export const selectClipboardEntry = (state: RootState): ClipboardEntry | null =>
  (state.clipboardReducer as ClipboardState | undefined)?.entry ?? null;

/** The clipboard as usable by this team: an entry from another team is ignored. */
export const clipboardForTeam = (entry: ClipboardEntry | null, teamId?: string | null): ClipboardEntry | null =>
  entry && teamId && entry.teamId === teamId ? entry : null;

const EMPTY_IDS: string[] = [];
let lastCutEntry: ClipboardEntry | null = null;
let lastCutIds: string[] = EMPTY_IDS;

/** Ids of the tasks waiting to be moved (shown dimmed until pasted). Stable reference per entry. */
export const selectCutTaskIds = (state: RootState): string[] => {
  const entry = selectClipboardEntry(state);
  if (!entry || entry.kind !== 'tasks' || entry.mode !== 'cut') return EMPTY_IDS;
  if (entry !== lastCutEntry) {
    lastCutEntry = entry;
    lastCutIds = entry.tasks.map(task => task.id);
  }
  return lastCutIds;
};

export const selectIsTaskCut = (state: RootState, taskId: string): boolean =>
  selectCutTaskIds(state).includes(taskId);

export const selectCutPhaseId = (state: RootState): string | null => {
  const entry = selectClipboardEntry(state);
  return entry?.kind === 'phase' && entry.mode === 'cut' ? entry.phaseId : null;
};

export default clipboardSlice.reducer;
