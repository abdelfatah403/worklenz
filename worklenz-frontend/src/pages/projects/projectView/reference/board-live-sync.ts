import { IReferenceComment, IReferenceItem, IReferenceItemData } from '@/types/project/reference-board.types';

/**
 * Live sync of a reference board: what another person saved is applied to this board's items
 * without a refresh. The server sends the saved rows after each successful write (see the
 * backend's reference-board-broadcast.ts); these helpers merge them into the local list.
 *
 * Rules, kept simple:
 * - Last write wins per item. A field this browser has changed and not finished saving keeps its
 *   local value (its save lands after the remote one, so it is the last write).
 * - An item the local user is dragging, resizing or typing in is not touched: the remote row is
 *   held and applied when the gesture ends.
 * - Remote changes are not undo steps. The undo history is rebased instead (`rebaseSnapshot`), so
 *   undoing never deletes what somebody else added, brings back what they deleted or reverts
 *   their edit.
 */

/** The fields of an item a save can change. */
export const ITEM_SYNC_FIELDS = ['x', 'y', 'width', 'height', 'z_index', 'data'] as const;
export type ItemSyncField = (typeof ITEM_SYNC_FIELDS)[number];

/** Message of the REFERENCE_BOARD_CHANGE socket event. */
export type IBoardChangeMessage = {
  project_id: string;
  /** The socket whose save this is, when the server knows it: a client ignores its own. */
  sender_socket_id?: string | null;
} & (
  | { type: 'items_created'; items: IReferenceItem[] }
  | { type: 'items_updated'; items: IReferenceItem[] }
  | { type: 'items_deleted'; ids: string[] }
  | { type: 'comment_saved'; comment: IReferenceComment }
  | { type: 'comment_deleted'; id: string }
);

/** What a remote change did to the local items (used to rebase undo history and end gestures). */
export interface IRemoteItemsChange {
  created: IReferenceItem[];
  updated: { before: IReferenceItem; after: IReferenceItem }[];
  deletedIds: string[];
}

export const isEmptyChange = (change: IRemoteItemsChange): boolean =>
  !change.created.length && !change.updated.length && !change.deletedIds.length;

const sameData = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

const sameField = (a: IReferenceItem, b: IReferenceItem, field: ItemSyncField): boolean =>
  field === 'data' ? sameData(a.data, b.data) : a[field] === b[field];

/** Whether two versions of an item look the same on the board (geometry, order, content, uploader). */
export const isSameItemContent = (a: IReferenceItem, b: IReferenceItem): boolean =>
  a === b ||
  (ITEM_SYNC_FIELDS.every(field => sameField(a, b, field)) &&
    (a.created_by_name ?? null) === (b.created_by_name ?? null) &&
    (a.created_by_avatar ?? null) === (b.created_by_avatar ?? null));

const isItemRow = (value: unknown): value is IReferenceItem => {
  const row = value as Partial<IReferenceItem> | null;
  return (
    !!row &&
    typeof row.id === 'string' &&
    typeof row.type === 'string' &&
    [row.x, row.y, row.width, row.height, row.z_index].every(Number.isFinite) &&
    typeof row.data === 'object' &&
    row.data !== null
  );
};

/** The well-formed item rows of a message (anything else is dropped). */
export const validItemRows = (rows: unknown): IReferenceItem[] =>
  Array.isArray(rows) ? rows.filter(isItemRow) : [];

/**
 * The local item after a remote save. `keepFields` are the fields with an unsaved local change:
 * they keep their local value. Returns `local` itself when nothing changes, so React re-renders nothing.
 */
export const mergeRemoteItem = (
  local: IReferenceItem,
  remote: IReferenceItem,
  keepFields?: ReadonlySet<string>,
  mergeData?: MergeItemData
): IReferenceItem => {
  const merged: IReferenceItem = { ...local, ...remote };
  if (keepFields?.size) {
    for (const field of ITEM_SYNC_FIELDS) {
      if (keepFields.has(field)) Object.assign(merged, { [field]: local[field] });
    }
    // Both sides changed the item's content: merged part by part where the item allows it
    // (the slots of a layout), otherwise the local content stays as a whole.
    if (keepFields.has('data')) merged.data = mergeData?.(local, remote) ?? local.data;
  }
  return isSameItemContent(local, merged) ? local : merged;
};

/** Content of an item changed both here (unsaved) and remotely, merged; undefined when it cannot be merged. */
export type MergeItemData = (local: IReferenceItem, remote: IReferenceItem) => IReferenceItemData | undefined;

export interface IApplyRemoteOptions {
  mergeData?: MergeItemData;
  /** Items the local user is working on right now: their rows are held, not applied. */
  isHeld?: (id: string) => boolean;
  /** Fields of an item with an unsaved local change. */
  keepFields?: (id: string) => ReadonlySet<string> | undefined;
  /** Rows of unknown items are added unless this says no (an item deleted here must not come back). */
  canInsert?: (id: string) => boolean;
}

export interface IApplyRemoteResult extends IRemoteItemsChange {
  items: IReferenceItem[];
  held: IReferenceItem[];
}

/** Applies saved rows from the server: known items are merged in place, unknown ones are appended. */
export const applyRemoteItems = (
  items: IReferenceItem[],
  rows: IReferenceItem[],
  options: IApplyRemoteOptions = {}
): IApplyRemoteResult => {
  const result: IApplyRemoteResult = { items, created: [], updated: [], deletedIds: [], held: [] };
  if (!rows.length) return result;
  const index = new Map(items.map((item, position) => [item.id, position]));
  let next: IReferenceItem[] | null = null;
  for (const row of rows) {
    const position = index.get(row.id);
    if (position === undefined) {
      if (options.canInsert && !options.canInsert(row.id)) continue;
      next ??= [...items];
      index.set(row.id, next.length);
      next.push(row);
      result.created.push(row);
      continue;
    }
    if (options.isHeld?.(row.id)) {
      result.held.push(row);
      continue;
    }
    const before = (next ?? items)[position];
    const after = mergeRemoteItem(before, row, options.keepFields?.(row.id), options.mergeData);
    if (after === before) continue;
    next ??= [...items];
    next[position] = after;
    result.updated.push({ before, after });
  }
  if (next) result.items = next;
  return result;
};

/** Removes items another person deleted. */
export const removeRemoteItems = (
  items: IReferenceItem[],
  ids: string[]
): { items: IReferenceItem[]; deletedIds: string[] } => {
  const gone = new Set(ids);
  const deletedIds = items.filter(item => gone.has(item.id)).map(item => item.id);
  return deletedIds.length ? { items: items.filter(item => !gone.has(item.id)), deletedIds } : { items, deletedIds };
};

export interface IReconcileOptions extends Omit<IApplyRemoteOptions, 'canInsert'> {
  /** Local items the server may not know yet (their save is on its way): never removed. */
  keepLocalOnly?: ReadonlySet<string>;
  /** Items to leave exactly as they are: deleted here meanwhile, or changed by a newer live message. */
  skip?: ReadonlySet<string>;
}

/**
 * Makes the local items equal to a fresh copy from the server (after a reconnect, or when the tab
 * is shown again), touching only what differs: unchanged items keep their object, so nothing
 * flickers; missing ones are added, and ones the server no longer has are removed.
 */
export const reconcileItems = (
  local: IReferenceItem[],
  server: IReferenceItem[],
  options: IReconcileOptions = {}
): IApplyRemoteResult => {
  const skip = options.skip;
  const rows = skip?.size ? server.filter(row => !skip.has(row.id)) : server;
  const merged = applyRemoteItems(local, rows, options);
  const onServer = new Set(server.map(row => row.id));
  const deletedIds = merged.items
    .filter(item => !onServer.has(item.id) && !options.keepLocalOnly?.has(item.id) && !skip?.has(item.id))
    .map(item => item.id);
  if (!deletedIds.length) return merged;
  const gone = new Set(deletedIds);
  return { ...merged, items: merged.items.filter(item => !gone.has(item.id)), deletedIds };
};

/**
 * An undo / redo snapshot after a remote change, so that going back to it keeps the change:
 * what was added stays, what was deleted stays away, and the fields somebody else changed keep
 * their new value (the local user's own change to the other fields can still be undone).
 */
export const rebaseSnapshot = (snapshot: IReferenceItem[], change: IRemoteItemsChange): IReferenceItem[] => {
  if (isEmptyChange(change)) return snapshot;
  const gone = new Set(change.deletedIds);
  const updates = new Map(change.updated.map(update => [update.before.id, update]));
  let hasChanged = false;
  const next: IReferenceItem[] = [];
  for (const item of snapshot) {
    if (gone.has(item.id)) {
      hasChanged = true;
      continue;
    }
    const update = updates.get(item.id);
    if (!update) {
      next.push(item);
      continue;
    }
    // Same version as the board had: take the new one as it is (same object, so undo sees no difference).
    let rebased = update.after;
    if (item !== update.before) {
      rebased = { ...item };
      for (const field of ITEM_SYNC_FIELDS) {
        if (!sameField(update.before, update.after, field)) Object.assign(rebased, { [field]: update.after[field] });
      }
      if (isSameItemContent(rebased, update.after)) rebased = update.after;
    }
    hasChanged = true;
    next.push(rebased);
  }
  const known = new Set(next.map(item => item.id));
  for (const item of change.created) {
    if (known.has(item.id)) continue;
    hasChanged = true;
    next.push(item);
  }
  return hasChanged ? next : snapshot;
};

const sameComment = (a: IReferenceComment, b: IReferenceComment): boolean =>
  a.x === b.x &&
  a.y === b.y &&
  a.body === b.body &&
  a.is_resolved === b.is_resolved &&
  a.parent_id === b.parent_id &&
  a.updated_at === b.updated_at &&
  a.author_name === b.author_name &&
  a.author_avatar === b.author_avatar;

/** A saved comment from the server: replaces the local one (or is added). `keepPosition`: its pin has an unsaved local move. */
export const upsertRemoteComment = (
  comments: IReferenceComment[],
  comment: IReferenceComment,
  keepPosition = false
): IReferenceComment[] => {
  const position = comments.findIndex(existing => existing.id === comment.id);
  if (position < 0) return [...comments, comment];
  const existing = comments[position];
  const next = keepPosition ? { ...comment, x: existing.x, y: existing.y } : comment;
  if (sameComment(existing, next)) return comments;
  const copy = [...comments];
  copy[position] = next;
  return copy;
};

/** Removes a comment another person deleted, with its replies. */
export const removeRemoteComment = (comments: IReferenceComment[], id: string): IReferenceComment[] =>
  comments.some(comment => comment.id === id || comment.parent_id === id)
    ? comments.filter(comment => comment.id !== id && comment.parent_id !== id)
    : comments;

/** The server's comments, keeping the object of each unchanged one and the position of pins moved here and not saved yet. */
export const reconcileComments = (
  local: IReferenceComment[],
  server: IReferenceComment[],
  keepPosition: ReadonlySet<string> = new Set()
): IReferenceComment[] => {
  const byId = new Map(local.map(comment => [comment.id, comment]));
  const next = server.map(comment => {
    const existing = byId.get(comment.id);
    if (!existing) return comment;
    const merged = keepPosition.has(comment.id) ? { ...comment, x: existing.x, y: existing.y } : comment;
    return sameComment(existing, merged) ? existing : merged;
  });
  return next.length === local.length && next.every((comment, position) => comment === local[position]) ? local : next;
};
