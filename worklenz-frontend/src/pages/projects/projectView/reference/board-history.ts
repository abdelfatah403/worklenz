/*
 * Undo / redo history for the reference board, as snapshots of the item list.
 *
 * Adapted from ArtCraft's moodboard (`canvas/MoodboardHistoryStore.ts`),
 * https://github.com/storytold/artcraft
 * Copyright (c) 2026 ArtCraft Team and the ArtCraft contributors. MIT License.
 * See THIRD_PARTY_NOTICES.md in this folder.
 */

const MAX_HISTORY = 50;

export interface BoardHistory<T> {
  /** Remembers `snapshot` (the state before a change) and drops the redo stack. */
  push: (snapshot: T) => void;
  /** Returns the state to go back to, or null when there is nothing to undo. */
  undo: (current: T) => T | null;
  redo: (current: T) => T | null;
  clear: () => void;
  /**
   * Rewrites every remembered state (undo and redo) with `update`. Used for changes that are not
   * the local user's own (live changes by other people), so stepping through history keeps them.
   */
  rebase: (update: (snapshot: T) => T) => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
}

export const createBoardHistory = <T>(): BoardHistory<T> => {
  let past: T[] = [];
  let future: T[] = [];

  return {
    push: snapshot => {
      past = [...past, snapshot];
      if (past.length > MAX_HISTORY) past.shift();
      future = [];
    },
    undo: current => {
      if (past.length === 0) return null;
      const prior = past[past.length - 1];
      past = past.slice(0, -1);
      future = [...future, current];
      return prior;
    },
    redo: current => {
      if (future.length === 0) return null;
      const next = future[future.length - 1];
      past = [...past, current];
      future = future.slice(0, -1);
      return next;
    },
    clear: () => {
      past = [];
      future = [];
    },
    rebase: update => {
      past = past.map(update);
      future = future.map(update);
    },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
  };
};
