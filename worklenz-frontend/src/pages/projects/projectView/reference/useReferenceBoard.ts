import { MutableRefObject, useCallback, useEffect, useRef, useState } from 'react';

import projectReferenceBoardApiService from '@/api/projects/project-reference-board.api.service';
import {
  IReferenceComment,
  IReferenceItem,
  IReferenceItemData,
  IReferenceItemPatch,
  IReferenceUploader,
} from '@/types/project/reference-board.types';
import logger from '@/utils/errorLogger';
import { PinHosts, findPinHosts, followHosts } from './board-pins';
import { mergeLayoutData } from './board-layouts';
import {
  IBoardChangeMessage,
  IRemoteItemsChange,
  applyRemoteItems,
  isEmptyChange,
  isSameItemContent,
  reconcileComments,
  reconcileItems,
  removeRemoteComment,
  removeRemoteItems,
  upsertRemoteComment,
  validItemRows,
} from './board-live-sync';

const SAVE_DELAY_MS = 400;

/** What the board screen tells the hook about live changes by other people (see board-live-sync.ts). */
export interface IBoardLiveHandlers {
  /** True while the local user is dragging, resizing or typing in this item: remote rows for it wait. */
  isItemBusy?: (id: string) => boolean;
  /** Called after other people's changes were applied to the items (never for the local user's own). */
  onRemoteChange?: (change: IRemoteItemsChange) => void;
}

/**
 * Loads a project's reference board and keeps it in sync with the server.
 * Changes are applied locally first; writes are sent in order, with rapid
 * updates (drag, resize, typing) merged into one request.
 * Items added here are shown as added by `uploader` (the signed-in user), as the server records them.
 * What other people save arrives through `applyRemoteChange` (live) and `reconcile` (after a
 * reconnect); `live` lets the screen hold those back for an item the user is working on.
 */
export const useReferenceBoard = (
  projectId: string | null,
  onSaveError: () => void,
  uploader: IReferenceUploader | null = null,
  live?: MutableRefObject<IBoardLiveHandlers>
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
  // Live sync bookkeeping (see board-live-sync.ts).
  // Update batches sent to the server and not answered yet.
  const sendingRef = useRef<Set<IReferenceItemPatch[]>>(new Set());
  // Remote rows waiting for the local user to finish a gesture on their item.
  const heldRef = useRef<Map<string, IReferenceItem>>(new Map());
  // Items deleted here: a late remote update must not bring them back.
  const removedLocallyRef = useRef<Set<string>>(new Set());
  // What happened while a reconcile was fetching the board; its (older) copy must not undo it.
  const sinceRef = useRef<{
    created: Set<string>;
    removed: Set<string>;
    patched: Map<string, Set<string>>;
    remote: Set<string>;
  } | null>(null);
  // A layout's content as it was before the local user's unsaved change to it: the common
  // starting point for merging that change with somebody else's, slot by slot.
  const baseDataRef = useRef<Map<string, IReferenceItemData>>(new Map());
  const hasLoadedRef = useRef(false);
  const [reconcileTick, setReconcileTick] = useState(0);
  const isReconcilingRef = useRef(false);
  const wantsReconcileRef = useRef(false);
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
      sendingRef.current.add(patches);
      void enqueue(async () => {
        try {
          const res = await projectReferenceBoardApiService.updateItems(projectId, patches);
          if (!res.done) throw new Error(res.message || 'Update failed');
        } finally {
          sendingRef.current.delete(patches);
          // Saved, and nothing newer is waiting: the next merge starts from the saved content.
          for (const patch of patches) {
            if (patch.data === undefined || pendingRef.current.get(patch.id)?.data !== undefined) continue;
            const isStillSending = [...sendingRef.current].some(batch =>
              batch.some(other => other.id === patch.id && other.data !== undefined)
            );
            if (!isStillSending) baseDataRef.current.delete(patch.id);
          }
        }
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
      heldRef.current = new Map();
      baseDataRef.current = new Map();
      removedLocallyRef.current = new Set();
      hasLoadedRef.current = true;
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
      for (const item of newItems) {
        removedLocallyRef.current.delete(item.id);
        sinceRef.current?.created.add(item.id);
      }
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
    (allPatches: IReferenceItemPatch[], persist = true) => {
      // An item somebody else deleted meanwhile (during a drag, or before an undo) is left alone.
      const existing = new Set(itemsRef.current.map(item => item.id));
      const patches = allPatches.every(p => existing.has(p.id)) ? allPatches : allPatches.filter(p => existing.has(p.id));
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
          if (!patch) return item;
          if (patch.data !== undefined && item.type === 'layout' && !baseDataRef.current.has(item.id)) {
            baseDataRef.current.set(item.id, item.data);
          }
          return { ...item, ...patch, data: patch.data ?? item.data };
        })
      );
      if (!persist) return;
      for (const patch of patches) {
        pendingRef.current.set(patch.id, { ...pendingRef.current.get(patch.id), ...patch });
        const since = sinceRef.current;
        if (since) {
          const fields = since.patched.get(patch.id) ?? new Set<string>();
          Object.keys(patch).forEach(field => fields.add(field));
          since.patched.set(patch.id, fields);
        }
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
      ids.forEach(id => {
        pendingRef.current.delete(id);
        heldRef.current.delete(id);
        removedLocallyRef.current.add(id);
        sinceRef.current?.removed.add(id);
      });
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
        .filter(item => {
          const now = current.get(item.id);
          return now !== undefined && !isSameItemContent(now, item);
        })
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

  // ---- Live sync: what other people saved ---------------------------------

  /** Fields of an item changed here whose save has not been answered yet (they win over a remote row). */
  const unsavedFields = useCallback((id: string): ReadonlySet<string> | undefined => {
    const fields = new Set<string>();
    const collect = (patch: IReferenceItemPatch | undefined) => {
      if (patch) Object.keys(patch).forEach(field => field !== 'id' && fields.add(field));
    };
    collect(pendingRef.current.get(id));
    sendingRef.current.forEach(batch => batch.forEach(patch => patch.id === id && collect(patch)));
    sinceRef.current?.patched.get(id)?.forEach(field => fields.add(field));
    return fields.size ? fields : undefined;
  }, []);

  const notifyRemote = useCallback(
    (change: IRemoteItemsChange) => {
      if (!isEmptyChange(change)) live?.current.onRemoteChange?.(change);
    },
    [live]
  );

  /** Applies saved rows from the server; rows of an item the user is working on wait in `heldRef`. */
  const applyRows = useCallback(
    (rows: IReferenceItem[], forceIds?: ReadonlySet<string>) => {
      // Layouts changed both here (not saved yet) and by the other person, merged slot by slot.
      const resave: IReferenceItemPatch[] = [];
      const result = applyRemoteItems(itemsRef.current, rows, {
        isHeld: id => !forceIds?.has(id) && Boolean(live?.current.isItemBusy?.(id)),
        keepFields: unsavedFields,
        canInsert: id => !removedLocallyRef.current.has(id),
        mergeData: (local, remote) => {
          const base = baseDataRef.current.get(local.id);
          const merged = base && local.type === 'layout' ? mergeLayoutData(base, local.data, remote.data) : null;
          if (!merged) return undefined;
          // From here on the other person's content is the common starting point.
          baseDataRef.current.set(local.id, remote.data);
          // Saved again only when the merge added something to what is here.
          if (JSON.stringify(merged) !== JSON.stringify(local.data)) resave.push({ id: local.id, data: merged });
          return merged;
        },
      });
      result.held.forEach(row => heldRef.current.set(row.id, row));
      // A row applied as a whole (nothing unsaved here) is the new starting point for later merges.
      result.updated.forEach(({ after }) => {
        if (!unsavedFields(after.id)?.has('data')) baseDataRef.current.delete(after.id);
      });
      if (result.items !== itemsRef.current) setItems(() => result.items);
      if (resave.length) {
        // The merged content is what must end up saved: it replaces the waiting save, or follows
        // the one already on its way (which did not have the other person's part).
        for (const patch of resave) {
          pendingRef.current.set(patch.id, { ...pendingRef.current.get(patch.id), ...patch });
        }
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(flush, SAVE_DELAY_MS);
      }
      notifyRemote(result);
    },
    [flush, itemsRef, live, notifyRemote, setItems, unsavedFields]
  );

  /** A change another person saved on this board (REFERENCE_BOARD_CHANGE). */
  const applyRemoteChange = useCallback(
    (message: IBoardChangeMessage) => {
      if (!message || !hasLoadedRef.current) return;
      switch (message.type) {
        case 'items_created':
        case 'items_updated': {
          const rows = validItemRows(message.items);
          rows.forEach(row => {
            sinceRef.current?.remote.add(row.id);
            // A row newer than one still waiting replaces it.
            heldRef.current.delete(row.id);
            // Created again by somebody (their undo of a delete): it may come back.
            if (message.type === 'items_created') removedLocallyRef.current.delete(row.id);
          });
          applyRows(rows);
          break;
        }
        case 'items_deleted': {
          const ids = Array.isArray(message.ids) ? message.ids.filter(id => typeof id === 'string') : [];
          ids.forEach(id => {
            sinceRef.current?.remote.add(id);
            heldRef.current.delete(id);
            pendingRef.current.delete(id);
          });
          const result = removeRemoteItems(itemsRef.current, ids);
          if (result.items !== itemsRef.current) setItems(() => result.items);
          notifyRemote({ created: [], updated: [], deletedIds: result.deletedIds });
          break;
        }
        case 'comment_saved':
          if (message.comment && typeof message.comment.id === 'string') {
            const comment = message.comment;
            setComments(prev => upsertRemoteComment(prev, comment, movedPinsRef.current.has(comment.id)));
          }
          break;
        case 'comment_deleted':
          if (typeof message.id === 'string') {
            const id = message.id;
            movedPinsRef.current.delete(id);
            setComments(prev => removeRemoteComment(prev, id));
          }
          break;
      }
    },
    [applyRows, itemsRef, notifyRemote, setComments, setItems]
  );

  /**
   * Applies the remote rows that waited for a gesture to end. `forceIds`: items whose gesture is
   * ending right now (still reported busy); their rows go in first, the gesture's own change on top.
   */
  const releaseHeld = useCallback(
    (forceIds?: string[]) => {
      if (!heldRef.current.size) return;
      const force = forceIds?.length ? new Set(forceIds) : undefined;
      const rows = [...heldRef.current.values()].filter(
        row => force?.has(row.id) || !live?.current.isItemBusy?.(row.id)
      );
      if (!rows.length) return;
      rows.forEach(row => heldRef.current.delete(row.id));
      applyRows(rows, force);
    },
    [applyRows, live]
  );

  /**
   * Fetches the board once and makes this copy equal to it without a flicker: used after the live
   * connection was away (reconnect, tab hidden) and may have missed changes. Unsaved local work is
   * sent first and kept.
   */
  const reconcile = useCallback(async () => {
    if (!projectId) return;
    if (!hasLoadedRef.current || isReconcilingRef.current) {
      // Runs when the load or the reconcile under way is done.
      wantsReconcileRef.current = true;
      return;
    }
    isReconcilingRef.current = true;
    wantsReconcileRef.current = false;
    try {
      flush();
      await queueRef.current;
      const since = {
        created: new Set<string>(),
        removed: new Set<string>(),
        patched: new Map<string, Set<string>>(),
        remote: new Set<string>(),
      };
      sinceRef.current = since;
      const res = await projectReferenceBoardApiService.get(projectId);
      if (!res.done) throw new Error(res.message || 'Failed to load board');
      const result = reconcileItems(itemsRef.current, validItemRows(res.body.items ?? []), {
        isHeld: id => Boolean(live?.current.isItemBusy?.(id)),
        keepFields: unsavedFields,
        keepLocalOnly: since.created,
        skip: new Set([...since.removed, ...since.remote]),
      });
      result.held.forEach(row => heldRef.current.set(row.id, row));
      if (result.items !== itemsRef.current) setItems(() => result.items);
      setComments(prev => reconcileComments(prev, res.body.comments ?? [], movedPinsRef.current));
      notifyRemote(result);
      // Deletes sent before the fetch are settled now; only the ones made meanwhile still guard.
      removedLocallyRef.current = new Set(since.removed);
    } catch (error) {
      // The board stays as it is; the next reconnect tries again.
      logger.error('Reference board reconcile failed', error);
    } finally {
      sinceRef.current = null;
      isReconcilingRef.current = false;
      // Asked again meanwhile (the effect below runs it).
      if (wantsReconcileRef.current) setReconcileTick(tick => tick + 1);
    }
  }, [flush, itemsRef, live, notifyRemote, projectId, setComments, setItems, unsavedFields]);

  // A reconcile asked for while the board was still loading runs once it has loaded.
  useEffect(() => {
    if (!isLoading && wantsReconcileRef.current && hasLoadedRef.current) void reconcile();
  }, [isLoading, reconcile, reconcileTick]);

  return {
    applyRemoteChange,
    releaseHeld,
    reconcile,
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
