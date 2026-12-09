import { useCallback, useEffect, useRef, useState } from 'react';

import projectReferenceBoardApiService from '@/api/projects/project-reference-board.api.service';
import {
  IReferenceComment,
  IReferenceItem,
  IReferenceItemPatch,
  IReferenceUploader,
} from '@/types/project/reference-board.types';
import logger from '@/utils/errorLogger';
import { PinHosts, findPinHosts, followHosts } from './board-pins';

const SAVE_DELAY_MS = 400;

/**
 * Loads a project's reference board and keeps it in sync with the server.
 * Changes are applied locally first; writes are sent in order, with rapid
 * updates (drag, resize, typing) merged into one request.
 * Items added here are shown as added by `uploader` (the signed-in user), as the server records them.
 */
export const useReferenceBoard = (
  projectId: string | null,
  onSaveError: () => void,
  uploader: IReferenceUploader | null = null
) => {
  const [items, setItemsState] = useState<IReferenceItem[]>([]);
  // Always the latest list, also between renders (several changes in one tick).
  const itemsRef = useRef<IReferenceItem[]>([]);
  const setItems = useCallback((update: (prev: IReferenceItem[]) => IReferenceItem[]) => {
    itemsRef.current = update(itemsRef.current);
    setItemsState(itemsRef.current);
  }, []);
  const [comments, setCommentsState] = useState<IReferenceComment[]>([]);
  const commentsRef = useRef<IReferenceComment[]>([]);
  const setComments = useCallback(
    (update: IReferenceComment[] | ((prev: IReferenceComment[]) => IReferenceComment[])) => {
      commentsRef.current = typeof update === 'function' ? update(commentsRef.current) : update;
      setCommentsState(commentsRef.current);
    },
    []
  );
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);

  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const pendingRef = useRef<Map<string, IReferenceItemPatch>>(new Map());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Comment pins moved along with their item and not saved yet.
  const movedPinsRef = useRef<Set<string>>(new Set());
  // Which item each pin rides on, fixed for the length of one drag.
  const rideRef = useRef<{ key: string; hosts: PinHosts } | null>(null);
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
    if (!projectId) return;
    if (pendingRef.current.size) {
      const patches = [...pendingRef.current.values()];
      pendingRef.current = new Map();
      void enqueue(async () => {
        const res = await projectReferenceBoardApiService.updateItems(projectId, patches);
        if (!res.done) throw new Error(res.message || 'Update failed');
      });
    }
    if (movedPinsRef.current.size) {
      const moved = movedPinsRef.current;
      movedPinsRef.current = new Set();
      // Only pins that still exist: a thread may have been deleted meanwhile.
      const pins = commentsRef.current.filter(c => moved.has(c.id)).map(({ id, x, y }) => ({ id, x, y }));
      if (pins.length) {
        void enqueue(async () => {
          for (const pin of pins) {
            const res = await projectReferenceBoardApiService.updateComment(projectId, pin.id, {
              x: pin.x,
              y: pin.y,
            });
            if (!res.done) throw new Error(res.message || 'Comment update failed');
          }
        });
      }
    }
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
  }, [projectId, setComments, setItems]);

  // Send anything still waiting when the tab is left.
  useEffect(() => flush, [flush]);

  const addItems = useCallback(
    (newItems: IReferenceItem[]) => {
      if (!projectId || !newItems.length) return Promise.resolve(null);
      // The server records the signed-in user as the one who added them, and now as the time.
      const createdAt = new Date().toISOString();
      const added = uploader
        ? newItems.map(item => ({
            ...item,
            created_by: uploader.id,
            created_by_name: uploader.name,
            created_by_avatar: uploader.avatar,
            created_at: createdAt,
          }))
        : newItems;
      setItems(prev => [...prev, ...added]);
      return enqueue(async () => {
        const res = await projectReferenceBoardApiService.createItems(projectId, newItems);
        if (!res.done) throw new Error(res.message || 'Create failed');
        return res.body;
      });
    },
    [enqueue, projectId, setItems, uploader]
  );

  /** Applies patches locally; with `persist` they are also saved (debounced). */
  const patchItems = useCallback(
    (patches: IReferenceItemPatch[], persist = true) => {
      if (!patches.length) return;
      const byId = new Map(patches.map(p => [p.id, p]));

      // Comment pins travel with the item they sit on.
      const isGeometry = patches.some(
        p => p.x !== undefined || p.y !== undefined || p.width !== undefined || p.height !== undefined
      );
      if (isGeometry) {
        // A drag sends many unsaved patches for the same items. The pin-to-item pairing is
        // decided at its first patch, so a pin is not left behind when its image passes
        // under another item on the way.
        const key = [...byId.keys()].sort().join(',');
        const hosts =
          rideRef.current?.key === key
            ? rideRef.current.hosts
            : findPinHosts(itemsRef.current, commentsRef.current);
        rideRef.current = persist ? null : { key, hosts };
        const moves = followHosts(itemsRef.current, patches, commentsRef.current, hosts);
        if (moves.size) {
          setComments(prev => prev.map(c => (moves.has(c.id) ? { ...c, ...moves.get(c.id) } : c)));
          moves.forEach((_, id) => movedPinsRef.current.add(id));
        }
      }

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
    [flush, setComments, setItems]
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
    [projectId, setComments]
  );

  const setCommentResolved = useCallback(
    async (commentId: string, isResolved: boolean) => {
      if (!projectId) return;
      const res = await projectReferenceBoardApiService.updateComment(projectId, commentId, {
        is_resolved: isResolved,
      });
      if (!res.done) throw new Error(res.message || 'Comment update failed');
      // Keep the local position: the pin may have moved with its item and not be saved yet.
      setComments(prev => prev.map(c => (c.id === commentId ? { ...res.body, x: c.x, y: c.y } : c)));
    },
    [projectId, setComments]
  );

  const removeComment = useCallback(
    async (commentId: string) => {
      if (!projectId) return;
      const res = await projectReferenceBoardApiService.deleteComment(projectId, commentId);
      if (!res.done) throw new Error(res.message || 'Comment delete failed');
      setComments(prev => prev.filter(c => c.id !== commentId && c.parent_id !== commentId));
    },
    [projectId, setComments]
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
