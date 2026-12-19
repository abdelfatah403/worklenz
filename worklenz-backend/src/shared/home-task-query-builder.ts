// Pure, DB-free SQL fragment builders for the Home "My Tasks"/"Unassigned
// tasks" paginated list — kept out of home-page-controller.ts (which imports
// `db` and therefore `pg` at module scope) so these can be unit tested
// without pulling in a live Postgres client. For the same reason this
// imports only pure helpers from shared code, avoiding module-scope side effects.
import { isValidUuid } from "./validation-helpers";
import { escapeHtmlEntities, getHtmlTextSearchVariants } from "./html-entity-utils";

export const TASK_SORT_FIELDS: Record<string, string> = {
  name: "t.name",
  project_name: "p.name",
  end_date: "t.end_date",
  priority: "tp.value",
  status: "ts.name",
  // To do before Doing: the only part of a status that projects with statuses of their own share.
  status_category: "stc.is_doing",
};

const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/;

const toCalendarDay = (value: unknown): string | null =>
  typeof value === "string" && CALENDAR_DAY.test(value) && !Number.isNaN(Date.parse(value)) ? value : null;

/** The day a task is due. A deadline is a calendar day, stored as midnight UTC whoever set it. */
export const DUE_DAY = "(t.end_date AT TIME ZONE 'UTC')::DATE";

export function toArray(v: unknown): string[] {
  if (v === undefined || v === null || v === "") return [];
  return (Array.isArray(v) ? v : [v]).map(String).filter(Boolean);
}

// Same as toArray, but drops entries that aren't valid UUIDs — used for the
// id-shaped filters (priority/project/assignee) so a malformed value is
// silently ignored instead of reaching Postgres and throwing (which
// @HandleExceptions turns into an empty 200 — the exact failure mode this
// query rewrite exists to fix, one layer up).
export function toUuidArray(v: unknown): string[] {
  return toArray(v).filter(isValidUuid);
}

// escapeHtmlEntities matches how names are stored (sanitizePlainText HTML-
// escapes on save, same as every other paginated list's search — see
// worklenz-controller-base.ts's toPaginationOptions), but it doesn't touch
// ILIKE wildcard metacharacters. Escape those too and pair with an ESCAPE
// clause so a literal "%" or "_" in the search box doesn't behave as a
// wildcard.
export function escapeLikePattern(value: string): string {
  return escapeHtmlEntities(value).replace(/[\\%_]/g, ch => `\\${ch}`);
}

export function escapeLikePatterns(value: string): string[] {
  return getHtmlTextSearchVariants(value).map(pattern => pattern.replace(/[\\%_]/g, ch => `\\${ch}`));
}

export interface TaskFilterQuery {
  status?: unknown;
  priority_ids?: unknown;
  project_ids?: unknown;
  assignee_ids?: unknown;
  search?: unknown;
  overdue_only?: unknown;
  no_due_only?: unknown;
  /** First and last day (YYYY-MM-DD) a task may be due. */
  due_from?: unknown;
  due_to?: unknown;
}

/** In `assignee_ids`: tasks that nobody has. */
export const NO_ASSIGNEE = "none";

/** The filters that may hold several values. */
const LIST_FILTERS = ["status", "priority_ids", "project_ids", "assignee_ids"] as const;

/**
 * The filters of a request with every value they were sent with. The hpp middleware (app.ts) keeps
 * only the last value of a repeated query param in `req.query`, and sets the full list aside in
 * `req.queryPolluted`; without this, picking two projects would list only one.
 */
export function withListFilters<T extends object>(query: T, polluted?: Record<string, unknown>): T {
  const filters = { ...query } as Record<string, unknown>;
  for (const key of LIST_FILTERS) {
    if (polluted?.[key] !== undefined) filters[key] = polluted[key];
  }
  return filters as T;
}

// Builds the WHERE clause for the "My Tasks" filter params (status/priority/
// project/assignee/search/overdue_only/no_due_only/due_from/due_to), pushing each value onto
// `values` in order. Shared by the paginated task list, its counts query, and
// the unassigned-tasks list/count so all four can never drift out of sync.
// `paramOffset` is the number of positional params ($1, $2, ...) the caller's
// base query has already used before this clause's own params begin.
// `tzParamIndex` is the fixed positional param ($N) the caller has already
// bound the caller's time_zone to (see buildTabClause below for why this is
// a separate, fixed index rather than one more entry in `values`).
export function buildTaskFilterClauses(
  query: TaskFilterQuery,
  values: unknown[],
  paramOffset: number,
  tzParamIndex: number
): string {
  const clauses: string[] = [];
  const nextParam = () => paramOffset + values.length;

  const statuses = toArray(query.status).map(s => s.toLowerCase());
  if (statuses.length) {
    values.push(statuses);
    clauses.push(`LOWER(ts.name) = ANY($${nextParam()})`);
  }

  const priorityIds = toUuidArray(query.priority_ids);
  if (priorityIds.length) {
    values.push(priorityIds);
    clauses.push(`t.priority_id = ANY($${nextParam()})`);
  }

  const projectIds = toUuidArray(query.project_ids);
  if (projectIds.length) {
    values.push(projectIds);
    clauses.push(`t.project_id = ANY($${nextParam()})`);
  }

  const assigneeIds = toUuidArray(query.assignee_ids);
  const assigneeMatches: string[] = [];
  if (assigneeIds.length) {
    values.push(assigneeIds);
    assigneeMatches.push(`EXISTS (SELECT 1 FROM tasks_assignees ta2 WHERE ta2.task_id = t.id AND ta2.team_member_id = ANY($${nextParam()}))`);
  }
  if (toArray(query.assignee_ids).includes(NO_ASSIGNEE)) {
    assigneeMatches.push(`NOT EXISTS (SELECT 1 FROM tasks_assignees ta2 WHERE ta2.task_id = t.id)`);
  }
  if (assigneeMatches.length) {
    clauses.push(assigneeMatches.length > 1 ? `(${assigneeMatches.join(" OR ")})` : assigneeMatches[0]);
  }

  const search = ((query.search as string) || "").trim();
  if (search) {
    const patterns = escapeLikePatterns(search).map(pattern => `%${pattern}%`);
    values.push(...patterns);
    const firstIdx = nextParam() - patterns.length + 1;
    const taskNameMatches = patterns.map((_, index) => `t.name ILIKE $${firstIdx + index} ESCAPE '\\'`);
    clauses.push(`(${taskNameMatches.join(" OR ")} OR (p.key || '-' || t.task_no::TEXT) ILIKE $${firstIdx} ESCAPE '\\')`);
  }

  if (query.overdue_only === "true") {
    clauses.push(`t.end_date IS NOT NULL AND (t.end_date AT TIME ZONE $${tzParamIndex})::DATE < (NOW() AT TIME ZONE $${tzParamIndex})::DATE AND NOT is_completed(t.status_id, t.project_id)`);
  }
  if (query.no_due_only === "true") {
    clauses.push(`t.end_date IS NULL`);
  }

  const dueFrom = toCalendarDay(query.due_from);
  if (dueFrom) {
    values.push(dueFrom);
    clauses.push(`${DUE_DAY} >= $${nextParam()}::DATE`);
  }
  const dueTo = toCalendarDay(query.due_to);
  if (dueTo) {
    values.push(dueTo);
    clauses.push(`${DUE_DAY} <= $${nextParam()}::DATE`);
  }

  return clauses.length ? `AND ${clauses.join(" AND ")}` : "";
}

// Pins live in user_pinned_tasks (personal task pinning, #2372). Queries that show them join it as
// `upt` on the current user's id; the join is exposed here so the list and its counts query can't
// drift apart. `userParamIndex` is the positional param the caller bound the user id to.
export function buildPinnedJoin(userParamIndex: number): string {
  return `LEFT JOIN user_pinned_tasks upt ON upt.task_id = t.id AND upt.user_id = $${userParamIndex}`;
}

export const PINNED_SELECT_COLUMNS = `(upt.id IS NOT NULL) AS is_pinned,
             upt.pinned_at`;

// `tab` is only passed by queries that join `upt` (see buildPinnedJoin); the unassigned-tasks list
// has no pins and calls this without it.
//   - Pinned tab: every pin, most recently pinned first.
//   - Any other tab: that tab's own tasks, with the user's pinned ones first (most recently pinned
//     first), then the chosen sort. A pin only floats inside a tab it already belongs to - Overdue
//     stays overdue-only.
export function buildTaskOrderClause(
  query: { sort_field?: unknown; sort_order?: unknown; then_sort_field?: unknown; then_sort_order?: unknown },
  tab?: string
): string {
  if (tab === "Pinned") {
    return `ORDER BY upt.pinned_at DESC, t.id ASC`;
  }

  const field = TASK_SORT_FIELDS[(query.sort_field as string) || ""] || "t.end_date";
  const order = ((query.sort_order as string) || "").toLowerCase() === "desc" ? "DESC" : "ASC";
  // A second sort, for the rows that share a first one (the tasks of one group on My Tasks).
  const thenField = TASK_SORT_FIELDS[(query.then_sort_field as string) || ""];
  const thenOrder = ((query.then_sort_order as string) || "").toLowerCase() === "desc" ? "DESC" : "ASC";
  const thenBy = thenField && thenField !== field ? `${thenField} ${thenOrder} NULLS LAST, ` : "";
  const pinnedFirst = tab === undefined ? "" : `(upt.id IS NULL) ASC, upt.pinned_at DESC NULLS LAST, `;
  // t.id is a tiebreaker: without it, ties on `field` have no guaranteed
  // ordering across separate LIMIT/OFFSET pages, so rows can duplicate onto
  // one page and disappear from another.
  const thenByDeadline = field === "t.end_date" || thenField === "t.end_date" ? "" : "t.end_date ASC NULLS LAST, ";
  return `ORDER BY ${pinnedFirst}${field} ${order} NULLS LAST, ${thenBy}${thenByDeadline}t.id ASC`;
}

// Tab predicate for the server-paginated My Tasks / Overview list
// (All/Today/Upcoming/Overdue/NoDueDate/UpcomingNowOn/Pinned). Shared between the
// task list itself and its counts query so the two can't disagree — same tz
// param convention as buildTaskFilterClauses's overdue_only clause.
export function buildTabClause(tab: string, tzParamIndex: number): string {
  const todayInTz = `(NOW() AT TIME ZONE $${tzParamIndex})::DATE`;
  const endDateInTz = `(t.end_date AT TIME ZONE $${tzParamIndex})::DATE`;
  switch (tab) {
    case "Today":
      return `AND ${endDateInTz} = ${todayInTz}`;
    case "Upcoming":
      return `AND ${endDateInTz} > ${todayInTz}`;
    case "Overdue":
      return `AND t.end_date IS NOT NULL AND ${endDateInTz} < ${todayInTz} AND NOT is_completed(t.status_id, t.project_id)`;
    case "UpcomingNowOn":
      return `AND ${endDateInTz} >= ${todayInTz}`;
    case "NoDueDate":
      return `AND t.end_date IS NULL`;
    // Needs the `upt` join from buildPinnedJoin in the same query.
    case "Pinned":
      return `AND upt.id IS NOT NULL`;
    case "All":
    default:
      return "";
  }
}
