import { AsyncLocalStorage } from "async_hooks";

/**
 * Request-scoped context for "View as" (read-only impersonation, see shared/view-as.ts).
 *
 * The view-as middleware runs the rest of the request inside this context. config/db.ts reads it
 * and runs every `db.query` / `db.connect` of that request in a READ ONLY PostgreSQL transaction,
 * so nothing (task changes, activity logs, notifications, "last viewed" rows...) can be written
 * while an admin is browsing as somebody else, even by a GET handler with a side effect.
 *
 * This module must not import config/db (db imports it).
 */
export interface IViewAsRequestContext {
  /** The real (admin) user. */
  actorUserId: string;
  /** The person the admin is viewing as. */
  targetUserId: string;
  targetTeamMemberId: string;
}

const storage = new AsyncLocalStorage<IViewAsRequestContext>();

export const runInViewAsContext = <T>(context: IViewAsRequestContext, callback: () => T): T =>
  storage.run(context, callback);

/** The view-as context of the current request, or undefined outside View as. */
export const getViewAsContext = (): IViewAsRequestContext | undefined => storage.getStore();

/** True while the current request runs as View as: the database must be read-only. */
export const isReadOnlyDbContext = (): boolean => storage.getStore() !== undefined;
