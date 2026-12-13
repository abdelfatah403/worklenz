import db from "../config/db";
import { IPassportSession } from "../interfaces/passport-session";
import { ServerResponse } from "../models/server-response";
import { canUserEditTasks } from "../shared/assignee-task-scope";
import { checkPhaseCompletionGuard } from "../shared/phase-completion-guard";
import { getProjectRolePermissionFlags } from "../shared/project-role-permissions";
import { isTaskCreationRestricted } from "../shared/task-creation-restriction";
import { isValidUuid } from "../shared/validation-helpers";
import TaskClipboardService, { ClipboardError, IClipboardServiceResponse } from "./task-clipboard.service";

/**
 * Server side of Ctrl+Z for the bulk bar: restore tasks just moved to the trash, and put back the
 * previous values (status, priority, phase, dates, assignees) of tasks changed in bulk. Both check
 * the user's permissions again and apply all or nothing inside one transaction.
 */

export const MAX_UNDO_TASKS = 500;

export interface IRestoreTaskValue {
  id: string;
  status_id?: string;
  priority_id?: string;
  phase_id?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  /** Team member ids. */
  assignees?: string[];
}

export interface IRestoreValuesPayload {
  project_id: string;
  tasks: IRestoreTaskValue[];
}

type ParseResult<T> = { ok: true; value: T } | { ok: false; message: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isUuid = (value: unknown): value is string => typeof value === "string" && isValidUuid(value);
const isDateOrNull = (value: unknown): value is string | null =>
  value === null || (typeof value === "string" && value.length <= 40 && !Number.isNaN(Date.parse(value)));

export const parseTaskIds = (body: unknown): ParseResult<string[]> => {
  const ids = isRecord(body) ? body.task_ids : null;
  if (!Array.isArray(ids) || !ids.length || !ids.every(isUuid)) {
    return { ok: false, message: "task_ids must be a non-empty list of task IDs" };
  }
  const unique = [...new Set(ids as string[])];
  if (unique.length > MAX_UNDO_TASKS) return { ok: false, message: `At most ${MAX_UNDO_TASKS} tasks at once` };
  return { ok: true, value: unique };
};

export const parseRestoreValuesPayload = (body: unknown): ParseResult<IRestoreValuesPayload> => {
  if (!isRecord(body) || !isUuid(body.project_id)) return { ok: false, message: "project_id is required" };
  if (!Array.isArray(body.tasks) || !body.tasks.length || body.tasks.length > MAX_UNDO_TASKS) {
    return { ok: false, message: "tasks must be a non-empty list" };
  }
  const tasks: IRestoreTaskValue[] = [];
  const seen = new Set<string>();
  for (const raw of body.tasks as unknown[]) {
    if (!isRecord(raw) || !isUuid(raw.id) || seen.has(raw.id)) return { ok: false, message: "Invalid task entry" };
    seen.add(raw.id);
    const task: IRestoreTaskValue = { id: raw.id };
    if (raw.status_id !== undefined) {
      if (!isUuid(raw.status_id)) return { ok: false, message: "Invalid status_id" };
      task.status_id = raw.status_id;
    }
    if (raw.priority_id !== undefined) {
      if (!isUuid(raw.priority_id)) return { ok: false, message: "Invalid priority_id" };
      task.priority_id = raw.priority_id;
    }
    if (raw.phase_id !== undefined) {
      if (raw.phase_id !== null && !isUuid(raw.phase_id)) return { ok: false, message: "Invalid phase_id" };
      task.phase_id = raw.phase_id as string | null;
    }
    for (const key of ["start_date", "end_date"] as const) {
      if (raw[key] !== undefined) {
        if (!isDateOrNull(raw[key])) return { ok: false, message: `Invalid ${key}` };
        task[key] = raw[key] as string | null;
      }
    }
    if (raw.assignees !== undefined) {
      if (!Array.isArray(raw.assignees) || !raw.assignees.every(isUuid)) return { ok: false, message: "Invalid assignees" };
      task.assignees = [...new Set(raw.assignees as string[])];
    }
    if (Object.keys(task).length === 1) return { ok: false, message: "Nothing to restore for a task" };
    tasks.push(task);
  }
  return { ok: true, value: { project_id: body.project_id, tasks } };
};

function fail(status: number, message: string, code?: string): never {
  throw new ClipboardError(status, message, code);
}

export default class TaskUndoService {
  /**
   * Undo of "Delete" from the bulk bar: the tasks went to the trash, so they are restored from it.
   * Only tasks the same user deleted, all of them or none.
   */
  public static async restoreDeletedTasks(taskIds: string[], user: IPassportSession | undefined): Promise<IClipboardServiceResponse> {
    if (!user?.id || !user.team_id) return { status: 401, response: new ServerResponse(false, null, "Authentication required") };
    try {
      if (user.is_guest) fail(403, "Guests cannot restore tasks");
      const projects = await TaskClipboardService.inTransaction(async (client) => {
        const found = await client.query(
          `SELECT t.id, t.project_id, t.deleted_at, t.deleted_by, t.parent_task_id,
                  p.deleted_at AS project_deleted_at, parent.deleted_at AS parent_deleted_at
           FROM tasks t
           JOIN projects p ON p.id = t.project_id AND p.team_id = $2
           LEFT JOIN tasks parent ON parent.id = t.parent_task_id
           WHERE t.id = ANY($1::UUID[])
           ORDER BY t.id FOR UPDATE OF t`,
          [taskIds, user.team_id]
        );
        const rows = found.rows as Array<{ id: string; project_id: string; deleted_at: string | null; deleted_by: string | null; parent_task_id: string | null; project_deleted_at: string | null; parent_deleted_at: string | null }>;
        const selected = new Set(taskIds);
        const stale = rows.length !== taskIds.length || rows.some((row) =>
          !row.deleted_at || row.deleted_by !== user.id || row.project_deleted_at ||
          (row.parent_task_id && row.parent_deleted_at && !selected.has(row.parent_task_id)));
        if (stale) fail(409, "These tasks can no longer be restored automatically. Look for them in the trash.", "UNDO_STALE");

        const projectIds = [...new Set(rows.map((row) => row.project_id))];
        for (const projectId of projectIds) {
          const flags = await getProjectRolePermissionFlags(user.id, projectId);
          if (!flags.delete_tasks) fail(403, "You no longer have permission to restore these tasks");
        }

        // Same statement as the trash's own restore: the subtree trashed together comes back together.
        await client.query(
          `WITH RECURSIVE subtree AS (
             SELECT id, deleted_at FROM tasks WHERE id = ANY($1::UUID[])
             UNION
             SELECT c.id, c.deleted_at FROM tasks c JOIN subtree s ON c.parent_task_id = s.id
              WHERE c.deleted_at = s.deleted_at
           )
           UPDATE tasks
              SET archived = COALESCE(trashed_prev_archived, FALSE),
                  trashed_prev_archived = NULL,
                  deleted_at = NULL,
                  deleted_by = NULL
            WHERE id IN (SELECT id FROM subtree)`,
          [taskIds]
        );
        return projectIds;
      });
      return { status: 200, response: new ServerResponse(true, { count: taskIds.length }), refreshProjectIds: projects };
    } catch (error) {
      return TaskClipboardService.toResponse(error);
    }
  }

  /**
   * Current status, priority, phase, dates and assignees of tasks the user may edit. The task list
   * takes this picture right before a bulk change so that Ctrl+Z can put the values back.
   */
  public static async snapshotValues(taskIds: string[], user: IPassportSession | undefined): Promise<IClipboardServiceResponse> {
    if (!user?.id || !user.team_id) return { status: 401, response: new ServerResponse(false, null, "Authentication required") };
    try {
      if (user.is_guest) fail(403, "Guests cannot change tasks in bulk");
      const result = await db.query(
        `SELECT t.id, t.project_id, t.status_id, t.priority_id, t.start_date, t.end_date,
                (SELECT tp.phase_id FROM task_phase tp WHERE tp.task_id = t.id) AS phase_id,
                COALESCE((SELECT ARRAY_AGG(ta.team_member_id) FROM tasks_assignees ta WHERE ta.task_id = t.id), ARRAY[]::UUID[]) AS assignees
         FROM tasks t
         JOIN projects p ON p.id = t.project_id AND p.team_id = $2 AND p.deleted_at IS NULL
         WHERE t.id = ANY($1::UUID[]) AND t.deleted_at IS NULL`,
        [taskIds, user.team_id]
      );
      if (result.rowCount !== taskIds.length) fail(404, "Some of the tasks no longer exist");
      // canUserEditTasks only covers the per-task (assignee / phase) scope: project access is checked first.
      for (const projectId of new Set((result.rows as Array<{ project_id: string }>).map((row) => row.project_id))) {
        const flags = await getProjectRolePermissionFlags(user.id, projectId);
        if (!flags.edit_tasks) fail(403, "You do not have permission to change these tasks");
      }
      if (!(await canUserEditTasks(user.id, taskIds, user))) fail(403, "You cannot change one or more of these tasks");
      return { status: 200, response: new ServerResponse(true, result.rows) };
    } catch (error) {
      return TaskClipboardService.toResponse(error);
    }
  }

  /** Undo of a bulk change: every listed task gets its previous values back. */
  public static async restoreValues(payload: IRestoreValuesPayload, user: IPassportSession | undefined): Promise<IClipboardServiceResponse> {
    if (!user?.id || !user.team_id) return { status: 401, response: new ServerResponse(false, null, "Authentication required") };
    try {
      if (user.is_guest) fail(403, "Guests cannot change tasks in bulk");
      const ids = payload.tasks.map((task) => task.id);
      const project = await db.query("SELECT id FROM projects WHERE id = $1 AND team_id = $2 AND deleted_at IS NULL", [payload.project_id, user.team_id]);
      if (!project.rowCount) fail(404, "Project not found");
      const flags = await getProjectRolePermissionFlags(user.id, payload.project_id);
      if (!flags.edit_tasks || (await isTaskCreationRestricted(user.id, payload.project_id))) {
        fail(403, "You do not have permission to change these tasks");
      }
      if (!(await canUserEditTasks(user.id, ids, user))) fail(403, "You cannot change one or more of these tasks");

      for (const task of payload.tasks) {
        if (!task.status_id) continue;
        const guard = await checkPhaseCompletionGuard(user.id, task.id, task.status_id);
        if (guard.blocked) fail(403, `Only the phase assignee (${guard.blockerName || "phase assignee"}) can complete tasks in this phase`, "PHASE_GUARD");
      }

      await TaskClipboardService.inTransaction(async (client) => {
        const locked = await client.query(
          "SELECT id FROM tasks WHERE id = ANY($1::UUID[]) AND project_id = $2 AND deleted_at IS NULL ORDER BY id FOR UPDATE",
          [ids, payload.project_id]
        );
        if (locked.rowCount !== ids.length) fail(409, "Some of these tasks were moved or deleted, so the change cannot be undone", "UNDO_STALE");

        const json = JSON.stringify(payload.tasks);
        const valid = await client.query(
          `SELECT
             NOT EXISTS (SELECT 1 FROM JSONB_TO_RECORDSET($1::JSONB) AS s(status_id UUID)
                         WHERE s.status_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM task_statuses ts WHERE ts.id = s.status_id AND ts.project_id = $2)) AS statuses,
             NOT EXISTS (SELECT 1 FROM JSONB_TO_RECORDSET($1::JSONB) AS s(phase_id UUID)
                         WHERE s.phase_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM project_phases pp WHERE pp.id = s.phase_id AND pp.project_id = $2)) AS phases,
             NOT EXISTS (SELECT 1 FROM JSONB_TO_RECORDSET($1::JSONB) AS s(priority_id UUID)
                         WHERE s.priority_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM task_priorities tp WHERE tp.id = s.priority_id)) AS priorities,
             NOT EXISTS (SELECT 1 FROM JSONB_TO_RECORDSET($1::JSONB) AS s(id UUID, status_id UUID)
                         WHERE s.status_id IS NOT NULL AND can_update_task(s.id, s.status_id) IS NOT TRUE) AS dependencies`,
          [json, payload.project_id]
        );
        const checks = valid.rows[0] as { statuses: boolean; phases: boolean; priorities: boolean; dependencies: boolean };
        if (!checks.statuses || !checks.phases || !checks.priorities) {
          fail(409, "The previous status, phase or priority no longer exists, so the change cannot be undone", "UNDO_STALE");
        }
        if (!checks.dependencies) fail(409, "Some tasks cannot go back to their previous status until their dependencies are completed", "UNDO_STALE");

        const withKey = (key: keyof IRestoreTaskValue) => JSON.stringify(payload.tasks.filter((task) => task[key] !== undefined));

        await client.query(
          `UPDATE tasks t SET status_id = s.status_id
           FROM JSONB_TO_RECORDSET($1::JSONB) AS s(id UUID, status_id UUID)
           WHERE t.id = s.id AND t.status_id IS DISTINCT FROM s.status_id`,
          [withKey("status_id")]
        );
        await client.query(
          `UPDATE tasks t SET priority_id = s.priority_id
           FROM JSONB_TO_RECORDSET($1::JSONB) AS s(id UUID, priority_id UUID)
           WHERE t.id = s.id AND t.priority_id IS DISTINCT FROM s.priority_id`,
          [withKey("priority_id")]
        );
        await client.query(
          `UPDATE tasks t SET start_date = s.start_date
           FROM JSONB_TO_RECORDSET($1::JSONB) AS s(id UUID, start_date TIMESTAMPTZ) WHERE t.id = s.id`,
          [withKey("start_date")]
        );
        await client.query(
          `UPDATE tasks t SET end_date = s.end_date
           FROM JSONB_TO_RECORDSET($1::JSONB) AS s(id UUID, end_date TIMESTAMPTZ) WHERE t.id = s.id`,
          [withKey("end_date")]
        );

        const phaseTasks = payload.tasks.filter((task) => task.phase_id !== undefined);
        if (phaseTasks.length) {
          await client.query("DELETE FROM task_phase WHERE task_id = ANY($1::UUID[])", [phaseTasks.map((task) => task.id)]);
          await client.query(
            `INSERT INTO task_phase (task_id, phase_id)
             SELECT s.id, s.phase_id FROM JSONB_TO_RECORDSET($1::JSONB) AS s(id UUID, phase_id UUID)
             WHERE s.phase_id IS NOT NULL ON CONFLICT DO NOTHING`,
            [JSON.stringify(phaseTasks)]
          );
        }

        const assigneeTasks = payload.tasks.filter((task) => task.assignees !== undefined);
        if (assigneeTasks.length) {
          const pairs = assigneeTasks.flatMap((task) => (task.assignees as string[]).map((member) => ({ task_id: task.id, team_member_id: member })));
          const members = await client.query(
            `SELECT COUNT(*)::INT AS count FROM JSONB_TO_RECORDSET($1::JSONB) AS s(task_id UUID, team_member_id UUID)
             WHERE NOT EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = $2 AND pm.team_member_id = s.team_member_id)`,
            [JSON.stringify(pairs), payload.project_id]
          );
          if (Number(members.rows[0].count) > 0) fail(409, "A previous assignee is no longer a member of this project, so the change cannot be undone", "UNDO_STALE");
          await client.query("DELETE FROM tasks_assignees WHERE task_id = ANY($1::UUID[])", [assigneeTasks.map((task) => task.id)]);
          await client.query(
            `INSERT INTO tasks_assignees (task_id, team_member_id, project_member_id, assigned_by)
             SELECT s.task_id, s.team_member_id, pm.id, $3
             FROM JSONB_TO_RECORDSET($1::JSONB) AS s(task_id UUID, team_member_id UUID)
             INNER JOIN project_members pm ON pm.project_id = $2 AND pm.team_member_id = s.team_member_id
             ON CONFLICT DO NOTHING`,
            [JSON.stringify(pairs), payload.project_id, user.id]
          );
        }
      });
      return { status: 200, response: new ServerResponse(true, { count: ids.length }), refreshProjectIds: [payload.project_id] };
    } catch (error) {
      return TaskClipboardService.toResponse(error);
    }
  }
}
