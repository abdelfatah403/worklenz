import { randomUUID } from "crypto";
import { PoolClient } from "pg";

import db from "../config/db";
import { IPassportSession } from "../interfaces/passport-session";
import { ServerResponse } from "../models/server-response";
import {
  buildAssigneeScopeFilter,
  canUserEditTasks,
  resolveAssigneeTaskScope,
} from "../shared/assignee-task-scope";
import {
  ClipboardMode,
  IPastePhasePayload,
  IPasteTasksPayload,
  MAX_PASTE_TOTAL_TASKS,
  allocateCopiedName,
  orderTreeParentsFirst,
  pickRootTaskIds,
} from "../shared/clipboard-utils";
import { checkPhaseCompletionGuard } from "../shared/phase-completion-guard";
import { getProjectAccess } from "../shared/project-access";
import { getProjectRolePermissionFlags } from "../shared/project-role-permissions";
import { getRestrictionMessage, TASK_RESTRICTION_CODES } from "../shared/task-edit-restrictions";
import { copyObject, deleteObject, getKey, getTaskAttachmentKey } from "../shared/storage";
import { isTaskCreationRestricted } from "../shared/task-creation-restriction";
import { log_error } from "../shared/utils";
import { IActivityLogAttributeTypes, IActivityLogChangeType } from "./activity-logs/interfaces";

/**
 * Worklenz clipboard: paste of copied / cut tasks and phases, and the undo of a paste.
 *
 * Copy creates new tasks (subtasks included) in the target; Cut moves the same task rows, so their
 * comments, time logs and history travel with them. Everything runs in one transaction. A paste
 * records what is needed to reverse it in `task_undo_entries` (kept server-side for a short time and
 * tied to the user), and `undoPaste` reverses it after checking permissions again.
 *
 * The cross-project move follows TaskMoveService.moveTasksToProject ("Move to project"), with the
 * mapping done automatically (status by get_mapped_status_id, custom columns by key).
 */

export const UNDO_TTL_MINUTES = 30;

export interface IClipboardServiceResponse {
  status: number;
  response: ServerResponse<unknown>;
  /** Projects whose open clients must refresh (set on success). */
  refreshProjectIds?: string[];
}

export interface IPasteSkipped {
  /** People assigned in the source who are not members of the target project. */
  assignees_removed: number;
  /** Custom columns of the source that do not exist in the target (their values are not carried). */
  custom_columns_skipped: number;
  /** Dependencies to tasks that stay behind (Cut across projects). */
  dependencies_removed: number;
  /** Done tasks put back to "To Do" because only the phase assignee may complete tasks there. */
  statuses_reset: number;
}

export interface IPasteTasksResult {
  mode: ClipboardMode;
  noop: boolean;
  /** Top-level pasted tasks (new ids for Copy, the same ids for Cut). */
  task_ids: string[];
  count: number;
  /** Including subtasks. */
  total_count: number;
  attachments_copied: number;
  source_project_ids: string[];
  target_project_id: string;
  target_phase_id: string | null;
  skipped: IPasteSkipped;
  undo_token: string | null;
}

export interface IPastePhaseResult {
  mode: ClipboardMode;
  noop: boolean;
  phase_id: string;
  phase_name: string;
  renamed: boolean;
  phase_assignees_removed: number;
  tasks: IPasteTasksResult | null;
  source_project_id: string;
  target_project_id: string;
  undo_token: string | null;
}

interface IFileCopyJob {
  sourceKey: string;
  destinationKey: string;
}

interface ITaskSnapshot {
  id: string;
  project_id: string;
  parent_task_id: string | null;
  status_id: string;
  priority_id: string;
  task_no: string;
  sort_order: number;
  status_sort_order: number;
  priority_sort_order: number;
  phase_sort_order: number;
  member_sort_order: number | null;
  roadmap_sort_order: number;
  epic_id: string | null;
  release_id: string | null;
  done: boolean;
  completed_at: string | null;
  phase_id: string | null;
}

interface IAssigneeSnapshot {
  task_id: string;
  team_member_id: string;
  project_member_id: string;
  assigned_by: string;
}

interface ICustomValueSnapshot {
  task_id: string;
  column_id: string;
  text_value: string | null;
  number_value: string | null;
  date_value: string | null;
  boolean_value: boolean | null;
  json_value: unknown;
}

interface IDependencySnapshot {
  task_id: string;
  related_task_id: string;
  dependency_type: string;
}

interface ITaskGrantSnapshot {
  project_id: string;
  team_member_id: string;
  task_id: string;
}

interface IMoveSnapshot {
  source_project_id: string;
  target_project_id: string;
  tasks: ITaskSnapshot[];
  assignees: IAssigneeSnapshot[];
  custom_values: ICustomValueSnapshot[];
  dependencies: IDependencySnapshot[];
  task_grants: ITaskGrantSnapshot[];
}

interface ICopyUndo {
  target_project_id: string;
  created_task_ids: string[];
  created_root_ids: string[];
  attachment_keys: string[];
}

interface IPhaseSnapshot {
  id: string;
  project_id: string;
  name: string;
  sort_index: number | null;
  sprint_status: string;
  assignees_removed: string[];
  grants_removed: Array<{ project_id: string; team_member_id: string }>;
  /** Tasks left in the source project (in the trash) that pointed at the phase. */
  orphan_task_ids: string[];
}

type UndoPayload =
  | { kind: "tasks_copy"; copies: ICopyUndo[] }
  | { kind: "tasks_cut"; moves: IMoveSnapshot[] }
  | { kind: "phase_copy"; phase_id: string; target_project_id: string; copies: ICopyUndo[] }
  | { kind: "phase_cut"; phase: IPhaseSnapshot; target_project_id: string; moves: IMoveSnapshot[] };

/** Thrown inside a transaction to roll back and answer with a status and message. */
export class ClipboardError extends Error {
  constructor(public readonly status: number, message: string, public readonly code?: string) {
    super(message);
    this.name = "ClipboardError";
  }
}

function fail(status: number, message: string, code?: string): never {
  throw new ClipboardError(status, message, code);
}

const emptySkipped = (): IPasteSkipped => ({
  assignees_removed: 0,
  custom_columns_skipped: 0,
  dependencies_removed: 0,
  statuses_reset: 0,
});

const TREE_CTE = (extraChildFilter: string) => `
  WITH RECURSIVE tree AS (
    SELECT t.id, t.parent_task_id
    FROM tasks t
    WHERE t.id = ANY($1::UUID[])
    UNION
    SELECT c.id, c.parent_task_id
    FROM tasks c
    INNER JOIN tree ON c.parent_task_id = tree.id
    ${extraChildFilter}
  )`;

interface IProjectRow {
  id: string;
  name: string;
  team_id: string;
  phase_assignees_enabled: boolean;
}

interface IPasteContext {
  client: PoolClient;
  user: IPassportSession;
  mode: ClipboardMode;
  source: IProjectRow;
  target: IProjectRow;
  rootIds: string[];
  targetPhaseId: string | null;
  targetStatusId: string | null;
  targetPriorityId: string | null;
  /** Project copy: keep each task's phase by matching the phase name in the new project. */
  phaseByName?: boolean;
  copyLabels?: boolean;
  /** Done tasks may not be created in the target phase by this user (phase completion guard). */
  completionGuarded: boolean;
  skipped: IPasteSkipped;
  fileJobs: IFileCopyJob[];
}

export default class TaskClipboardService {
  /* ------------------------------------------------------------------ */
  /* Permissions                                                        */
  /* ------------------------------------------------------------------ */

  private static async loadProject(projectId: string, teamId: string | undefined): Promise<IProjectRow | null> {
    const result = await db.query(
      `SELECT id, name, team_id, COALESCE(phase_assignees_enabled, FALSE) AS phase_assignees_enabled
       FROM projects WHERE id = $1 AND team_id = $2 AND deleted_at IS NULL`,
      [projectId, teamId || null]
    );
    return (result.rows[0] as IProjectRow | undefined) || null;
  }

  /**
   * The user may add tasks to the target project: a non-guest who holds "Create tasks" there, is not
   * blocked by "restrict task creation", and (when their access is limited to some phases) pastes
   * into one of those phases.
   */
  public static async assertCanCreateTasksIn(
    user: IPassportSession,
    project: IProjectRow,
    phaseId: string | null
  ): Promise<void> {
    if (user.is_guest) fail(403, "Guests cannot paste tasks");
    const access = await getProjectAccess(user, project.id);
    if (!access.permissions.tasks) fail(403, "You do not have access to the destination project");
    const flags = await getProjectRolePermissionFlags(user.id, project.id);
    if (!flags.create_tasks) fail(403, "You do not have permission to create tasks in the destination project");
    if (await isTaskCreationRestricted(user.id, project.id)) {
      fail(403, "Task creation is restricted in the destination project");
    }
    await this.assertPhaseInScope(user, project, phaseId);
  }

  /** A person limited to some phases of a project may only put tasks into those phases. */
  private static async assertPhaseInScope(
    user: IPassportSession,
    project: IProjectRow,
    phaseId: string | null
  ): Promise<void> {
    const scope = await resolveAssigneeTaskScope(user.id, project.id, user);
    if (scope.applyFilter && scope.phaseIds && (!phaseId || !scope.phaseIds.includes(phaseId))) {
      fail(
        403,
        await getRestrictionMessage(user.id, TASK_RESTRICTION_CODES.PHASE_CREATE_FORBIDDEN),
        TASK_RESTRICTION_CODES.PHASE_CREATE_FORBIDDEN
      );
    }
  }

  /** Every given task is visible to the user in the source project (assignee / phase / override scope). */
  private static async assertCanSeeTasks(
    user: IPassportSession,
    project: IProjectRow,
    taskIds: string[]
  ): Promise<void> {
    const access = await getProjectAccess(user, project.id);
    if (!access.permissions.tasks) fail(403, "You do not have access to the source project");
    const visible = await this.filterVisibleTaskIds(user, project.id, taskIds);
    if (visible.length !== taskIds.length) fail(403, "You do not have access to one or more of these tasks");
  }

  private static async filterVisibleTaskIds(
    user: IPassportSession,
    projectId: string,
    taskIds: string[]
  ): Promise<string[]> {
    if (!taskIds.length) return [];
    const scope = await resolveAssigneeTaskScope(user.id, projectId, user);
    const filter = buildAssigneeScopeFilter(scope, "t.id", 3);
    const result = await db.query(
      `SELECT t.id FROM tasks t
       WHERE t.id = ANY($1::UUID[]) AND t.project_id = $2 AND t.deleted_at IS NULL
       ${filter.clause ? `AND ${filter.clause}` : ""}`,
      [taskIds, projectId, ...filter.params]
    );
    return result.rows.map((row: { id: string }) => row.id);
  }

  /**
   * Cut takes the tasks away from where they are: the user must hold "Edit tasks" on the source and be
   * allowed to edit each task (same rule as the existing "Move to project").
   */
  private static async assertCanTakeTasks(
    user: IPassportSession,
    project: IProjectRow,
    taskIds: string[]
  ): Promise<void> {
    if (user.is_guest) fail(403, "Guests cannot move tasks");
    const flags = await getProjectRolePermissionFlags(user.id, project.id);
    if (!flags.edit_tasks) {
      fail(403, "You do not have permission to move these tasks");
    }
    if (await isTaskCreationRestricted(user.id, project.id)) {
      fail(403, "Task changes are restricted in the source project");
    }
    if (!(await canUserEditTasks(user.id, taskIds, user))) {
      fail(403, "You cannot move one or more of these tasks");
    }
  }

  /* ------------------------------------------------------------------ */
  /* Paste tasks                                                        */
  /* ------------------------------------------------------------------ */

  public static async pasteTasks(payload: IPasteTasksPayload, user: IPassportSession | undefined): Promise<IClipboardServiceResponse> {
    if (!user?.id || !user.team_id) return this.error(401, "Authentication required");
    try {
      const target = await this.loadProject(payload.target_project_id, user.team_id);
      if (!target) fail(404, "Destination project not found");
      const targetProject = target as IProjectRow;

      const selected = await db.query(
        `WITH RECURSIVE up AS (
           SELECT t.id, t.parent_task_id, t.project_id, t.deleted_at, TRUE AS selected
           FROM tasks t WHERE t.id = ANY($1::UUID[])
           UNION
           SELECT p.id, p.parent_task_id, p.project_id, p.deleted_at, FALSE
           FROM tasks p INNER JOIN up ON up.parent_task_id = p.id
         )
         SELECT id, parent_task_id, project_id, deleted_at, BOOL_OR(selected) AS selected
         FROM up GROUP BY id, parent_task_id, project_id, deleted_at`,
        [payload.task_ids]
      );
      const rows = selected.rows as Array<{ id: string; parent_task_id: string | null; project_id: string; deleted_at: string | null; selected: boolean }>;
      const byId = new Map(rows.map((row) => [row.id, row]));
      if (payload.task_ids.some((id) => !byId.get(id) || byId.get(id)?.deleted_at)) {
        fail(404, "Some of the tasks no longer exist", "TASKS_GONE");
      }
      const rootIds = pickRootTaskIds(payload.task_ids, rows);

      const { phaseId, statusId, priorityId } = await this.resolveTargetGroup(payload, targetProject);

      const bySourceProject = new Map<string, string[]>();
      for (const id of rootIds) {
        const projectId = (byId.get(id) as { project_id: string }).project_id;
        bySourceProject.set(projectId, [...(bySourceProject.get(projectId) || []), id]);
      }

      const groups: Array<{ source: IProjectRow; rootIds: string[] }> = [];
      for (const [projectId, ids] of bySourceProject) {
        const source = await this.loadProject(projectId, user.team_id);
        if (!source) fail(403, "The tasks must belong to the current team");
        groups.push({ source: source as IProjectRow, rootIds: ids });
      }

      for (const group of groups) {
        const sameProject = group.source.id === targetProject.id;
        await this.assertCanSeeTasks(user, group.source, group.rootIds);
        if (payload.mode === "cut") {
          await this.assertCanTakeTasks(user, group.source, group.rootIds);
          if (sameProject) await this.assertPhaseInScope(user, targetProject, phaseId ?? null);
          else await this.assertCanCreateTasksIn(user, targetProject, phaseId);
        } else {
          await this.assertCanCreateTasksIn(user, targetProject, phaseId);
        }
      }

      // Cut into a "done" status group is a status change: the phase completion guard applies as usual.
      if (payload.mode === "cut" && statusId) {
        for (const id of rootIds) {
          const guard = await checkPhaseCompletionGuard(user.id, id, statusId);
          if (guard.blocked) {
            fail(403, `Only the phase assignee (${guard.blockerName || "phase assignee"}) can complete tasks in this phase`, "PHASE_GUARD");
          }
        }
      }
      const completionGuarded = payload.mode === "copy"
        ? await this.isCompletionGuarded(user, targetProject, phaseId)
        : false;

      const fileJobs: IFileCopyJob[] = [];
      const result = await this.inTransaction(async (client) => {
        const skipped = emptySkipped();
        const copies: ICopyUndo[] = [];
        const moves: IMoveSnapshot[] = [];
        const pastedRootIds: string[] = [];
        let total = 0;
        let attachments = 0;
        let noop = true;

        for (const group of groups) {
          const ctx: IPasteContext = {
            client, user, mode: payload.mode, source: group.source, target: targetProject,
            rootIds: group.rootIds, targetPhaseId: phaseId, targetStatusId: statusId, targetPriorityId: priorityId,
            copyLabels: true, completionGuarded, skipped, fileJobs,
          };
          if (payload.mode === "copy") {
            const before = fileJobs.length;
            const copy = await this.copyTaskTrees(ctx);
            copies.push(copy);
            pastedRootIds.push(...copy.created_root_ids);
            total += copy.created_task_ids.length;
            attachments += fileJobs.length - before;
            noop = false;
          } else {
            const move = await this.moveTaskTrees(ctx);
            if (move) {
              moves.push(move);
              total += move.tasks.length;
              noop = false;
            }
            pastedRootIds.push(...group.rootIds);
          }
        }

        const undoToken = noop
          ? null
          : await this.saveUndo(client, user, targetProject.id,
            payload.mode === "copy" ? { kind: "tasks_copy", copies } : { kind: "tasks_cut", moves });

        const body: IPasteTasksResult = {
          mode: payload.mode,
          noop,
          task_ids: pastedRootIds,
          count: pastedRootIds.length,
          total_count: total,
          attachments_copied: attachments,
          source_project_ids: groups.map((group) => group.source.id),
          target_project_id: targetProject.id,
          target_phase_id: phaseId,
          skipped,
          undo_token: undoToken,
        };
        return body;
      });

      await this.runFileJobs(fileJobs);
      return {
        status: 200,
        response: new ServerResponse(true, result),
        refreshProjectIds: [...new Set([targetProject.id, ...result.source_project_ids])],
      };
    } catch (error) {
      return this.toResponse(error);
    }
  }

  private static async resolveTargetGroup(
    payload: IPasteTasksPayload,
    target: IProjectRow
  ): Promise<{ phaseId: string | null; statusId: string | null; priorityId: string | null }> {
    let statusId: string | null = null;
    let priorityId: string | null = null;
    if (payload.target_phase_id) {
      const phase = await db.query("SELECT 1 FROM project_phases WHERE id = $1 AND project_id = $2", [payload.target_phase_id, target.id]);
      if (!phase.rowCount) fail(400, "The destination phase does not belong to the destination project");
    }
    if (payload.target_group?.type === "status") {
      const status = await db.query("SELECT 1 FROM task_statuses WHERE id = $1 AND project_id = $2", [payload.target_group.id, target.id]);
      if (!status.rowCount) fail(400, "The destination status does not belong to the destination project");
      statusId = payload.target_group.id;
    }
    if (payload.target_group?.type === "priority") {
      const priority = await db.query("SELECT 1 FROM task_priorities WHERE id = $1", [payload.target_group.id]);
      if (!priority.rowCount) fail(400, "The destination priority does not exist");
      priorityId = payload.target_group.id;
    }
    return { phaseId: payload.target_phase_id, statusId, priorityId };
  }

  /**
   * Same rule as the phase completion guard: in a project with phase assignees, only the assignees of
   * the phase (or an Owner/Admin) complete tasks there. A copy landing in such a phase starts as To Do.
   */
  private static async isCompletionGuarded(
    user: IPassportSession,
    target: IProjectRow,
    phaseId: string | null
  ): Promise<boolean> {
    if (!phaseId || !target.phase_assignees_enabled) return false;
    if (user.owner || user.is_admin) return false;
    const result = await db.query(
      `SELECT COUNT(*)::INT AS total,
              COUNT(*) FILTER (WHERE tm.user_id = $2)::INT AS mine
       FROM project_phase_assignees ppa
       JOIN team_members tm ON tm.id = ppa.team_member_id AND tm.team_id = $3
       WHERE ppa.phase_id = $1
         AND (COALESCE(tm.active, FALSE) = TRUE OR EXISTS (
               SELECT 1 FROM project_members pm WHERE pm.project_id = $4 AND pm.team_member_id = tm.id))`,
      [phaseId, user.id, target.team_id, target.id]
    );
    const row = result.rows[0] as { total: number; mine: number };
    return row.total > 0 && row.mine === 0;
  }

  /* ------------------------------------------------------------------ */
  /* Copy                                                               */
  /* ------------------------------------------------------------------ */

  /** Creates copies of the root tasks and their subtasks in the target project. */
  public static async copyTaskTrees(ctx: IPasteContext): Promise<ICopyUndo> {
    const { client, source, target, user } = ctx;
    const sameProject = source.id === target.id;

    const treeResult = await client.query(
      `${TREE_CTE("WHERE c.archived IS FALSE AND c.deleted_at IS NULL")}
       SELECT tree.id, tree.parent_task_id FROM tree`,
      [ctx.rootIds]
    );
    const treeRows = treeResult.rows as Array<{ id: string; parent_task_id: string | null }>;
    if (treeRows.length > MAX_PASTE_TOTAL_TASKS) fail(400, `You can paste at most ${MAX_PASTE_TOTAL_TASKS} tasks (subtasks included) at once`);
    const oldIds = orderTreeParentsFirst(ctx.rootIds, treeRows);
    const newIds: string[] = oldIds.map(() => randomUUID());
    const order = oldIds.map((_, index) => index + 1);
    const rootSet = new Set(ctx.rootIds);

    const statusMap = await this.buildStatusMap(ctx, oldIds, true);
    const baseSort = await this.nextSortOrder(client, target.id);

    const mapSql = `map AS (
      SELECT * FROM UNNEST($1::UUID[], $2::UUID[], $3::INT[]) AS m(old_id, new_id, ord)
    )`;
    await client.query(
      `WITH ${mapSql},
       status_map AS (SELECT * FROM UNNEST($4::UUID[], $5::UUID[], $6::BOOLEAN[]) AS s(old_id, new_id, is_done))
       INSERT INTO tasks (id, name, description, total_minutes, start_date, end_date, due_time, priority_id,
                          project_id, reporter_id, parent_task_id, status_id, sort_order, billable, fixed_cost,
                          weight, story_points, issue_type, epic_id, done, completed_at)
       SELECT m.new_id, t.name, t.description, t.total_minutes, t.start_date, t.end_date, t.due_time,
              CASE WHEN pm.new_id IS NULL AND $10::UUID IS NOT NULL THEN $10::UUID ELSE t.priority_id END,
              $7::UUID, $8::UUID, pm.new_id, sm.new_id, $9::INT + m.ord, t.billable, t.fixed_cost,
              t.weight, t.story_points, t.issue_type,
              CASE WHEN $11::BOOLEAN THEN t.epic_id ELSE NULL END,
              sm.is_done,
              CASE WHEN sm.is_done THEN CURRENT_TIMESTAMP ELSE NULL END
       FROM tasks t
       INNER JOIN map m ON m.old_id = t.id
       LEFT JOIN map pm ON pm.old_id = t.parent_task_id
       INNER JOIN status_map sm ON sm.old_id = t.id
       ORDER BY m.ord`,
      [oldIds, newIds, order, statusMap.taskIds, statusMap.statusIds, statusMap.isDone,
        target.id, user.id, baseSort, ctx.targetPriorityId, sameProject]
    );

    if (ctx.copyLabels !== false) {
      await client.query(
        `WITH ${mapSql}
         INSERT INTO task_labels (task_id, label_id)
         SELECT m.new_id, tl.label_id FROM task_labels tl INNER JOIN map m ON m.old_id = tl.task_id
         ON CONFLICT DO NOTHING`,
        [oldIds, newIds, order]
      );
    }

    ctx.skipped.assignees_removed += await this.countMissingAssignees(client, oldIds, target.id);
    await client.query(
      `WITH ${mapSql}
       INSERT INTO tasks_assignees (task_id, team_member_id, project_member_id, assigned_by)
       SELECT m.new_id, ta.team_member_id, dest.id, $4::UUID
       FROM tasks_assignees ta
       INNER JOIN map m ON m.old_id = ta.task_id
       INNER JOIN project_members dest ON dest.project_id = $5 AND dest.team_member_id = ta.team_member_id
       ON CONFLICT DO NOTHING`,
      [oldIds, newIds, order, user.id, target.id]
    );

    ctx.skipped.custom_columns_skipped += await this.countMissingCustomColumns(client, oldIds, target.id);
    await client.query(
      `WITH ${mapSql}
       INSERT INTO cc_column_values (task_id, column_id, text_value, number_value, date_value, boolean_value, json_value)
       SELECT m.new_id, dest.id, v.text_value, v.number_value, v.date_value, v.boolean_value, v.json_value
       FROM cc_column_values v
       INNER JOIN map m ON m.old_id = v.task_id
       INNER JOIN cc_custom_columns src ON src.id = v.column_id
       INNER JOIN cc_custom_columns dest ON dest.project_id = $4 AND dest.key = src.key
       ON CONFLICT (task_id, column_id) DO NOTHING`,
      [oldIds, newIds, order, target.id]
    );

    if (ctx.targetPhaseId) {
      await client.query(
        "INSERT INTO task_phase (task_id, phase_id) SELECT UNNEST($1::UUID[]), $2 ON CONFLICT DO NOTHING",
        [newIds, ctx.targetPhaseId]
      );
    } else if (sameProject || ctx.phaseByName) {
      await client.query(
        `WITH ${mapSql}
         INSERT INTO task_phase (task_id, phase_id)
         SELECT m.new_id, dest.id
         FROM task_phase tp
         INNER JOIN map m ON m.old_id = tp.task_id
         INNER JOIN project_phases src ON src.id = tp.phase_id
         INNER JOIN project_phases dest ON dest.project_id = $4 AND dest.name = src.name
         ON CONFLICT DO NOTHING`,
        [oldIds, newIds, order, target.id]
      );
    }

    // Dependencies between two copied tasks are kept; links to tasks outside the copy are not.
    await client.query(
      `WITH ${mapSql}
       INSERT INTO task_dependencies (task_id, related_task_id, dependency_type)
       SELECT a.new_id, b.new_id, td.dependency_type
       FROM task_dependencies td
       INNER JOIN map a ON a.old_id = td.task_id
       INNER JOIN map b ON b.old_id = td.related_task_id
       ON CONFLICT DO NOTHING`,
      [oldIds, newIds, order]
    );

    const attachmentKeys = await this.copyAttachmentRows(ctx, oldIds, newIds);

    const createdRootIds = newIds.filter((_, index) => rootSet.has(oldIds[index]));
    await this.autoAssignPhaseAssignees(ctx, createdRootIds, null);

    return {
      target_project_id: target.id,
      created_task_ids: newIds,
      created_root_ids: createdRootIds,
      attachment_keys: attachmentKeys,
    };
  }

  /**
   * Attachments are duplicated the way "Duplicate task" does it: a new task_attachments row per file,
   * and the stored file is copied after the transaction commits.
   */
  private static async copyAttachmentRows(ctx: IPasteContext, oldIds: string[], newIds: string[]): Promise<string[]> {
    const newIdOf = new Map(oldIds.map((id, index) => [id, newIds[index]]));
    const result = await ctx.client.query(
      `SELECT id, name, size, type, task_id, team_id, project_id, uploaded_by
       FROM task_attachments WHERE task_id = ANY($1::UUID[]) ORDER BY created_at`,
      [oldIds]
    );
    const rows = result.rows as Array<{ id: string; name: string; size: string; type: string; task_id: string; team_id: string; project_id: string; uploaded_by: string }>;
    if (!rows.length) return [];

    const ids = rows.map(() => randomUUID());
    await ctx.client.query(
      `INSERT INTO task_attachments (id, name, size, type, task_id, team_id, project_id, uploaded_by)
       SELECT * FROM UNNEST($1::UUID[], $2::TEXT[], $3::BIGINT[], $4::TEXT[], $5::UUID[], $6::UUID[], $7::UUID[], $8::UUID[])`,
      [ids, rows.map((r) => r.name), rows.map((r) => r.size), rows.map((r) => r.type),
        rows.map((r) => newIdOf.get(r.task_id)), rows.map((r) => r.team_id),
        rows.map(() => ctx.target.id), rows.map((r) => r.uploaded_by)]
    );
    const keys: string[] = [];
    rows.forEach((row, index) => {
      const destinationKey = getKey(row.team_id, ctx.target.id, ids[index], row.type);
      ctx.fileJobs.push({ sourceKey: getKey(row.team_id, row.project_id, row.id, row.type), destinationKey });
      keys.push(destinationKey);
    });
    return keys;
  }

  /* ------------------------------------------------------------------ */
  /* Cut (move)                                                         */
  /* ------------------------------------------------------------------ */

  /** Moves the root tasks and their subtasks. Returns null when nothing had to change. */
  public static async moveTaskTrees(ctx: IPasteContext): Promise<IMoveSnapshot | null> {
    const { client, source, target } = ctx;
    const sameProject = source.id === target.id;
    if (sameProject && !ctx.targetPhaseId && !ctx.targetStatusId && !ctx.targetPriorityId) return null;

    // Across projects the whole subtree travels (archived and trashed subtasks included, so no
    // child is left behind in another project). Inside a project only the selected tasks change.
    const treeResult = await client.query(
      `${TREE_CTE("")} SELECT tree.id, tree.parent_task_id FROM tree`,
      [ctx.rootIds]
    );
    const treeRows = treeResult.rows as Array<{ id: string; parent_task_id: string | null }>;
    if (treeRows.length > MAX_PASTE_TOTAL_TASKS) fail(400, `You can paste at most ${MAX_PASTE_TOTAL_TASKS} tasks (subtasks included) at once`);
    const allIds = orderTreeParentsFirst(ctx.rootIds, treeRows);

    const locked = await client.query(
      "SELECT id FROM tasks WHERE id = ANY($1::UUID[]) AND project_id = $2 ORDER BY id FOR UPDATE",
      [allIds, source.id]
    );
    if (locked.rowCount !== allIds.length) fail(409, "Some of the tasks changed. Refresh and try again.", "TASKS_CHANGED");
    if (!(await canUserEditTasks(ctx.user.id, allIds, ctx.user, client))) {
      fail(403, "You cannot move one or more of these tasks");
    }

    const snapshot = await this.snapshotTasks(client, source.id, target.id, allIds);

    if (sameProject) {
      await this.moveWithinProject(ctx, allIds, snapshot);
      return snapshot;
    }

    const statusMap = await this.buildStatusMap(ctx, allIds, false);
    const baseSort = await this.nextSortOrder(client, target.id);
    const counter = await client.query(
      "UPDATE projects SET tasks_counter = COALESCE(tasks_counter, 0) + $2 WHERE id = $1 RETURNING tasks_counter",
      [target.id, allIds.length]
    );
    const firstTaskNo = Number(counter.rows[0].tasks_counter) - allIds.length;

    const removedDeps = await client.query(
      `DELETE FROM task_dependencies td
       WHERE (td.task_id = ANY($1::UUID[]) AND NOT (td.related_task_id = ANY($1::UUID[])))
          OR (td.related_task_id = ANY($1::UUID[]) AND NOT (td.task_id = ANY($1::UUID[])))
       RETURNING td.task_id, td.related_task_id, td.dependency_type`,
      [allIds]
    );
    snapshot.dependencies = removedDeps.rows as IDependencySnapshot[];
    ctx.skipped.dependencies_removed += snapshot.dependencies.length;

    await this.copyFilesForMove(client, allIds, target.id);
    await this.setProjectOnTaskTables(client, allIds, target.id);

    await client.query(
      `WITH map AS (
         SELECT * FROM UNNEST($1::UUID[], $2::INT[]) AS m(id, ord)
       ), status_map AS (
         SELECT * FROM UNNEST($3::UUID[], $4::UUID[], $5::BOOLEAN[]) AS s(id, status_id, is_done)
       )
       UPDATE tasks t
       SET project_id = $6,
           status_id = sm.status_id,
           priority_id = CASE WHEN $9::UUID IS NOT NULL AND t.id = ANY($10::UUID[]) THEN $9::UUID ELSE t.priority_id END,
           release_id = NULL,
           epic_id = NULL,
           task_no = $7::BIGINT + m.ord,
           sort_order = $8::INT + m.ord,
           done = sm.is_done,
           status_sort_order = 0,
           priority_sort_order = 0,
           phase_sort_order = 0,
           member_sort_order = 0,
           roadmap_sort_order = 0,
           parent_task_id = CASE WHEN t.parent_task_id = ANY($1::UUID[]) THEN t.parent_task_id ELSE NULL END
       FROM map m
       INNER JOIN status_map sm ON sm.id = m.id
       WHERE t.id = m.id`,
      [allIds, allIds.map((_, index) => index + 1), statusMap.taskIds, statusMap.statusIds, statusMap.isDone,
        target.id, firstTaskNo, baseSort, ctx.targetPriorityId, ctx.rootIds]
    );
    // A task that was done and stays done keeps the day it was completed.
    await client.query(
      `UPDATE tasks t SET completed_at = s.completed_at
       FROM JSONB_TO_RECORDSET($1::JSONB) AS s(id UUID, completed_at TIMESTAMPTZ)
       WHERE t.id = s.id AND t.completed_at IS NOT NULL AND s.completed_at IS NOT NULL`,
      [JSON.stringify(snapshot.tasks.map((task) => ({ id: task.id, completed_at: task.completed_at })))]
    );

    await client.query("DELETE FROM task_phase WHERE task_id = ANY($1::UUID[])", [allIds]);
    if (ctx.targetPhaseId) {
      await client.query(
        "INSERT INTO task_phase (task_id, phase_id) SELECT UNNEST($1::UUID[]), $2 ON CONFLICT DO NOTHING",
        [allIds, ctx.targetPhaseId]
      );
    }

    ctx.skipped.custom_columns_skipped += await this.countMissingCustomColumns(client, allIds, target.id);
    await client.query(
      `UPDATE cc_column_values v SET column_id = dest.id
       FROM cc_custom_columns src
       INNER JOIN cc_custom_columns dest ON dest.project_id = $2 AND dest.key = src.key
       WHERE v.task_id = ANY($1::UUID[]) AND v.column_id = src.id AND src.project_id <> $2`,
      [allIds, target.id]
    );
    await client.query(
      `DELETE FROM cc_column_values v
       WHERE v.task_id = ANY($1::UUID[])
         AND NOT EXISTS (SELECT 1 FROM cc_custom_columns c WHERE c.id = v.column_id AND c.project_id = $2)`,
      [allIds, target.id]
    );

    ctx.skipped.assignees_removed += await this.countMissingAssignees(client, allIds, target.id);
    await client.query(
      `DELETE FROM tasks_assignees ta
       WHERE ta.task_id = ANY($1::UUID[])
         AND NOT EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = $2 AND pm.team_member_id = ta.team_member_id)`,
      [allIds, target.id]
    );
    await client.query(
      `UPDATE tasks_assignees ta SET project_member_id = pm.id
       FROM project_members pm
       WHERE ta.task_id = ANY($1::UUID[]) AND pm.project_id = $2 AND pm.team_member_id = ta.team_member_id`,
      [allIds, target.id]
    );

    // "Tasks" access grants are per project: they do not follow a task into another project.
    const grants = await client.query(
      "DELETE FROM project_access_task_grants WHERE task_id = ANY($1::UUID[]) RETURNING project_id, team_member_id, task_id",
      [allIds]
    );
    snapshot.task_grants = grants.rows as ITaskGrantSnapshot[];

    await this.logMove(ctx, allIds, source.name, target.name);
    await this.autoAssignPhaseAssignees(ctx, ctx.rootIds, null);
    return snapshot;
  }

  /** Cut + paste inside one project: change phase / status / priority of the selected tasks. */
  private static async moveWithinProject(ctx: IPasteContext, allIds: string[], snapshot: IMoveSnapshot): Promise<void> {
    const { client, user } = ctx;
    const body = (extra: Record<string, string>) =>
      JSON.stringify({ ...extra, tasks: ctx.rootIds.map((id) => ({ id })) });

    if (ctx.targetPhaseId) {
      // Same function as the bulk bar's "Change phase": cascades to subtasks when the project says so, and logs.
      await client.query("SELECT bulk_change_tasks_phase($1, $2)", [body({ phase_id: ctx.targetPhaseId }), user.id]);
      const previous = new Map(snapshot.tasks.map((task) => [task.id, task.phase_id]));
      await this.autoAssignPhaseAssignees(ctx, ctx.rootIds, previous);
    }
    if (ctx.targetStatusId) {
      const failed = await client.query("SELECT bulk_change_tasks_status($1, $2) AS failed", [body({ status_id: ctx.targetStatusId }), user.id]);
      const failedIds = (failed.rows[0]?.failed as string[] | null) || [];
      if (failedIds.length) fail(409, "Some tasks cannot move to this status until their dependencies are completed", "DEPENDENCIES");
    }
    if (ctx.targetPriorityId) {
      await client.query("SELECT bulk_change_tasks_priority($1, $2)", [body({ priority_id: ctx.targetPriorityId }), user.id]);
    }
    void allIds;
  }

  private static async snapshotTasks(
    client: PoolClient,
    sourceProjectId: string,
    targetProjectId: string,
    ids: string[]
  ): Promise<IMoveSnapshot> {
    const tasks = await client.query(
      `SELECT t.id, t.project_id, t.parent_task_id, t.status_id, t.priority_id, t.task_no::TEXT AS task_no, t.sort_order,
              t.status_sort_order, t.priority_sort_order, t.phase_sort_order, t.member_sort_order, t.roadmap_sort_order,
              t.epic_id, t.release_id, t.done, t.completed_at,
              (SELECT tp.phase_id FROM task_phase tp WHERE tp.task_id = t.id) AS phase_id
       FROM tasks t WHERE t.id = ANY($1::UUID[])`,
      [ids]
    );
    const assignees = await client.query(
      "SELECT task_id, team_member_id, project_member_id, assigned_by FROM tasks_assignees WHERE task_id = ANY($1::UUID[])",
      [ids]
    );
    const values = sourceProjectId === targetProjectId
      ? { rows: [] }
      : await client.query(
        `SELECT task_id, column_id, text_value, number_value::TEXT AS number_value, date_value, boolean_value, json_value
         FROM cc_column_values WHERE task_id = ANY($1::UUID[])`,
        [ids]
      );
    return {
      source_project_id: sourceProjectId,
      target_project_id: targetProjectId,
      tasks: tasks.rows as ITaskSnapshot[],
      assignees: assignees.rows as IAssigneeSnapshot[],
      custom_values: values.rows as ICustomValueSnapshot[],
      dependencies: [],
      task_grants: [],
    };
  }

  /** Stored files are keyed by project: copy them first so nothing is lost if the transaction rolls back. */
  private static async copyFilesForMove(client: PoolClient, ids: string[], targetProjectId: string): Promise<void> {
    const attachments = await client.query(
      "SELECT id, team_id, project_id, type FROM task_attachments WHERE task_id = ANY($1::UUID[]) FOR UPDATE",
      [ids]
    );
    for (const row of attachments.rows as Array<{ id: string; team_id: string; project_id: string; type: string }>) {
      const sourceKey = getKey(row.team_id, row.project_id, row.id, row.type);
      const destinationKey = getKey(row.team_id, targetProjectId, row.id, row.type);
      if (sourceKey !== destinationKey && !(await copyObject(sourceKey, destinationKey))) {
        throw new Error(`Failed to copy task attachment ${row.id}`);
      }
    }
    const commentFiles = await client.query(
      "SELECT id, team_id, project_id, task_id, comment_id, type FROM task_comment_attachments WHERE task_id = ANY($1::UUID[]) FOR UPDATE",
      [ids]
    );
    for (const row of commentFiles.rows as Array<{ id: string; team_id: string; project_id: string; task_id: string; comment_id: string; type: string }>) {
      const sourceKey = getTaskAttachmentKey(row.team_id, row.project_id, row.task_id, row.comment_id, row.id, row.type);
      const destinationKey = getTaskAttachmentKey(row.team_id, targetProjectId, row.task_id, row.comment_id, row.id, row.type);
      if (sourceKey !== destinationKey && !(await copyObject(sourceKey, destinationKey))) {
        throw new Error(`Failed to copy comment attachment ${row.id}`);
      }
    }
  }

  /** Every table that stores the project next to the task follows the task. */
  private static async setProjectOnTaskTables(client: PoolClient, ids: string[], projectId: string): Promise<void> {
    for (const table of [
      "task_attachments",
      "task_comment_attachments",
      "task_activity_logs",
      "task_status_history",
      "task_updates",
      "user_notifications",
      "task_recurring_templates",
      "teamlogger_task_links",
    ]) {
      await client.query(`UPDATE ${table} SET project_id = $2 WHERE task_id = ANY($1::UUID[])`, [ids, projectId]);
    }
  }

  private static async logMove(ctx: IPasteContext, ids: string[], from: string, to: string): Promise<void> {
    await ctx.client.query(
      `INSERT INTO task_activity_logs (task_id, team_id, project_id, user_id, log_type, attribute_type, old_value, new_value, next_string)
       SELECT UNNEST($1::UUID[]), $2, $3, $4, $5, $6, $7, $8, 'task moved between projects'`,
      [ids, ctx.target.team_id, ctx.target.id, ctx.user.id, IActivityLogChangeType.UPDATE, IActivityLogAttributeTypes.PROJECT, from, to]
    );
  }

  /* ------------------------------------------------------------------ */
  /* Shared pieces                                                      */
  /* ------------------------------------------------------------------ */

  /**
   * Status of every pasted task in the target project: the status group pasted into (top-level tasks),
   * else get_mapped_status_id (same name, then same category, then the first status). For a copy into a
   * phase guarded by the phase completion guard, "done" becomes the first To Do status.
   */
  private static async buildStatusMap(
    ctx: IPasteContext,
    ids: string[],
    isCopy: boolean
  ): Promise<{ taskIds: string[]; statusIds: string[]; isDone: boolean[] }> {
    const { client, source, target } = ctx;
    const current = await client.query(
      "SELECT id, status_id, parent_task_id FROM tasks WHERE id = ANY($1::UUID[])",
      [ids]
    );
    const rows = current.rows as Array<{ id: string; status_id: string; parent_task_id: string | null }>;
    const distinct = [...new Set(rows.map((row) => row.status_id))];

    const mapped = await client.query(
      `SELECT s.id AS old_id, get_mapped_status_id(s.id, $2, $3) AS new_id
       FROM UNNEST($1::UUID[]) AS s(id)`,
      [distinct, source.id, target.id]
    );
    const targetStatuses = await client.query(
      `SELECT ts.id, COALESCE(c.is_done, FALSE) AS is_done, COALESCE(c.is_todo, FALSE) AS is_todo
       FROM task_statuses ts LEFT JOIN sys_task_status_categories c ON c.id = ts.category_id
       WHERE ts.project_id = $1 ORDER BY ts.sort_order`,
      [target.id]
    );
    const statusRows = targetStatuses.rows as Array<{ id: string; is_done: boolean; is_todo: boolean }>;
    if (!statusRows.length) fail(422, "The destination project has no task status available");
    const doneById = new Map(statusRows.map((row) => [row.id, row.is_done]));
    const todo = statusRows.find((row) => row.is_todo) || statusRows[0];
    const newByOld = new Map((mapped.rows as Array<{ old_id: string; new_id: string | null }>).map((row) => [row.old_id, row.new_id || todo.id]));
    const rootSet = new Set(ctx.rootIds);

    const statusIds: string[] = [];
    const isDone: boolean[] = [];
    for (const row of rows) {
      let statusId = rootSet.has(row.id) && ctx.targetStatusId ? ctx.targetStatusId : (newByOld.get(row.status_id) as string);
      if (isCopy && ctx.completionGuarded && doneById.get(statusId)) {
        statusId = todo.id;
        ctx.skipped.statuses_reset += 1;
      }
      statusIds.push(statusId);
      isDone.push(doneById.get(statusId) === true);
    }
    return { taskIds: rows.map((row) => row.id), statusIds, isDone };
  }

  private static async nextSortOrder(client: PoolClient, projectId: string): Promise<number> {
    const result = await client.query("SELECT COALESCE(MAX(sort_order), 0) AS max FROM tasks WHERE project_id = $1", [projectId]);
    return Number(result.rows[0].max || 0);
  }

  private static async countMissingAssignees(client: PoolClient, ids: string[], targetProjectId: string): Promise<number> {
    const result = await client.query(
      `SELECT COUNT(DISTINCT ta.team_member_id)::INT AS count
       FROM tasks_assignees ta
       WHERE ta.task_id = ANY($1::UUID[])
         AND NOT EXISTS (SELECT 1 FROM project_members pm WHERE pm.project_id = $2 AND pm.team_member_id = ta.team_member_id)`,
      [ids, targetProjectId]
    );
    return Number(result.rows[0].count || 0);
  }

  private static async countMissingCustomColumns(client: PoolClient, ids: string[], targetProjectId: string): Promise<number> {
    const result = await client.query(
      `SELECT COUNT(DISTINCT src.key)::INT AS count
       FROM cc_column_values v
       INNER JOIN cc_custom_columns src ON src.id = v.column_id
       WHERE v.task_id = ANY($1::UUID[])
         AND NOT EXISTS (SELECT 1 FROM cc_custom_columns dest WHERE dest.project_id = $2 AND dest.key = src.key)`,
      [ids, targetProjectId]
    );
    return Number(result.rows[0].count || 0);
  }

  /**
   * Phase assignee auto-assign, as when a task is moved to a phase by hand: in a project with phase
   * assignees, the assignees of the new phase (project members) are assigned, and those of the phase
   * the task came from are removed.
   */
  private static async autoAssignPhaseAssignees(
    ctx: IPasteContext,
    taskIds: string[],
    previousPhaseByTask: Map<string, string | null> | null
  ): Promise<void> {
    if (!ctx.targetPhaseId || !ctx.target.phase_assignees_enabled || !taskIds.length) return;
    const { client, target, user } = ctx;

    if (previousPhaseByTask) {
      const pairs = taskIds
        .map((id) => ({ id, phase: previousPhaseByTask.get(id) || null }))
        .filter((pair) => pair.phase && pair.phase !== ctx.targetPhaseId);
      if (pairs.length) {
        await client.query(
          `DELETE FROM tasks_assignees ta
           USING UNNEST($1::UUID[], $2::UUID[]) AS prev(task_id, phase_id)
           WHERE ta.task_id = prev.task_id
             AND EXISTS (SELECT 1 FROM project_phase_assignees old WHERE old.phase_id = prev.phase_id AND old.team_member_id = ta.team_member_id)
             AND NOT EXISTS (SELECT 1 FROM project_phase_assignees cur WHERE cur.phase_id = $3 AND cur.team_member_id = ta.team_member_id)`,
          [pairs.map((pair) => pair.id), pairs.map((pair) => pair.phase), ctx.targetPhaseId]
        );
      }
    }

    await client.query(
      `INSERT INTO tasks_assignees (task_id, team_member_id, project_member_id, assigned_by)
       SELECT task.id, pm.team_member_id, pm.id, $4
       FROM UNNEST($1::UUID[]) AS task(id)
       CROSS JOIN project_phase_assignees ppa
       INNER JOIN project_members pm ON pm.project_id = $3 AND pm.team_member_id = ppa.team_member_id
       WHERE ppa.phase_id = $2
       ON CONFLICT DO NOTHING`,
      [taskIds, ctx.targetPhaseId, target.id, user.id]
    );
  }

  /* ------------------------------------------------------------------ */
  /* Paste phase                                                        */
  /* ------------------------------------------------------------------ */

  public static async pastePhase(payload: IPastePhasePayload, user: IPassportSession | undefined): Promise<IClipboardServiceResponse> {
    if (!user?.id || !user.team_id) return this.error(401, "Authentication required");
    try {
      const phaseResult = await db.query(
        `SELECT pp.id, pp.name, pp.color_code, pp.project_id, pp.start_date, pp.end_date, pp.sort_index, pp.sprint_status
         FROM project_phases pp WHERE pp.id = $1`,
        [payload.phase_id]
      );
      const phase = phaseResult.rows[0] as { id: string; name: string; color_code: string; project_id: string; start_date: string | null; end_date: string | null; sort_index: number | null; sprint_status: string } | undefined;
      if (!phase) fail(404, "The phase no longer exists", "PHASE_GONE");
      const sourcePhase = phase as NonNullable<typeof phase>;

      const source = await this.loadProject(sourcePhase.project_id, user.team_id);
      const target = await this.loadProject(payload.target_project_id, user.team_id);
      if (!source) fail(403, "The phase must belong to the current team");
      if (!target) fail(404, "Destination project not found");
      const sourceProject = source as IProjectRow;
      const targetProject = target as IProjectRow;
      const sameProject = sourceProject.id === targetProject.id;

      if (user.is_guest) fail(403, "Guests cannot paste phases");
      const sourceAccess = await getProjectAccess(user, sourceProject.id);
      const targetAccess = await getProjectAccess(user, targetProject.id);
      if (!sourceAccess.permissions.tasks) fail(403, "You do not have access to the source project");
      if (!targetAccess.permissions.phases) fail(403, "You do not have permission to manage phases in the destination project");

      if (payload.mode === "cut" && sameProject) {
        const body: IPastePhaseResult = {
          mode: "cut", noop: true, phase_id: sourcePhase.id, phase_name: sourcePhase.name, renamed: false,
          phase_assignees_removed: 0, tasks: null, source_project_id: sourceProject.id,
          target_project_id: targetProject.id, undo_token: null,
        };
        return { status: 200, response: new ServerResponse(true, body) };
      }
      if (payload.mode === "cut" && !sourceAccess.permissions.phases) {
        fail(403, "You do not have permission to manage phases in the source project");
      }

      // Tasks of the phase: top-level ones, plus subtasks whose parent is in another phase.
      const phaseTasks = await db.query(
        `SELECT t.id, t.parent_task_id FROM tasks t
         INNER JOIN task_phase tp ON tp.task_id = t.id AND tp.phase_id = $1
         WHERE t.project_id = $2 AND t.deleted_at IS NULL ${payload.mode === "copy" ? "AND t.archived IS FALSE" : ""}
         ORDER BY t.sort_order`,
        [sourcePhase.id, sourceProject.id]
      );
      const phaseTaskRows = phaseTasks.rows as Array<{ id: string; parent_task_id: string | null }>;
      let rootIds = pickRootTaskIds(phaseTaskRows.map((row) => row.id), phaseTaskRows);

      if (payload.mode === "copy") {
        // Copy only what the user can see in the source phase.
        const visible = new Set(await this.filterVisibleTaskIds(user, sourceProject.id, rootIds));
        rootIds = rootIds.filter((id) => visible.has(id));
        if (rootIds.length) await this.assertCanCreateTasksIn(user, targetProject, null);
      } else if (rootIds.length) {
        await this.assertCanSeeTasks(user, sourceProject, rootIds);
        await this.assertCanTakeTasks(user, sourceProject, rootIds);
        await this.assertCanCreateTasksIn(user, targetProject, null);
      }

      const fileJobs: IFileCopyJob[] = [];
      const result = await this.inTransaction(async (client) => {
        const existing = await client.query("SELECT name FROM project_phases WHERE project_id = $1", [targetProject.id]);
        const names = (existing.rows as Array<{ name: string }>).map((row) => row.name);
        const name = allocateCopiedName(sourcePhase.name, names);
        const sortResult = await client.query("SELECT COALESCE(MAX(sort_index), -1) + 1 AS next FROM project_phases WHERE project_id = $1", [targetProject.id]);
        const nextSort = Number(sortResult.rows[0].next);

        const skipped = emptySkipped();
        let phaseId = sourcePhase.id;
        let assigneesRemoved = 0;
        let phaseSnapshot: IPhaseSnapshot | null = null;

        if (payload.mode === "copy") {
          const created = await client.query(
            `INSERT INTO project_phases (name, color_code, project_id, start_date, end_date, sort_index)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
            [name, sourcePhase.color_code, targetProject.id, sourcePhase.start_date, sourcePhase.end_date, nextSort]
          );
          phaseId = created.rows[0].id as string;
          // Phase assignees only mean something where the project uses them.
          if (targetProject.phase_assignees_enabled) {
            await client.query(
              `INSERT INTO project_phase_assignees (phase_id, team_member_id)
               SELECT $1, ppa.team_member_id FROM project_phase_assignees ppa
               INNER JOIN team_members tm ON tm.id = ppa.team_member_id AND tm.team_id = $3 AND tm.active IS TRUE
               WHERE ppa.phase_id = $2 ON CONFLICT DO NOTHING`,
              [phaseId, sourcePhase.id, targetProject.team_id]
            );
          } else {
            const count = await client.query("SELECT COUNT(*)::INT AS count FROM project_phase_assignees WHERE phase_id = $1", [sourcePhase.id]);
            assigneesRemoved = Number(count.rows[0].count);
          }
        } else {
          let removed: string[] = [];
          if (!targetProject.phase_assignees_enabled) {
            const deleted = await client.query("DELETE FROM project_phase_assignees WHERE phase_id = $1 RETURNING team_member_id", [sourcePhase.id]);
            removed = (deleted.rows as Array<{ team_member_id: string }>).map((row) => row.team_member_id);
            assigneesRemoved = removed.length;
          }
          const grants = await client.query(
            "DELETE FROM project_access_phase_grants WHERE phase_id = $1 RETURNING project_id, team_member_id",
            [sourcePhase.id]
          );
          const activeSprint = await client.query(
            "SELECT 1 FROM project_phases WHERE project_id = $1 AND sprint_status = 'active'",
            [targetProject.id]
          );
          await client.query(
            `UPDATE project_phases SET project_id = $2, name = $3, sort_index = $4,
                    sprint_status = CASE WHEN sprint_status = 'active' AND $5::BOOLEAN THEN 'planned' ELSE sprint_status END
             WHERE id = $1`,
            [sourcePhase.id, targetProject.id, name, nextSort, !!activeSprint.rowCount]
          );
          phaseSnapshot = {
            id: sourcePhase.id, project_id: sourceProject.id, name: sourcePhase.name, sort_index: sourcePhase.sort_index,
            sprint_status: sourcePhase.sprint_status, assignees_removed: removed,
            grants_removed: grants.rows as Array<{ project_id: string; team_member_id: string }>,
            orphan_task_ids: [],
          };
        }

        let tasks: IPasteTasksResult | null = null;
        const copies: ICopyUndo[] = [];
        const moves: IMoveSnapshot[] = [];
        if (rootIds.length) {
          const ctx: IPasteContext = {
            client, user, mode: payload.mode, source: sourceProject, target: targetProject, rootIds,
            targetPhaseId: phaseId, targetStatusId: null, targetPriorityId: null, copyLabels: true,
            completionGuarded: false, skipped, fileJobs,
          };
          let total = 0;
          let pasted = rootIds;
          if (payload.mode === "copy") {
            const copy = await this.copyTaskTrees(ctx);
            copies.push(copy);
            total = copy.created_task_ids.length;
            pasted = copy.created_root_ids;
          } else {
            const move = await this.moveTaskTrees(ctx);
            if (move) {
              moves.push(move);
              total = move.tasks.length;
            }
          }
          tasks = {
            mode: payload.mode, noop: false, task_ids: pasted, count: pasted.length, total_count: total,
            attachments_copied: payload.mode === "copy" ? fileJobs.length : 0,
            source_project_ids: [sourceProject.id], target_project_id: targetProject.id,
            target_phase_id: phaseId, skipped, undo_token: null,
          };
        }

        if (phaseSnapshot) {
          // Tasks that stay behind (in the trash) cannot keep a phase of another project.
          const orphans = await client.query(
            `DELETE FROM task_phase tp USING tasks t
             WHERE tp.phase_id = $1 AND t.id = tp.task_id AND t.project_id <> $2 RETURNING tp.task_id`,
            [sourcePhase.id, targetProject.id]
          );
          phaseSnapshot.orphan_task_ids = (orphans.rows as Array<{ task_id: string }>).map((row) => row.task_id);
        }

        const undoToken = await this.saveUndo(client, user, targetProject.id,
          payload.mode === "copy"
            ? { kind: "phase_copy", phase_id: phaseId, target_project_id: targetProject.id, copies }
            : { kind: "phase_cut", phase: phaseSnapshot as IPhaseSnapshot, target_project_id: targetProject.id, moves });

        const body: IPastePhaseResult = {
          mode: payload.mode, noop: false, phase_id: phaseId, phase_name: name,
          renamed: name !== sourcePhase.name, phase_assignees_removed: assigneesRemoved, tasks,
          source_project_id: sourceProject.id, target_project_id: targetProject.id, undo_token: undoToken,
        };
        return body;
      });

      await this.runFileJobs(fileJobs);
      return {
        status: 200,
        response: new ServerResponse(true, result),
        refreshProjectIds: [...new Set([targetProject.id, sourceProject.id])],
      };
    } catch (error) {
      return this.toResponse(error);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Undo                                                               */
  /* ------------------------------------------------------------------ */

  private static async saveUndo(client: PoolClient, user: IPassportSession, projectId: string, payload: UndoPayload): Promise<string> {
    await client.query("DELETE FROM task_undo_entries WHERE expires_at < NOW()");
    const result = await client.query(
      `INSERT INTO task_undo_entries (user_id, team_id, project_id, kind, payload, expires_at)
       VALUES ($1, $2, $3, $4, $5::JSONB, NOW() + ($6 || ' minutes')::INTERVAL) RETURNING id`,
      [user.id, user.team_id, projectId, payload.kind, JSON.stringify(payload), String(UNDO_TTL_MINUTES)]
    );
    return result.rows[0].id as string;
  }

  /**
   * Reverses a paste. The entry belongs to the user who pasted, is used once, and permissions are
   * checked again. All or nothing: if the pasted items changed in a way that prevents a clean
   * reversal, nothing is touched and the entry is dropped (409, code UNDO_STALE).
   */
  public static async undoPaste(token: string, user: IPassportSession | undefined): Promise<IClipboardServiceResponse> {
    if (!user?.id || !user.team_id) return this.error(401, "Authentication required");
    let entryFound = false;
    try {
      const fileKeysToDelete: string[] = [];
      const result = await this.inTransaction(async (client) => {
        const entry = await client.query(
          `SELECT id, payload FROM task_undo_entries
           WHERE id = $1 AND user_id = $2 AND team_id = $3 AND expires_at > NOW() FOR UPDATE`,
          [token, user.id, user.team_id]
        );
        if (!entry.rowCount) fail(404, "This action can no longer be undone", "UNDO_EXPIRED");
        entryFound = true;
        const payload = entry.rows[0].payload as UndoPayload;
        const refresh = new Set<string>();
        let count = 0;

        if (payload.kind === "tasks_copy" || payload.kind === "phase_copy") {
          for (const copy of payload.copies) {
            count += await this.undoCopy(client, user, copy, payload.kind === "phase_copy" ? payload.phase_id : null);
            fileKeysToDelete.push(...copy.attachment_keys);
            refresh.add(copy.target_project_id);
          }
          if (payload.kind === "phase_copy") {
            refresh.add(payload.target_project_id);
            await this.assertCanManagePhases(user, payload.target_project_id);
            const left = await client.query("SELECT 1 FROM task_phase WHERE phase_id = $1 LIMIT 1", [payload.phase_id]);
            if (left.rowCount) fail(409, "Tasks were added to the pasted phase, so it cannot be removed automatically", "UNDO_STALE");
            const deleted = await client.query("DELETE FROM project_phases WHERE id = $1 AND project_id = $2", [payload.phase_id, payload.target_project_id]);
            if (!deleted.rowCount) fail(409, "The pasted phase no longer exists", "UNDO_STALE");
          }
        } else {
          if (payload.kind === "phase_cut") {
            await this.undoPhaseMove(client, user, payload.phase, payload.target_project_id);
            refresh.add(payload.target_project_id);
            refresh.add(payload.phase.project_id);
          }
          for (const move of payload.moves) {
            count += await this.undoMove(client, user, move);
            refresh.add(move.source_project_id);
            refresh.add(move.target_project_id);
          }
        }

        await client.query("DELETE FROM task_undo_entries WHERE id = $1", [token]);
        return { kind: payload.kind, count, refresh: [...refresh] };
      });

      for (const key of fileKeysToDelete) void Promise.resolve(deleteObject(key)).catch(() => undefined);
      return {
        status: 200,
        response: new ServerResponse(true, { kind: result.kind, count: result.count }),
        refreshProjectIds: result.refresh,
      };
    } catch (error) {
      // A stale entry is dropped: retrying would fail the same way.
      if (entryFound && error instanceof ClipboardError && error.code === "UNDO_STALE") {
        await db.query("DELETE FROM task_undo_entries WHERE id = $1 AND user_id = $2", [token, user.id]).catch(() => undefined);
      }
      return this.toResponse(error);
    }
  }

  private static async assertCanManagePhases(user: IPassportSession, projectId: string): Promise<void> {
    const access = await getProjectAccess(user, projectId);
    if (!access.permissions.phases) fail(403, "You no longer have permission to manage phases in this project");
  }

  /** Undo of a copy: the created tasks are removed, provided they are all still there. */
  private static async undoCopy(client: PoolClient, user: IPassportSession, copy: ICopyUndo, phaseId: string | null): Promise<number> {
    if (!copy.created_task_ids.length) return 0;
    const access = await getProjectAccess(user, copy.target_project_id);
    if (!access.permissions.tasks) fail(403, "You no longer have access to this project");

    const found = await client.query(
      `SELECT id FROM tasks WHERE id = ANY($1::UUID[]) AND project_id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [copy.created_task_ids, copy.target_project_id]
    );
    if (found.rowCount !== copy.created_task_ids.length) {
      fail(409, "Some of the pasted tasks were moved or deleted, so the paste cannot be undone", "UNDO_STALE");
    }
    // Subtasks someone added under a pasted task would be deleted with it: refuse instead.
    const extra = await client.query(
      "SELECT 1 FROM tasks WHERE parent_task_id = ANY($1::UUID[]) AND NOT (id = ANY($1::UUID[])) LIMIT 1",
      [copy.created_task_ids]
    );
    if (extra.rowCount) fail(409, "Subtasks were added to the pasted tasks, so the paste cannot be undone", "UNDO_STALE");
    if (!(await canUserEditTasks(user.id, copy.created_root_ids, user, client))) {
      fail(403, "You can no longer change these tasks");
    }
    void phaseId;
    await client.query("DELETE FROM task_attachments WHERE task_id = ANY($1::UUID[])", [copy.created_task_ids]);
    await client.query("DELETE FROM tasks WHERE id = ANY($1::UUID[])", [copy.created_task_ids]);
    return copy.created_root_ids.length;
  }

  /** Undo of a cut: the same rows go back to their project, phase, status, order, assignees and custom values. */
  private static async undoMove(client: PoolClient, user: IPassportSession, move: IMoveSnapshot): Promise<number> {
    const ids = move.tasks.map((task) => task.id);
    if (!ids.length) return 0;
    const crossProject = move.source_project_id !== move.target_project_id;

    const source = await this.loadProject(move.source_project_id, user.team_id);
    const target = await this.loadProject(move.target_project_id, user.team_id);
    if (!source || !target) fail(409, "The project no longer exists", "UNDO_STALE");
    const sourceProject = source as IProjectRow;

    const found = await client.query(
      "SELECT id FROM tasks WHERE id = ANY($1::UUID[]) AND project_id = $2 ORDER BY id FOR UPDATE",
      [ids, move.target_project_id]
    );
    if (found.rowCount !== ids.length) {
      fail(409, "Some of the moved tasks were moved again or deleted, so the move cannot be undone", "UNDO_STALE");
    }
    const refs = await client.query(
      `SELECT
         (SELECT COUNT(*) FROM task_statuses WHERE id = ANY($1::UUID[]))::INT AS statuses,
         (SELECT COUNT(*) FROM project_phases WHERE id = ANY($2::UUID[]))::INT AS phases,
         (SELECT COUNT(*) FROM tasks WHERE id = ANY($3::UUID[]))::INT AS parents`,
      [
        [...new Set(move.tasks.map((task) => task.status_id))],
        [...new Set(move.tasks.map((task) => task.phase_id).filter(Boolean))],
        [...new Set(move.tasks.map((task) => task.parent_task_id).filter(Boolean))],
      ]
    );
    const expected = {
      statuses: new Set(move.tasks.map((task) => task.status_id)).size,
      phases: new Set(move.tasks.map((task) => task.phase_id).filter(Boolean)).size,
      parents: new Set(move.tasks.map((task) => task.parent_task_id).filter(Boolean)).size,
    };
    const row = refs.rows[0] as typeof expected;
    if (row.statuses !== expected.statuses || row.phases !== expected.phases || row.parents !== expected.parents) {
      fail(409, "The original status, phase or parent task no longer exists, so the move cannot be undone", "UNDO_STALE");
    }

    if (!(await canUserEditTasks(user.id, ids, user, client))) fail(403, "You can no longer change these tasks");
    if (crossProject) {
      const flags = await getProjectRolePermissionFlags(user.id, sourceProject.id);
      if (!flags.create_tasks || (await isTaskCreationRestricted(user.id, sourceProject.id))) {
        fail(403, "You can no longer create tasks in the original project");
      }
      await this.copyFilesForMove(client, ids, sourceProject.id);
      await this.setProjectOnTaskTables(client, ids, sourceProject.id);
    }

    // The original positions are reused unless another task took one of them meanwhile.
    const collision = await client.query(
      `SELECT 1 FROM tasks WHERE project_id = $1 AND NOT (id = ANY($2::UUID[])) AND sort_order = ANY($3::INT[]) LIMIT 1`,
      [sourceProject.id, ids, move.tasks.map((task) => task.sort_order)]
    );
    const base = collision.rowCount ? await this.nextSortOrder(client, sourceProject.id) : null;
    const ordered = [...move.tasks].sort((a, b) => a.sort_order - b.sort_order);
    const rows = ordered.map((task, index) => ({ ...task, sort_order: base === null ? task.sort_order : base + index + 1 }));

    await client.query(
      `UPDATE tasks t
       SET project_id = s.project_id, parent_task_id = s.parent_task_id, status_id = s.status_id,
           priority_id = s.priority_id, task_no = s.task_no::BIGINT, sort_order = s.sort_order,
           status_sort_order = s.status_sort_order, priority_sort_order = s.priority_sort_order,
           phase_sort_order = s.phase_sort_order, member_sort_order = s.member_sort_order,
           roadmap_sort_order = s.roadmap_sort_order, epic_id = s.epic_id, release_id = s.release_id, done = s.done
       FROM JSONB_TO_RECORDSET($1::JSONB) AS s(
         id UUID, project_id UUID, parent_task_id UUID, status_id UUID, priority_id UUID, task_no TEXT,
         sort_order INT, status_sort_order INT, priority_sort_order INT, phase_sort_order INT,
         member_sort_order INT, roadmap_sort_order INT, epic_id UUID, release_id UUID, done BOOLEAN)
       WHERE t.id = s.id`,
      [JSON.stringify(rows)]
    );
    await client.query(
      `UPDATE tasks t SET completed_at = s.completed_at
       FROM JSONB_TO_RECORDSET($1::JSONB) AS s(id UUID, completed_at TIMESTAMPTZ)
       WHERE t.id = s.id AND t.completed_at IS DISTINCT FROM s.completed_at`,
      [JSON.stringify(move.tasks.map((task) => ({ id: task.id, completed_at: task.completed_at })))]
    );

    await client.query("DELETE FROM task_phase WHERE task_id = ANY($1::UUID[])", [ids]);
    await client.query(
      `INSERT INTO task_phase (task_id, phase_id)
       SELECT s.id, s.phase_id FROM JSONB_TO_RECORDSET($1::JSONB) AS s(id UUID, phase_id UUID)
       WHERE s.phase_id IS NOT NULL ON CONFLICT DO NOTHING`,
      [JSON.stringify(move.tasks)]
    );

    await client.query("DELETE FROM tasks_assignees WHERE task_id = ANY($1::UUID[])", [ids]);
    await client.query(
      `INSERT INTO tasks_assignees (task_id, team_member_id, project_member_id, assigned_by)
       SELECT s.task_id, s.team_member_id, s.project_member_id, s.assigned_by
       FROM JSONB_TO_RECORDSET($1::JSONB) AS s(task_id UUID, team_member_id UUID, project_member_id UUID, assigned_by UUID)
       INNER JOIN project_members pm ON pm.id = s.project_member_id
       ON CONFLICT DO NOTHING`,
      [JSON.stringify(move.assignees)]
    );

    if (crossProject) {
      await client.query("DELETE FROM cc_column_values WHERE task_id = ANY($1::UUID[])", [ids]);
      await client.query(
        `INSERT INTO cc_column_values (task_id, column_id, text_value, number_value, date_value, boolean_value, json_value)
         SELECT s.task_id, s.column_id, s.text_value, s.number_value::NUMERIC, s.date_value, s.boolean_value, s.json_value
         FROM JSONB_TO_RECORDSET($1::JSONB) AS s(task_id UUID, column_id UUID, text_value TEXT, number_value TEXT,
                                                 date_value TIMESTAMPTZ, boolean_value BOOLEAN, json_value JSONB)
         INNER JOIN cc_custom_columns c ON c.id = s.column_id
         ON CONFLICT (task_id, column_id) DO NOTHING`,
        [JSON.stringify(move.custom_values)]
      );
      await client.query(
        `INSERT INTO task_dependencies (task_id, related_task_id, dependency_type)
         SELECT s.task_id, s.related_task_id, s.dependency_type::dependency_type
         FROM JSONB_TO_RECORDSET($1::JSONB) AS s(task_id UUID, related_task_id UUID, dependency_type TEXT)
         INNER JOIN tasks a ON a.id = s.task_id
         INNER JOIN tasks b ON b.id = s.related_task_id
         ON CONFLICT DO NOTHING`,
        [JSON.stringify(move.dependencies)]
      );
      await client.query(
        `INSERT INTO project_access_task_grants (project_id, team_member_id, task_id)
         SELECT s.project_id, s.team_member_id, s.task_id
         FROM JSONB_TO_RECORDSET($1::JSONB) AS s(project_id UUID, team_member_id UUID, task_id UUID)
         INNER JOIN project_access_overrides o ON o.project_id = s.project_id AND o.team_member_id = s.team_member_id
         ON CONFLICT DO NOTHING`,
        [JSON.stringify(move.task_grants)]
      );
      await client.query(
        `INSERT INTO task_activity_logs (task_id, team_id, project_id, user_id, log_type, attribute_type, old_value, new_value, next_string)
         SELECT UNNEST($1::UUID[]), $2, $3, $4, $5, $6, $7, $8, 'task moved between projects'`,
        [ids, sourceProject.team_id, sourceProject.id, user.id, IActivityLogChangeType.UPDATE,
          IActivityLogAttributeTypes.PROJECT, (target as IProjectRow).name, sourceProject.name]
      );
    }
    return ids.length;
  }

  private static async undoPhaseMove(client: PoolClient, user: IPassportSession, phase: IPhaseSnapshot, targetProjectId: string): Promise<void> {
    await this.assertCanManagePhases(user, targetProjectId);
    await this.assertCanManagePhases(user, phase.project_id);
    const found = await client.query("SELECT 1 FROM project_phases WHERE id = $1 AND project_id = $2 FOR UPDATE", [phase.id, targetProjectId]);
    if (!found.rowCount) fail(409, "The phase was moved again or deleted, so the move cannot be undone", "UNDO_STALE");
    const taken = await client.query("SELECT 1 FROM project_phases WHERE project_id = $1 AND name = $2 AND id <> $3", [phase.project_id, phase.name, phase.id]);
    if (taken.rowCount) fail(409, "A phase with the same name now exists in the original project, so the move cannot be undone", "UNDO_STALE");
    const active = await client.query("SELECT 1 FROM project_phases WHERE project_id = $1 AND sprint_status = 'active' AND id <> $2", [phase.project_id, phase.id]);

    await client.query(
      "UPDATE project_phases SET project_id = $2, name = $3, sort_index = $4, sprint_status = $5 WHERE id = $1",
      [phase.id, phase.project_id, phase.name, phase.sort_index,
        phase.sprint_status === "active" && active.rowCount ? "planned" : phase.sprint_status]
    );
    await client.query(
      `INSERT INTO project_phase_assignees (phase_id, team_member_id)
       SELECT $1, tm.id FROM team_members tm WHERE tm.id = ANY($2::UUID[]) ON CONFLICT DO NOTHING`,
      [phase.id, phase.assignees_removed]
    );
    await client.query(
      `INSERT INTO task_phase (task_id, phase_id)
       SELECT t.id, $1 FROM tasks t WHERE t.id = ANY($2::UUID[]) AND t.project_id = $3 ON CONFLICT DO NOTHING`,
      [phase.id, phase.orphan_task_ids || [], phase.project_id]
    );
    await client.query(
      `INSERT INTO project_access_phase_grants (project_id, team_member_id, phase_id)
       SELECT s.project_id, s.team_member_id, $2
       FROM JSONB_TO_RECORDSET($1::JSONB) AS s(project_id UUID, team_member_id UUID)
       INNER JOIN project_access_overrides o ON o.project_id = s.project_id AND o.team_member_id = s.team_member_id
       ON CONFLICT DO NOTHING`,
      [JSON.stringify(phase.grants_removed), phase.id]
    );
  }

  /* ------------------------------------------------------------------ */
  /* Plumbing                                                           */
  /* ------------------------------------------------------------------ */

  public static async inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await db.connect();
    let broken = false;
    try {
      await client.query("BEGIN");
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {
        broken = true;
      });
      throw error;
    } finally {
      client.release(broken);
    }
  }

  /** File copies of a Copy run after the commit, a few at a time; a failed copy only loses that file. */
  public static async runFileJobs(jobs: IFileCopyJob[]): Promise<void> {
    for (let index = 0; index < jobs.length; index += 5) {
      await Promise.allSettled(
        jobs.slice(index, index + 5).map(async (job) => {
          if (!(await copyObject(job.sourceKey, job.destinationKey))) {
            log_error(`Clipboard: failed to copy file ${job.sourceKey}`);
          }
        })
      );
    }
  }

  private static error(status: number, message: string, code?: string): IClipboardServiceResponse {
    return { status, response: new ServerResponse(false, code ? { code } : null, message) };
  }

  public static toResponse(error: unknown): IClipboardServiceResponse {
    if (error instanceof ClipboardError) return this.error(error.status, error.message, error.code);
    throw error;
  }
}

export type { IPasteContext, IProjectRow, IFileCopyJob };
