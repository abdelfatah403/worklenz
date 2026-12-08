import { useCallback, useEffect, useRef, useState } from 'react';

import projectReferenceBoardApiService from '@/api/projects/project-reference-board.api.service';
import {
  IReferenceComment,
  IReferenceItem,
  IReferenceItemPatch,
} from '@/types/project/reference-board.types';
import logger from '@/utils/errorLogger';

const SAVE_DELAY_MS = 400;

/**
 * Loads a project's reference board and keeps it in sync with the server.
 * Changes are applied locally first; writes are sent in order, with rapid
 * updates (drag, resize, typing) merged into one request.
 */
export const useReferenceBoard = (projectId: string | null, onSaveError: () => void) => {
  const [items, setItemsState] = useState<IReferenceItem[]>([]);
  // Always the latest list, also between renders (several changes in one tick).
  const itemsRef = useRef<IReferenceItem[]>([]);
  const setItems = useCallback((update: (prev: IReferenceItem[]) => IReferenceItem[]) => {
    itemsRef.current = update(itemsRef.current);
    setItemsState(itemsRef.current);
  }, []);
  const [comments, setComments] = useState<IReferenceComment[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);

  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const pendingRef = useRef<Map<string, IReferenceItemPatch>>(new Map());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onSaveErrorRef = useRef(onSaveError);
  useEffect(() => {
    onSaveErrorRef.current = onSaveError;
  }, [onSaveError]);

  /** Runs writes one after another so the server sees them in the order they happened. */
  const enqueue = useCallback(<T>(task: () => Promise<T>): Promise<T | null> => {
    const run = queueRef.current.then(task).catch(error => {
      logger.error('Reference board save failed', error);
      onSaveErrorRef.current();
      return null;
    });
    queueRef.current = run;
    return run;
  }, []);

  const flush = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    if (!projectId || !pendingRef.current.size) return;
    const patches = [...pendingRef.current.values()];
    pendingRef.current = new Map();
    void enqueue(async () => {
      const res = await projectReferenceBoardApiService.updateItems(projectId, patches);
      if (!res.done) throw new Error(res.message || 'Update failed');
    });
  }, [enqueue, projectId]);

  const reload = useCallback(async () => {
    if (!projectId) return;
    setIsLoading(true);
    setHasError(false);
    try {
      await queueRef.current;
      const res = await projectReferenceBoardApiService.get(projectId);
      if (!res.done) throw new Error(res.message || 'Failed to load board');
      setItems(() => res.body.items ?? []);
      setComments(res.body.comments ?? []);
    } catch (error) {
      logger.error('Error loading reference board', error);
      setHasError(true);
    } finally {
      setIsLoading(false);
    }
  }, [projectId, setItems]);

  // Send anything still waiting when the tab is left.
  useEffect(() => flush, [flush]);

  const addItems = useCallback(
    (newItems: IReferenceItem[]) => {
      if (!projectId || !newItems.length) return Promise.resolve(null);
      setItems(prev => [...prev, ...newItems]);
      return enqueue(async () => {
        const res = await projectReferenceBoardApiService.createItems(projectId, newItems);
        if (!res.done) throw new Error(res.message || 'Create failed');
        return res.body;
      });
    },
    [enqueue, projectId, setItems]
  );

  /** Applies patches locally; with `persist` they are also saved (debounced). */
  const patchItems = useCallback(
    (patches: IReferenceItemPatch[], persist = true) => {
      if (!patches.length) return;
      const byId = new Map(patches.map(p => [p.id, p]));
      setItems(prev =>
        prev.map(item => {
          const patch = byId.get(item.id);
          return patch ? { ...item, ...patch, data: patch.data ?? item.data } : item;
        })
      );
      if (!persist) return;
      for (const patch of patches) {
        pendingRef.current.set(patch.id, { ...pendingRef.current.get(patch.id), ...patch });
      }
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(flush, SAVE_DELAY_MS);
    },
    [flush, setItems]
  );

  const removeItems = useCallback(
    (ids: string[]) => {
      if (!projectId || !ids.length) return;
      const idSet = new Set(ids);
      ids.forEach(id => pendingRef.current.delete(id));
      setItems(prev => prev.filter(item => !idSet.has(item.id)));
      // Anything still waiting to be saved for other items goes first, in order.
      flush();
      void enqueue(async () => {
        const res = await projectReferenceBoardApiService.deleteItems(projectId, ids);
        if (!res.done) throw new Error(res.message || 'Delete failed');
      });
    },
    [enqueue, flush, projectId, setItems]
  );

  /** Makes the board equal to `target` (used by undo / redo). */
  const replaceItems = useCallback(
    (target: IReferenceItem[]) => {
      const current = new Map(itemsRef.current.map(item => [item.id, item]));
      const wanted = new Map(target.map(item => [item.id, item]));
      const toRemove = [...current.keys()].filter(id => !wanted.has(id));
      const toAdd = target.filter(item => !current.has(item.id));
      const toPatch = target
        .filter(item => current.has(item.id) && current.get(item.id) !== item)
        .map(({ id, x, y, width, height, z_index, data }) => ({ id, x, y, width, height, z_index, data }));
      if (toRemove.length) removeItems(toRemove);
      if (toAdd.length) void addItems(toAdd);
      if (toPatch.length) patchItems(toPatch);
    },
    [addItems, patchItems, removeItems]
  );

  const addComment = useCallback(
    async (body: string, position: { x: number; y: number } | null, parentId: string | null) => {
      if (!projectId) return null;
      const res = await projectReferenceBoardApiService.createComment(projectId, {
        body,
        parent_id: parentId,
        ...position,
      });
      if (!res.done) throw new Error(res.message || 'Comment failed');
      setComments(prev => [...prev, res.body]);
      return res.body;
    },
    [projectId]
  );

  const setCommentResolved = useCallback(
    async (commentId: string, isResolved: boolean) => {
      if (!projectId) return;
      const res = await projectReferenceBoardApiService.updateComment(projectId, commentId, {
        is_resolved: isResolved,
      });
      if (!res.done) throw new Error(res.message || 'Comment update failed');
      setComments(prev => prev.map(c => (c.id === commentId ? res.body : c)));
    },
    [projectId]
  );

  const removeComment = useCallback(
    async (commentId: string) => {
      if (!projectId) return;
      const res = await projectReferenceBoardApiService.deleteComment(projectId, commentId);
      if (!res.done) throw new Error(res.message || 'Comment delete failed');
      setComments(prev => prev.filter(c => c.id !== commentId && c.parent_id !== commentId));
    },
    [projectId]
  );

  return {
    items,
    itemsRef,
    comments,
    isLoading,
    hasError,
    reload,
    addItems,
    patchItems,
    removeItems,
    replaceItems,
    addComment,
    setCommentResolved,
    removeComment,
  };
};
