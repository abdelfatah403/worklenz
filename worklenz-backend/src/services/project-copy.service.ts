import { randomUUID } from "crypto";
import { PoolClient } from "pg";

import db from "../config/db";
import { IPassportSession } from "../interfaces/passport-session";
import { ServerResponse } from "../models/server-response";
import { ICopyProjectPayload } from "../shared/clipboard-utils";
import { LOG_DESCRIPTIONS } from "../shared/constants";
import { getCurrentProjectsCount, getFreePlanSettings } from "../shared/paddle-utils";
import { getProjectAccess } from "../shared/project-access";
import { getEffectiveTeamRole, TEAM_ROLE_NAMES } from "../shared/team-permissions";
import { log_error } from "../shared/utils";
import { generateProjectKey } from "../utils/generate-project-key";
import { ActivityLoggingService } from "./activity-logging.service";
import { copyWaymarkBoards } from "./waymark-copy.service";
import TaskClipboardService, {
  ClipboardError,
  IClipboardServiceResponse,
  IFileCopyJob,
  IPasteContext,
  IPasteSkipped,
  IProjectRow,
} from "./task-clipboard.service";

/**
 * "Copy project": a new project made from an existing one, in the same team.
 *
 * The project row comes from create_project (the function every new project goes through), then the
 * chosen parts are copied: statuses, phases, custom columns, members, phase assignees, the reference
 * board, the Waymark boards, and the tasks (with the same engine as pasting copied tasks). Never copied: comments, time
 * logs, activity, files of the Files tab, finance / rate cards, client portal settings.
 */

export interface ICopyProjectResult {
  id: string;
  name: string;
  tasks_copied: number;
  phases_copied: number;
  statuses_copied: number;
  custom_columns_copied: number;
  members_copied: number;
  reference_items_copied: number;
  waymark_boards_copied: number;
  skipped: IPasteSkipped;
}

interface ISourceProject extends IProjectRow {
  project_type: string;
  status_id: string;
  color_code: string;
}

function fail(status: number, message: string, code?: string): never {
  throw new ClipboardError(status, message, code);
}

const COPIED_PROJECT_COLUMNS = [
  "color_code", "notes", "start_date", "end_date", "category_id", "folder_id", "client_id", "status_id",
  "health_id", "priority_id", "phase_label", "estimated_man_days", "hours_per_day", "estimated_working_days",
  "use_manual_progress", "use_weighted_progress", "use_time_progress", "auto_assign_task_creator",
  "restrict_task_creation", "phase_assignees_enabled", "auto_assign_subtask_phase", "restrict_tasks_to_assignee",
  "use_subtask_rollup", "story_point_scale", "auto_archive_on_sprint_complete", "auto_start_complete_sprints",
  "members_can_view_client_team", "currency",
];

export default class ProjectCopyService {
  /** Owner, Admin, or the Project Manager of the project being copied. */
  public static async canCopyProject(user: IPassportSession, projectId: string): Promise<boolean> {
    if (user.is_guest) return false;
    const role = getEffectiveTeamRole(user);
    if (role === TEAM_ROLE_NAMES.OWNER || role === TEAM_ROLE_NAMES.ADMIN) return true;
    const access = await getProjectAccess(user, projectId);
    return access.isProjectManager === true;
  }

  public static async copyProject(
    sourceProjectId: string,
    payload: ICopyProjectPayload,
    user: IPassportSession | undefined
  ): Promise<IClipboardServiceResponse> {
    if (!user?.id || !user.team_id) return { status: 401, response: new ServerResponse(false, null, "Authentication required") };
    try {
      const sourceResult = await db.query(
        `SELECT id, name, team_id, project_type, status_id, color_code,
                COALESCE(phase_assignees_enabled, FALSE) AS phase_assignees_enabled
         FROM projects WHERE id = $1 AND team_id = $2 AND deleted_at IS NULL`,
        [sourceProjectId, user.team_id]
      );
      const source = sourceResult.rows[0] as ISourceProject | undefined;
      if (!source) fail(404, "Project not found");
      const sourceProject = source as ISourceProject;
      if (!(await this.canCopyProject(user, sourceProject.id))) {
        fail(403, "Only an Owner, Admin or the Project Manager can copy this project");
      }

      if (user.subscription_status === "free" && user.owner_id) {
        const limits = await getFreePlanSettings();
        const count = await getCurrentProjectsCount(user.owner_id);
        if (parseInt(count, 10) >= parseInt(limits.projects_limit, 10)) {
          fail(403, `Sorry, the free plan cannot have more than ${limits.projects_limit} projects.`, "PROJECT_LIMIT");
        }
      }

      const taken = await db.query(
        "SELECT 1 FROM projects WHERE team_id = $1 AND LOWER(name) = LOWER($2) AND deleted_at IS NULL",
        [user.team_id, payload.name]
      );
      if (taken.rowCount) fail(409, "A project with this name already exists", "NAME_TAKEN");
      const keys = await db.query("SELECT key FROM projects WHERE team_id = $1", [user.team_id]);
      const key = generateProjectKey(payload.name, (keys.rows as Array<{ key: string | null }>).map((row) => row.key).filter((k): k is string => !!k));

      const fileJobs: IFileCopyJob[] = [];
      const result = await TaskClipboardService.inTransaction(async (client) => {
        const created = await client.query("SELECT create_project($1) AS project", [JSON.stringify({
          name: payload.name,
          key,
          team_id: user.team_id,
          user_id: user.id,
          project_type: sourceProject.project_type,
          status_id: sourceProject.status_id,
          color_code: sourceProject.color_code,
          project_created_log: LOG_DESCRIPTIONS.PROJECT_CREATED,
          project_member_added_log: LOG_DESCRIPTIONS.PROJECT_MEMBER_ADDED,
        })]);
        const newId = created.rows[0].project.id as string;
        const assignments = COPIED_PROJECT_COLUMNS.map((column) => `${column} = s.${column}`).join(", ");
        await client.query(`UPDATE projects n SET ${assignments} FROM projects s WHERE n.id = $1 AND s.id = $2`, [newId, sourceProject.id]);

        const target: IProjectRow = {
          id: newId, name: payload.name, team_id: sourceProject.team_id,
          phase_assignees_enabled: sourceProject.phase_assignees_enabled,
        };
        const out: ICopyProjectResult = {
          id: newId, name: payload.name, tasks_copied: 0, phases_copied: 0, statuses_copied: 0,
          custom_columns_copied: 0, members_copied: 0, reference_items_copied: 0, waymark_boards_copied: 0,
          skipped: { assignees_removed: 0, custom_columns_skipped: 0, dependencies_removed: 0, statuses_reset: 0 },
        };

        if (payload.options.statuses) out.statuses_copied = await this.copyStatuses(client, sourceProject.id, newId);
        if (payload.options.phases) out.phases_copied = await this.copyPhases(client, sourceProject.id, newId);
        if (payload.options.custom_columns) out.custom_columns_copied = await this.copyCustomColumns(client, sourceProject.id, newId);
        if (payload.options.members) out.members_copied = await this.copyMembers(client, sourceProject.id, newId);
        if (payload.options.phases && payload.options.phase_assignees) {
          await client.query(
            `INSERT INTO project_phase_assignees (phase_id, team_member_id)
             SELECT dest.id, ppa.team_member_id
             FROM project_phase_assignees ppa
             INNER JOIN project_phases src ON src.id = ppa.phase_id AND src.project_id = $1
             INNER JOIN project_phases dest ON dest.project_id = $2 AND dest.name = src.name
             ON CONFLICT DO NOTHING`,
            [sourceProject.id, newId]
          );
        }
        if (payload.options.reference_board) out.reference_items_copied = await this.copyReferenceBoard(client, sourceProject, newId, user.id as string, fileJobs);

        if (payload.options.waymark) {
          out.waymark_boards_copied = await copyWaymarkBoards(client, sourceProject.id, newId, user.id as string, fileJobs);
        }

        if (payload.options.tasks) {
          const roots = await client.query(
            `SELECT id FROM tasks WHERE project_id = $1 AND parent_task_id IS NULL AND archived IS FALSE AND deleted_at IS NULL
             ORDER BY sort_order`,
            [sourceProject.id]
          );
          const rootIds = (roots.rows as Array<{ id: string }>).map((row) => row.id);
          if (rootIds.length) {
            const ctx: IPasteContext = {
              client, user, mode: "copy", source: sourceProject, target, rootIds,
              targetPhaseId: null, targetStatusId: null, targetPriorityId: null,
              phaseByName: payload.options.phases, copyLabels: payload.options.labels,
              completionGuarded: false, skipped: out.skipped, fileJobs,
            };
            const copy = await TaskClipboardService.copyTaskTrees(ctx);
            out.tasks_copied = copy.created_task_ids.length;
          }
        }
        return out;
      });

      await TaskClipboardService.runFileJobs(fileJobs);
      try {
        await ActivityLoggingService.logProjectCreated(user.team_id, result.id, user.id, result.name);
      } catch (error) {
        log_error(error);
      }
      return { status: 200, response: new ServerResponse(true, result), refreshProjectIds: [] };
    } catch (error) {
      return TaskClipboardService.toResponse(error);
    }
  }

  /** The default statuses of the new project are replaced by the source's (no task exists yet). */
  private static async copyStatuses(client: PoolClient, sourceId: string, targetId: string): Promise<number> {
    await client.query("DELETE FROM task_statuses WHERE project_id = $1", [targetId]);
    const result = await client.query(
      `INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code)
       SELECT name, $2, team_id, category_id, sort_order, color_code FROM task_statuses WHERE project_id = $1
       ORDER BY sort_order`,
      [sourceId, targetId]
    );
    await client.query(
      "UPDATE projects n SET status_category_order = s.status_category_order FROM projects s WHERE n.id = $2 AND s.id = $1",
      [sourceId, targetId]
    );
    return result.rowCount || 0;
  }

  /** Name, color, dates and order. Sprint progress is not carried: a copied sprint starts as planned. */
  private static async copyPhases(client: PoolClient, sourceId: string, targetId: string): Promise<number> {
    const result = await client.query(
      `INSERT INTO project_phases (name, color_code, project_id, start_date, end_date, sort_index, sprint_goal)
       SELECT name, color_code, $2, start_date, end_date, sort_index, sprint_goal FROM project_phases WHERE project_id = $1`,
      [sourceId, targetId]
    );
    return result.rowCount || 0;
  }

  private static async copyCustomColumns(client: PoolClient, sourceId: string, targetId: string): Promise<number> {
    const columns = await client.query("SELECT id FROM cc_custom_columns WHERE project_id = $1 ORDER BY created_at, key", [sourceId]);
    const oldIds = (columns.rows as Array<{ id: string }>).map((row) => row.id);
    if (!oldIds.length) return 0;
    const newIds = oldIds.map(() => randomUUID());
    const map = "map AS (SELECT * FROM UNNEST($1::UUID[], $2::UUID[]) AS m(old_id, new_id))";

    await client.query(
      `WITH ${map}
       INSERT INTO cc_custom_columns (id, project_id, name, key, field_type, width, is_visible, is_custom_column, type_locked)
       SELECT m.new_id, $3, c.name, c.key, c.field_type, c.width, c.is_visible, c.is_custom_column, c.type_locked
       FROM cc_custom_columns c INNER JOIN map m ON m.old_id = c.id`,
      [oldIds, newIds, targetId]
    );
    await client.query(
      `WITH ${map}
       INSERT INTO cc_column_configurations (column_id, field_title, field_type, number_type, decimals, label, label_position,
                                             preview_value, expression, first_numeric_column_key, second_numeric_column_key, parent_column_id)
       SELECT m.new_id, c.field_title, c.field_type, c.number_type, c.decimals, c.label, c.label_position,
              c.preview_value, c.expression, c.first_numeric_column_key, c.second_numeric_column_key, pm.new_id
       FROM cc_column_configurations c
       INNER JOIN map m ON m.old_id = c.column_id
       LEFT JOIN map pm ON pm.old_id = c.parent_column_id`,
      [oldIds, newIds]
    );
    await client.query(
      `WITH ${map}
       INSERT INTO cc_selection_options (column_id, selection_id, selection_name, selection_color, selection_order, parent_selection_id)
       SELECT m.new_id, o.selection_id, o.selection_name, o.selection_color, o.selection_order, o.parent_selection_id
       FROM cc_selection_options o INNER JOIN map m ON m.old_id = o.column_id`,
      [oldIds, newIds]
    );
    await client.query(
      `WITH ${map}
       INSERT INTO cc_label_options (column_id, label_id, label_name, label_color, label_order)
       SELECT m.new_id, o.label_id, o.label_name, o.label_color, o.label_order
       FROM cc_label_options o INNER JOIN map m ON m.old_id = o.column_id`,
      [oldIds, newIds]
    );
    // The task list's own column list (order, pinned, and the custom columns shown in it).
    await client.query(
      `INSERT INTO project_task_list_cols (name, key, index, pinned, project_id, custom_column, custom_column_obj)
       SELECT name, key, index, pinned, $2, custom_column, custom_column_obj
       FROM project_task_list_cols WHERE project_id = $1
       ON CONFLICT (key, project_id) DO UPDATE SET index = EXCLUDED.index, pinned = EXCLUDED.pinned`,
      [sourceId, targetId]
    );
    return oldIds.length;
  }

  /** The person copying is already a member (added by create_project). Rate card roles are not copied. */
  private static async copyMembers(client: PoolClient, sourceId: string, targetId: string): Promise<number> {
    const result = await client.query(
      `INSERT INTO project_members (team_member_id, project_access_level_id, project_id, role_id, default_view, task_list_group_by, board_group_by, added_via_task_assignment)
       SELECT pm.team_member_id, pm.project_access_level_id, $2, pm.role_id, pm.default_view, pm.task_list_group_by, pm.board_group_by, pm.added_via_task_assignment
       FROM project_members pm
       WHERE pm.project_id = $1
       ON CONFLICT (team_member_id, project_id) DO NOTHING`,
      [sourceId, targetId]
    );
    return result.rowCount || 0;
  }

  /** Board items and their stored images / videos. Board comments are not copied. */
  private static async copyReferenceBoard(
    client: PoolClient,
    source: IProjectRow,
    targetId: string,
    userId: string,
    fileJobs: IFileCopyJob[]
  ): Promise<number> {
    const images = await client.query(
      "SELECT id, team_id, storage_key, mime_type, size, uploaded_by FROM project_reference_images WHERE project_id = $1",
      [source.id]
    );
    const imageRows = images.rows as Array<{ id: string; team_id: string; storage_key: string; mime_type: string; size: string; uploaded_by: string | null }>;
    const newImageId = new Map<string, string>();
    for (const image of imageRows) {
      const id = randomUUID();
      newImageId.set(image.id, id);
      const storageKey = image.storage_key.split(source.id).join(targetId).split(image.id).join(id);
      await client.query(
        `INSERT INTO project_reference_images (id, project_id, team_id, storage_key, mime_type, size, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, targetId, image.team_id, storageKey, image.mime_type, image.size, image.uploaded_by]
      );
      fileJobs.push({ sourceKey: image.storage_key, destinationKey: storageKey });
    }

    const items = await client.query(
      "SELECT type, x, y, width, height, z_index, data FROM project_reference_items WHERE project_id = $1",
      [source.id]
    );
    for (const item of items.rows as Array<{ type: string; x: number; y: number; width: number; height: number; z_index: number; data: Record<string, unknown> }>) {
      const data = { ...item.data };
      for (const field of ["image_id", "video_id", "poster_id"]) {
        const value = data[field];
        if (typeof value === "string" && newImageId.has(value)) data[field] = newImageId.get(value);
      }
      await client.query(
        `INSERT INTO project_reference_items (id, project_id, type, x, y, width, height, z_index, data, created_by, updated_by)
         VALUES ($10, $1, $2, $3, $4, $5, $6, $7, $8::JSONB, $9, $9)`,
        [targetId, item.type, item.x, item.y, item.width, item.height, item.z_index, JSON.stringify(data), userId, randomUUID()]
      );
    }
    return items.rowCount || 0;
  }

  /** Cut + paste of a project: it moves to another category (or to "no category"). */
  public static async moveToCategory(
    projectId: string,
    categoryId: string | null,
    user: IPassportSession | undefined
  ): Promise<IClipboardServiceResponse> {
    if (!user?.id || !user.team_id) return { status: 401, response: new ServerResponse(false, null, "Authentication required") };
    try {
      if (categoryId) {
        const category = await db.query("SELECT 1 FROM project_categories WHERE id = $1 AND team_id = $2", [categoryId, user.team_id]);
        if (!category.rowCount) fail(404, "Category not found");
      }
      const updated = await db.query(
        `UPDATE projects p SET category_id = $2
         FROM (SELECT id, category_id FROM projects WHERE id = $1 AND team_id = $3 AND deleted_at IS NULL FOR UPDATE) old
         WHERE p.id = old.id
         RETURNING p.id, old.category_id AS previous_category_id`,
        [projectId, categoryId, user.team_id]
      );
      if (!updated.rowCount) fail(404, "Project not found");
      return {
        status: 200,
        response: new ServerResponse(true, { id: projectId, category_id: categoryId, previous_category_id: updated.rows[0].previous_category_id }),
        refreshProjectIds: [],
      };
    } catch (error) {
      return TaskClipboardService.toResponse(error);
    }
  }
}
