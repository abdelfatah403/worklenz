import { PoolClient } from "pg";

import db from "../config/db";
import { log_error } from "../shared/utils";
import { deleteObject, getProjectFileStorageKey } from "../shared/storage";
import { getAllReplacementObjectKeys } from "../shared/project-file-versions";

/**
 * Trash (recycle bin) for projects, tasks, clients, project documents and project files.
 *
 * Deleting moves a row to the trash (a soft delete stamped with `deleted_at`). Projects and tasks are hidden by
 * re-using the existing archive behaviour, so they vanish from every list, report and dashboard that already
 * hides archived work; the `trashed_prev_*` columns remember the archive state so a restore is exact.
 * See database/pg-migrations/1794260009000_create_trash.js.
 */

export const TRASH_ITEM_TYPES = ["project", "task", "client", "document", "file"] as const;
export type TrashItemType = (typeof TRASH_ITEM_TYPES)[number];

export const TRASH_RETENTION_DAYS = Math.max(1, Number(process.env.TRASH_RETENTION_DAYS) || 30);

export const isTrashItemType = (value: unknown): value is TrashItemType =>
  typeof value === "string" && (TRASH_ITEM_TYPES as readonly string[]).includes(value);

export type TrashOutcome = "ok" | "not_found" | "conflict" | "blocked";

export interface ITrashActionResult {
  outcome: TrashOutcome;
  /** Machine readable reason for `conflict` / `blocked`, mapped to a translated message by the client. */
  code?: "NAME_TAKEN" | "PROJECT_IN_TRASH" | "PARENT_IN_TRASH" | "IN_USE";
}

export interface ITrashListOptions {
  teamId: string;
  type?: TrashItemType | null;
  search?: string;
  page?: number;
  size?: number;
}

const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";

const errorCode = (error: unknown): string | undefined => (error as { code?: string })?.code;

async function inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      log_error(rollbackError);
    }
    throw error;
  } finally {
    client.release();
  }
}

/** A client that is part of the Client Portal has its own delete/restore flow and is not listed here. */
const PORTAL_FOOTPRINT = `(
  EXISTS (SELECT 1 FROM client_portal_access WHERE client_id = c.id)
  OR EXISTS (SELECT 1 FROM client_contacts WHERE client_id = c.id)
  OR EXISTS (SELECT 1 FROM client_users WHERE client_id = c.id)
  OR EXISTS (SELECT 1 FROM client_invitations WHERE client_id = c.id)
  OR EXISTS (SELECT 1 FROM client_portal_invoices WHERE client_id = c.id)
  OR EXISTS (SELECT 1 FROM client_portal_quotes WHERE client_id = c.id)
  OR EXISTS (SELECT 1 FROM client_portal_approvals WHERE client_id = c.id)
  OR EXISTS (SELECT 1 FROM client_portal_change_requests WHERE client_id = c.id)
  OR EXISTS (SELECT 1 FROM client_portal_threads WHERE client_id = c.id)
)`;

/* ------------------------------------------------------------------ */
/* Move to trash                                                      */
/* ------------------------------------------------------------------ */

/**
 * Moves a project to the trash: archives it for every team member (remembering who had it archived before) and
 * stamps it. Its tasks stay untouched, so a restore brings the whole project back.
 * Returns false when the project does not exist in the team or is already in the trash.
 */
export async function trashProject(projectId: string, teamId: string, userId: string): Promise<boolean> {
  return inTransaction(async client => {
    const found = await client.query(
      `SELECT archived_for_team,
              COALESCE((SELECT ARRAY_AGG(user_id) FROM archived_projects WHERE project_id = p.id), '{}') AS archived_user_ids
         FROM projects p
        WHERE p.id = $1 AND p.team_id = $2 AND p.deleted_at IS NULL
        FOR UPDATE`,
      [projectId, teamId]
    );
    if (!found.rows.length) return false;

    const [project] = found.rows;
    await client.query(
      `INSERT INTO archived_projects (user_id, project_id)
       SELECT DISTINCT tm.user_id, $1::uuid
         FROM team_members tm
        WHERE tm.team_id = $2 AND tm.user_id IS NOT NULL
       ON CONFLICT DO NOTHING`,
      [projectId, teamId]
    );
    await client.query(
      `UPDATE projects
          SET deleted_at = NOW(),
              deleted_by = $3,
              trashed_prev_archived_for_team = $4,
              trashed_prev_archived_user_ids = $5::uuid[],
              archived_for_team = TRUE
        WHERE id = $1 AND team_id = $2`,
      [projectId, teamId, userId, project.archived_for_team === true, project.archived_user_ids]
    );
    return true;
  });
}

/**
 * Moves tasks (and all their subtasks) to the trash. Only tasks of the given team are touched, and tasks that
 * are already in the trash are skipped. Returns the ids that were moved.
 */
export async function trashTasks(taskIds: string[], teamId: string, userId: string): Promise<string[]> {
  if (!taskIds.length) return [];
  const result = await db.query(
    `WITH RECURSIVE subtree AS (
       SELECT t.id
         FROM tasks t
         JOIN projects p ON p.id = t.project_id AND p.team_id = $2
        WHERE t.id = ANY($1::uuid[]) AND t.deleted_at IS NULL
       UNION
       SELECT c.id
         FROM tasks c
         JOIN subtree s ON c.parent_task_id = s.id
        WHERE c.deleted_at IS NULL
     )
     UPDATE tasks
        SET trashed_prev_archived = archived,
            archived = TRUE,
            deleted_at = NOW(),
            deleted_by = $3
      WHERE id IN (SELECT id FROM subtree)
      RETURNING id`,
    [taskIds, teamId, userId]
  );
  return result.rows.map(row => row.id as string);
}

/** Moves a (non Client Portal) client to the trash. */
export async function trashClient(clientId: string, teamId: string, userId: string): Promise<boolean> {
  const result = await db.query(
    `UPDATE clients SET deleted_at = NOW(), deleted_by = $3
      WHERE id = $1 AND team_id = $2 AND deleted_at IS NULL
      RETURNING id`,
    [clientId, teamId, userId]
  );
  return result.rows.length > 0;
}

/** Moves a project file to the trash. The stored object is kept until the file is deleted for good. */
export async function trashProjectFile(fileId: string, projectId: string, teamId: string, userId: string): Promise<boolean> {
  const result = await db.query(
    `UPDATE project_files
        SET status = 'trashed', deleted_at = NOW(), deleted_by = $4
      WHERE id = $1 AND project_id = $2 AND team_id = $3 AND status = 'active'
      RETURNING id`,
    [fileId, projectId, teamId, userId]
  );
  return result.rows.length > 0;
}

/* ------------------------------------------------------------------ */
/* List                                                               */
/* ------------------------------------------------------------------ */

export async function listTrash(options: ITrashListOptions) {
  const page = Math.max(1, Math.floor(options.page || 1));
  const size = Math.min(100, Math.max(1, Math.floor(options.size || 20)));
  const search = (options.search || "").trim();
  const type = options.type || null;

  const items = `
    SELECT 'project'::text AS type, p.id, p.name, p.color_code, NULL::uuid AS project_id, NULL::text AS project_name,
           NULL::bigint AS size, p.deleted_at, p.deleted_by
      FROM projects p
     WHERE p.team_id = $1 AND p.deleted_at IS NOT NULL

    UNION ALL
    SELECT 'task', t.id, t.name, p.color_code, p.id, p.name, NULL, t.deleted_at, t.deleted_by
      FROM tasks t
      JOIN projects p ON p.id = t.project_id
      LEFT JOIN tasks parent ON parent.id = t.parent_task_id
     WHERE p.team_id = $1 AND p.deleted_at IS NULL AND t.deleted_at IS NOT NULL
       AND (parent.id IS NULL OR parent.deleted_at IS DISTINCT FROM t.deleted_at)

    UNION ALL
    SELECT 'client', c.id, c.name, NULL, NULL, NULL, NULL, c.deleted_at, c.deleted_by
      FROM clients c
     WHERE c.team_id = $1 AND c.deleted_at IS NOT NULL AND c.purged_at IS NULL
       AND NOT ${PORTAL_FOOTPRINT}

    UNION ALL
    SELECT 'document', d.id, d.title, p.color_code, p.id, p.name, NULL, d.deleted_at, d.updated_by
      FROM project_documents d
      JOIN projects p ON p.id = d.project_id
      LEFT JOIN project_documents parent ON parent.id = d.parent_id
     WHERE p.team_id = $1 AND p.deleted_at IS NULL AND d.deleted_at IS NOT NULL
       AND (parent.id IS NULL OR parent.deleted_at IS DISTINCT FROM d.deleted_at)

    UNION ALL
    SELECT 'file', f.id, f.name, p.color_code, p.id, p.name, f.size, f.deleted_at, f.deleted_by
      FROM project_files f
      JOIN projects p ON p.id = f.project_id
     WHERE f.team_id = $1 AND p.deleted_at IS NULL AND f.status = 'trashed'
  `;

  const params: unknown[] = [options.teamId, type, search ? `%${search.replace(/[\\%_]/g, "\\$&")}%` : null, TRASH_RETENTION_DAYS];
  const filtered = `
    SELECT i.*, u.name AS deleted_by_name,
           i.deleted_at + make_interval(days => $4::int) AS purge_at
      FROM (${items}) i
      LEFT JOIN users u ON u.id = i.deleted_by
     WHERE ($2::text IS NULL OR i.type = $2)
       AND ($3::text IS NULL OR i.name ILIKE $3 ESCAPE '\\')
  `;

  const [rows, count] = await Promise.all([
    db.query(`${filtered} ORDER BY deleted_at DESC, name LIMIT $5 OFFSET $6`, [...params, size, (page - 1) * size]),
    db.query(`SELECT COUNT(*)::int AS total FROM (${filtered}) f`, params),
  ]);

  return { total: count.rows[0]?.total ?? 0, data: rows.rows, page, size };
}

/* ------------------------------------------------------------------ */
/* Restore                                                            */
/* ------------------------------------------------------------------ */

async function restoreProject(id: string, teamId: string): Promise<ITrashActionResult> {
  try {
    return await inTransaction(async client => {
      const found = await client.query(
        `SELECT trashed_prev_archived_for_team AS prev_for_team, trashed_prev_archived_user_ids AS prev_user_ids
           FROM projects WHERE id = $1 AND team_id = $2 AND deleted_at IS NOT NULL FOR UPDATE`,
        [id, teamId]
      );
      if (!found.rows.length) return { outcome: "not_found" } as ITrashActionResult;

      const [project] = found.rows;
      await client.query(
        `DELETE FROM archived_projects WHERE project_id = $1 AND NOT (user_id = ANY($2::uuid[]))`,
        [id, project.prev_user_ids || []]
      );
      await client.query(
        `UPDATE projects
            SET deleted_at = NULL, deleted_by = NULL,
                archived_for_team = COALESCE(trashed_prev_archived_for_team, FALSE),
                trashed_prev_archived_for_team = NULL,
                trashed_prev_archived_user_ids = NULL
          WHERE id = $1`,
        [id]
      );
      return { outcome: "ok" } as ITrashActionResult;
    });
  } catch (error) {
    if (errorCode(error) === UNIQUE_VIOLATION) return { outcome: "conflict", code: "NAME_TAKEN" };
    throw error;
  }
}

async function restoreTask(id: string, teamId: string): Promise<ITrashActionResult> {
  return inTransaction(async client => {
    const found = await client.query(
      `SELECT t.deleted_at, t.parent_task_id, p.deleted_at AS project_deleted_at,
              parent.deleted_at AS parent_deleted_at
         FROM tasks t
         JOIN projects p ON p.id = t.project_id AND p.team_id = $2
         LEFT JOIN tasks parent ON parent.id = t.parent_task_id
        WHERE t.id = $1 AND t.deleted_at IS NOT NULL
        FOR UPDATE OF t`,
      [id, teamId]
    );
    if (!found.rows.length) return { outcome: "not_found" } as ITrashActionResult;

    const [task] = found.rows;
    if (task.project_deleted_at) return { outcome: "blocked", code: "PROJECT_IN_TRASH" } as ITrashActionResult;
    // A subtask cannot come back under a parent that is still in the trash.
    if (task.parent_deleted_at && task.parent_task_id) {
      return { outcome: "blocked", code: "PARENT_IN_TRASH" } as ITrashActionResult;
    }

    await client.query(
      `WITH RECURSIVE subtree AS (
         SELECT id FROM tasks WHERE id = $1
         UNION
         SELECT c.id FROM tasks c JOIN subtree s ON c.parent_task_id = s.id
          WHERE c.deleted_at = $2
       )
       UPDATE tasks
          SET archived = COALESCE(trashed_prev_archived, FALSE),
              trashed_prev_archived = NULL,
              deleted_at = NULL,
              deleted_by = NULL
        WHERE id IN (SELECT id FROM subtree)`,
      [id, task.deleted_at]
    );
    return { outcome: "ok" } as ITrashActionResult;
  });
}

async function restoreClient(id: string, teamId: string): Promise<ITrashActionResult> {
  try {
    const result = await db.query(
      `UPDATE clients SET deleted_at = NULL, deleted_by = NULL
        WHERE id = $1 AND team_id = $2 AND deleted_at IS NOT NULL AND purged_at IS NULL
        RETURNING id`,
      [id, teamId]
    );
    return { outcome: result.rows.length ? "ok" : "not_found" };
  } catch (error) {
    if (errorCode(error) === UNIQUE_VIOLATION) return { outcome: "conflict", code: "NAME_TAKEN" };
    throw error;
  }
}

async function restoreDocument(id: string, teamId: string): Promise<ITrashActionResult> {
  return inTransaction(async client => {
    const found = await client.query(
      `SELECT d.deleted_at, d.parent_id, p.deleted_at AS project_deleted_at
         FROM project_documents d
         JOIN projects p ON p.id = d.project_id AND p.team_id = $2
        WHERE d.id = $1 AND d.deleted_at IS NOT NULL
        FOR UPDATE OF d`,
      [id, teamId]
    );
    if (!found.rows.length) return { outcome: "not_found" } as ITrashActionResult;

    const [doc] = found.rows;
    if (doc.project_deleted_at) return { outcome: "blocked", code: "PROJECT_IN_TRASH" } as ITrashActionResult;

    await client.query(
      `WITH RECURSIVE subtree AS (
         SELECT id FROM project_documents WHERE id = $1
         UNION
         SELECT c.id FROM project_documents c JOIN subtree s ON c.parent_id = s.id
          WHERE c.deleted_at = $2
       )
       UPDATE project_documents d
          SET deleted_at = NULL,
              -- a page whose parent page is still in the trash comes back at the top level
              parent_id = CASE WHEN d.id = $1 AND EXISTS (
                                      SELECT 1 FROM project_documents par WHERE par.id = d.parent_id AND par.deleted_at IS NOT NULL)
                               THEN NULL ELSE d.parent_id END
        WHERE d.id IN (SELECT id FROM subtree)`,
      [id, doc.deleted_at]
    );
    return { outcome: "ok" } as ITrashActionResult;
  });
}

async function restoreFile(id: string, teamId: string): Promise<ITrashActionResult> {
  const found = await db.query(
    `SELECT p.deleted_at AS project_deleted_at
       FROM project_files f JOIN projects p ON p.id = f.project_id
      WHERE f.id = $1 AND f.team_id = $2 AND f.status = 'trashed'`,
    [id, teamId]
  );
  if (!found.rows.length) return { outcome: "not_found" };
  if (found.rows[0].project_deleted_at) return { outcome: "blocked", code: "PROJECT_IN_TRASH" };

  await db.query(
    `UPDATE project_files SET status = 'active', deleted_at = NULL, deleted_by = NULL
      WHERE id = $1 AND team_id = $2 AND status = 'trashed'`,
    [id, teamId]
  );
  return { outcome: "ok" };
}

export async function restoreItem(type: TrashItemType, id: string, teamId: string): Promise<ITrashActionResult> {
  switch (type) {
    case "project":
      return restoreProject(id, teamId);
    case "task":
      return restoreTask(id, teamId);
    case "client":
      return restoreClient(id, teamId);
    case "document":
      return restoreDocument(id, teamId);
    case "file":
      return restoreFile(id, teamId);
  }
}

/* ------------------------------------------------------------------ */
/* Delete for good                                                    */
/* ------------------------------------------------------------------ */

async function purgeProject(id: string, teamId: string): Promise<ITrashActionResult> {
  const files = await db.query(
    `SELECT id, team_id, project_id, type FROM project_files WHERE project_id = $1 AND team_id = $2`,
    [id, teamId]
  );

  const deleted = await inTransaction(async client => {
    const exists = await client.query(
      `SELECT 1 FROM projects WHERE id = $1 AND team_id = $2 AND deleted_at IS NOT NULL FOR UPDATE`,
      [id, teamId]
    );
    if (!exists.rows.length) return false;
    // Same order as the old hard delete: tasks first (their children cascade), then the project.
    await client.query(`DELETE FROM tasks WHERE project_id = $1`, [id]);
    await client.query(`DELETE FROM projects WHERE id = $1 AND team_id = $2`, [id, teamId]);
    return true;
  });
  if (!deleted) return { outcome: "not_found" };

  await removeFileObjects(files.rows);
  return { outcome: "ok" };
}

async function purgeTask(id: string, teamId: string): Promise<ITrashActionResult> {
  return inTransaction(async client => {
    const found = await client.query(
      `SELECT t.deleted_at
         FROM tasks t JOIN projects p ON p.id = t.project_id AND p.team_id = $2
        WHERE t.id = $1 AND t.deleted_at IS NOT NULL
        FOR UPDATE OF t`,
      [id, teamId]
    );
    if (!found.rows.length) return { outcome: "not_found" } as ITrashActionResult;

    await client.query(
      `WITH RECURSIVE subtree AS (
         SELECT id FROM tasks WHERE id = $1
         UNION
         SELECT c.id FROM tasks c JOIN subtree s ON c.parent_task_id = s.id
       )
       DELETE FROM tasks WHERE id IN (SELECT id FROM subtree)`,
      [id]
    );
    return { outcome: "ok" } as ITrashActionResult;
  });
}

async function purgeClient(id: string, teamId: string): Promise<ITrashActionResult> {
  try {
    const result = await db.query(
      `DELETE FROM clients WHERE id = $1 AND team_id = $2 AND deleted_at IS NOT NULL RETURNING id`,
      [id, teamId]
    );
    return { outcome: result.rows.length ? "ok" : "not_found" };
  } catch (error) {
    // Something still points at the client (projects, invoices...), so it cannot be removed.
    if (errorCode(error) === FOREIGN_KEY_VIOLATION) return { outcome: "conflict", code: "IN_USE" };
    throw error;
  }
}

async function purgeDocument(id: string, teamId: string): Promise<ITrashActionResult> {
  const result = await db.query(
    `WITH RECURSIVE subtree AS (
       SELECT d.id
         FROM project_documents d JOIN projects p ON p.id = d.project_id AND p.team_id = $2
        WHERE d.id = $1 AND d.deleted_at IS NOT NULL
       UNION
       SELECT c.id FROM project_documents c JOIN subtree s ON c.parent_id = s.id
     )
     DELETE FROM project_documents WHERE id IN (SELECT id FROM subtree) RETURNING id`,
    [id, teamId]
  );
  return { outcome: result.rows.length ? "ok" : "not_found" };
}

async function purgeFile(id: string, teamId: string): Promise<ITrashActionResult> {
  const replacementKeys = await getAllReplacementObjectKeys(id);
  const result = await db.query(
    `DELETE FROM project_files WHERE id = $1 AND team_id = $2 AND status = 'trashed'
      RETURNING id, team_id, project_id, type`,
    [id, teamId]
  );
  if (!result.rows.length) return { outcome: "not_found" };

  await removeFileObjects(result.rows);
  replacementKeys.forEach(key => void deleteObject(key));
  return { outcome: "ok" };
}

async function removeFileObjects(files: Array<{ id: string; team_id: string; project_id: string; type: string }>) {
  for (const file of files) {
    try {
      await deleteObject(getProjectFileStorageKey(file.team_id, file.project_id, file.id, file.type));
    } catch (error) {
      log_error(error);
    }
  }
}

export async function purgeItem(type: TrashItemType, id: string, teamId: string): Promise<ITrashActionResult> {
  switch (type) {
    case "project":
      return purgeProject(id, teamId);
    case "task":
      return purgeTask(id, teamId);
    case "client":
      return purgeClient(id, teamId);
    case "document":
      return purgeDocument(id, teamId);
    case "file":
      return purgeFile(id, teamId);
  }
}

export interface ITrashSweepSummary {
  deleted: number;
  skipped: number;
  failed: number;
}

/**
 * Deletes for good every trashed item of the team (or, with `olderThanDays`, only those past retention).
 * Items that cannot be removed (e.g. a client that is still referenced) are counted as skipped.
 * Only top-level items are purged: their dependents (subtasks, child pages) go with them.
 */
export async function purgeAll(teamId: string | null, olderThanDays?: number): Promise<ITrashSweepSummary> {
  const summary: ITrashSweepSummary = { deleted: 0, skipped: 0, failed: 0 };
  const cutoff = olderThanDays === undefined ? null : olderThanDays;

  // Projects first: purging one removes its tasks, documents and files, so those need no separate pass.
  const candidates = await db.query(
    `SELECT 'project'::text AS type, p.id, p.team_id
       FROM projects p
      WHERE p.deleted_at IS NOT NULL AND ($1::uuid IS NULL OR p.team_id = $1)
        AND ($2::int IS NULL OR p.deleted_at < NOW() - make_interval(days => $2::int))
     UNION ALL
     SELECT 'task', t.id, p.team_id
       FROM tasks t JOIN projects p ON p.id = t.project_id
       LEFT JOIN tasks parent ON parent.id = t.parent_task_id
      WHERE t.deleted_at IS NOT NULL AND p.deleted_at IS NULL AND ($1::uuid IS NULL OR p.team_id = $1)
        AND ($2::int IS NULL OR t.deleted_at < NOW() - make_interval(days => $2::int))
        AND (parent.id IS NULL OR parent.deleted_at IS DISTINCT FROM t.deleted_at)
     UNION ALL
     SELECT 'client', c.id, c.team_id
       FROM clients c
      WHERE c.deleted_at IS NOT NULL AND c.purged_at IS NULL AND ($1::uuid IS NULL OR c.team_id = $1)
        AND ($2::int IS NULL OR c.deleted_at < NOW() - make_interval(days => $2::int))
        AND NOT ${PORTAL_FOOTPRINT}
     UNION ALL
     SELECT 'document', d.id, p.team_id
       FROM project_documents d JOIN projects p ON p.id = d.project_id
       LEFT JOIN project_documents parent ON parent.id = d.parent_id
      WHERE d.deleted_at IS NOT NULL AND p.deleted_at IS NULL AND ($1::uuid IS NULL OR p.team_id = $1)
        AND ($2::int IS NULL OR d.deleted_at < NOW() - make_interval(days => $2::int))
        AND (parent.id IS NULL OR parent.deleted_at IS DISTINCT FROM d.deleted_at)
     UNION ALL
     SELECT 'file', f.id, f.team_id
       FROM project_files f JOIN projects p ON p.id = f.project_id
      WHERE f.status = 'trashed' AND p.deleted_at IS NULL AND ($1::uuid IS NULL OR f.team_id = $1)
        AND ($2::int IS NULL OR f.deleted_at < NOW() - make_interval(days => $2::int))`,
    [teamId, cutoff]
  );

  for (const row of candidates.rows as Array<{ type: TrashItemType; id: string; team_id: string }>) {
    try {
      const result = await purgeItem(row.type, row.id, row.team_id);
      if (result.outcome === "ok") summary.deleted += 1;
      else summary.skipped += 1;
    } catch (error) {
      summary.failed += 1;
      log_error(error);
    }
  }
  return summary;
}
