import { useSyncExternalStore } from 'react';

/**
 * Undo / redo for the project task views (Ctrl+Z).
 *
 * One stack per project, in memory only: it is gone on reload and cleared when the user leaves the
 * project. An entry knows how to reverse its action by calling the server (which checks permissions
 * again). If the reversal fails (someone changed or deleted the items meanwhile), the entry is
 * dropped: an undo is never half applied and never retried blindly.
 */

export const UNDO_LIMIT = 20;

export interface UndoEntry {
  /** Shown in toasts: "Undone: Paste 3 tasks". */
  label: string;
  undo: () => Promise<void>;
  /** Performs the action again. It pushes its own fresh undo entry. */
  redo?: () => Promise<void>;
}

export interface UndoSnapshot {
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  busy: boolean;
}

export type UndoResult =
  | { status: 'done'; label: string }
  | { status: 'empty' }
  | { status: 'busy' }
  | { status: 'failed'; label: string; error: unknown };

const EMPTY: UndoSnapshot = { canUndo: false, canRedo: false, undoLabel: null, redoLabel: null, busy: false };

export class UndoStack {
  private undoEntries: UndoEntry[] = [];
  private redoEntries: UndoEntry[] = [];
  private busy = false;
  private redoing = false;
  private listeners = new Set<() => void>();
  private snapshot: UndoSnapshot = EMPTY;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): UndoSnapshot => this.snapshot;

  private emit() {
    const undoTop = this.undoEntries[this.undoEntries.length - 1];
    const redoTop = this.redoEntries[this.redoEntries.length - 1];
    this.snapshot = {
      canUndo: !!undoTop,
      canRedo: !!redoTop,
      undoLabel: undoTop?.label ?? null,
      redoLabel: redoTop?.label ?? null,
      busy: this.busy,
    };
    this.listeners.forEach(listener => listener());
  }

  /** Records a finished action. A new action (not a redo) invalidates what could be redone. */
  push(entry: UndoEntry): void {
    this.undoEntries.push(entry);
    if (this.undoEntries.length > UNDO_LIMIT) this.undoEntries.shift();
    if (!this.redoing) this.redoEntries = [];
    this.emit();
  }

  /** Removes a specific entry (its toast "Undo" button was used, or it became impossible). */
  remove(entry: UndoEntry): void {
    this.undoEntries = this.undoEntries.filter(item => item !== entry);
    this.emit();
  }

  has(entry: UndoEntry): boolean {
    return this.undoEntries.includes(entry);
  }

  /** Undoes the most recent action, or the given one (from its toast). */
  async undo(entry?: UndoEntry): Promise<UndoResult> {
    if (this.busy) return { status: 'busy' };
    const target = entry ?? this.undoEntries[this.undoEntries.length - 1];
    if (!target || !this.undoEntries.includes(target)) return { status: 'empty' };

    // The entry leaves the stack before the call: success or failure, it is never applied twice.
    this.undoEntries = this.undoEntries.filter(item => item !== target);
    this.busy = true;
    this.emit();
    try {
      await target.undo();
      if (target.redo) {
        this.redoEntries.push(target);
        if (this.redoEntries.length > UNDO_LIMIT) this.redoEntries.shift();
      }
      return { status: 'done', label: target.label };
    } catch (error) {
      return { status: 'failed', label: target.label, error };
    } finally {
      this.busy = false;
      this.emit();
    }
  }

  async redo(): Promise<UndoResult> {
    if (this.busy) return { status: 'busy' };
    const target = this.redoEntries.pop();
    if (!target?.redo) {
      this.emit();
      return { status: 'empty' };
    }
    this.busy = true;
    this.redoing = true;
    this.emit();
    try {
      await target.redo();
      return { status: 'done', label: target.label };
    } catch (error) {
      return { status: 'failed', label: target.label, error };
    } finally {
      this.busy = false;
      this.redoing = false;
      this.emit();
    }
  }

  clear(): void {
    this.undoEntries = [];
    this.redoEntries = [];
    this.emit();
  }

  get size(): number {
    return this.undoEntries.length;
  }
}

const stacks = new Map<string, UndoStack>();

export const getUndoStack = (projectId: string): UndoStack => {
  let stack = stacks.get(projectId);
  if (!stack) {
    stack = new UndoStack();
    stacks.set(projectId, stack);
  }
  return stack;
};

/** Leaving a project forgets its undo history. */
export const clearUndoStack = (projectId: string): void => {
  stacks.get(projectId)?.clear();
  stacks.delete(projectId);
};

export const useUndoSnapshot = (projectId: string | undefined): UndoSnapshot => {
  const stack = projectId ? getUndoStack(projectId) : null;
  return useSyncExternalStore(
    stack ? stack.subscribe : () => () => undefined,
    stack ? stack.getSnapshot : () => EMPTY,
    stack ? stack.getSnapshot : () => EMPTY
  );
};
