import db from "../../config/db";
import { IO } from "../../shared/io";
import { SocketEvents } from "../../socket.io/events";
import { withStatusNotifications } from "../tasks/task-reporters.service";
import { TASK_STATUS_COLOR_ALPHA } from "../../shared/constants";
import { log_error } from "../../shared/utils";
import TasksControllerV2 from "../../controllers/tasks-controller-v2";
import { insertToActivityLogs } from "../activity-logs/activity-logs.service";
import { IActivityLogAttributeTypes, IActivityLogChangeType } from "../activity-logs/interfaces";
import { isTlCancelled, isTlDone, ITeamLoggerTask, TeamLoggerClient } from "./teamlogger-client";

/**
 * Keeps Worklenz tasks and TeamLogger tasks the same.
 *
 * Worklenz is where tasks are made: every open task of a Worklenz project gets a TeamLogger task in the
 * project's TeamLogger twin (created once, with the Worklenz task id as its external id), with the same name
 * and assignees. Closing a task on either side closes it on the other:
 *   Worklenz status moved to a "done" status  -> TeamLogger task completed
 *   Worklenz task moved back out of done      -> TeamLogger task reactivated
 *   TeamLogger task completed                 -> Worklenz task moved to the project's first "done" status
 *   TeamLogger task reactivated               -> Worklenz task moved to the project's first "doing" status
 *   Worklenz task archived, trashed, deleted  -> TeamLogger task cancelled
 * Each sync compares both sides with the state saved at the previous sync (teamlogger_task_links), so it knows
 * which side changed. When both changed, a close wins.
 *
 * Tasks made only in TeamLogger are left alone: in Worklenz, tasks are created by heads and admins.
 *
 * Environment:
 *   TEAMLOGGER_API_KEY        TeamLogger API key. Required.
 *   TEAMLOGGER_SYNC_ENABLED   "true" to run the sync.
 *   TEAMLOGGER_SYNC_INTERVAL  cron, default every 30 seconds ("*\/30 * * * * *").
 *   TEAMLOGGER_TEAM_ID        only sync this Worklenz team's projects (optional).
 *   TEAMLOGGER_SKIP_PROJECTS  regex of project names never synced, default "template|chat|^example$".
 */

const log = (value: string) => console.log("teamlogger-sync:", value);
const ADVISORY_LOCK_ID = 900321;
const PAUSE_MS = process.env.NODE_ENV === "test" ? 0 : 150;

export interface ITeamLoggerSyncSummary {
  started_at: string;
  finished_at?: string;
  projects_linked: number;
  projects_created: number;
  tasks_created: number;
  tasks_linked: number;
  closed_in_teamlogger: number;
  reopened_in_teamlogger: number;
  closed_in_worklenz: number;
  reopened_in_worklenz: number;
  cancelled_in_teamlogger: number;
  renamed: number;
  reassigned: number;
  errors: string[];
}

let lastSummary: ITeamLoggerSyncSummary | null = null;
export const getLastTeamLoggerSync = () => lastSummary;

export const isTeamLoggerSyncEnabled = () =>
  process.env.TEAMLOGGER_SYNC_ENABLED === "true" && !!process.env.TEAMLOGGER_API_KEY;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const norm = (value?: string | null) => (value || "").trim().toLowerCase();
const compact = (value?: string | null) => norm(value).replace(/[^\p{L}\p{N}]+/gu, "");

function skipRegex(): RegExp {
  const raw = process.env.TEAMLOGGER_SKIP_PROJECTS ?? "template|chat|^example$";
  try {
    return new RegExp(raw, "i");
  } catch {
    return /template|chat|^example$/i;
  }
}

function errorText(error: unknown): string {
  const e = error as { response?: { status?: number; data?: unknown }; message?: string };
  if (e?.response) return `HTTP ${e.response.status} ${JSON.stringify(e.response.data ?? "").slice(0, 200)}`;
  return e?.message || String(error);
}

interface IWlTask {
  id: string;
  name: string;
  archived: boolean;
  status_id: string;
  parent_task_id: string | null;
  done: boolean;
  emails: string;
}

interface ITaskLink {
  task_id: string;
  tl_task_id: string;
  tl_project_id: string;
  last_name: string | null;
  last_done: boolean;
  last_assignees: string;
  last_tl_status: string | null;
}

interface IProjectRow {
  id: string;
  name: string;
  owner_id: string;
  tl_project_id: string | null;
  open_tasks: number;
}

/** Same steps as a status change from the board, without a socket of its own (see github-automation). */
async function moveWorklenzTask(task: IWlTask, projectId: string, statusId: string, actorId: string) {
  const result = await withStatusNotifications([task.id], actorId, () =>
    db.query(`SELECT handle_on_task_status_change($1, $2, $3) AS res;`, [actorId, task.id, statusId])
  );
  const change = result.rows[0].res;

  if (change.status_category?.is_done) {
    await db.query(
      `UPDATE tasks SET progress_value = 100, manual_progress = TRUE WHERE id = $1 AND (progress_value IS DISTINCT FROM 100)`,
      [task.id],
    );
  } else {
    await db.query(`UPDATE tasks SET manual_progress = FALSE, progress_value = NULL WHERE id = $1`, [task.id]);
  }

  await insertToActivityLogs({
    task_id: task.id,
    attribute_type: IActivityLogAttributeTypes.STATUS,
    user_id: actorId,
    log_type: IActivityLogChangeType.UPDATE,
    old_value: task.status_id,
    new_value: statusId,
    next_string: "TeamLogger",
  });

  const ratio = await TasksControllerV2.getTaskCompleteRatio(task.parent_task_id || task.id);
  const status = await db.query(`SELECT name FROM task_statuses WHERE id = $1`, [statusId]);

  IO.getInstance()
    ?.to(projectId)
    .emit(SocketEvents.TASK_STATUS_CHANGE.toString(), {
      id: task.id,
      parent_task: task.parent_task_id,
      color_code: `${change.color_code}${TASK_STATUS_COLOR_ALPHA}`,
      color_code_dark: change.color_code_dark,
      complete_ratio: ratio?.ratio,
      completed_count: ratio?.total_completed,
      total_tasks_count: ratio?.total_tasks,
      status_id: statusId,
      status_name: status.rows[0]?.name,
      completed_at: change.completed_at,
      statusCategory: change.status_category,
      completed_deps: true,
    });
}

async function projectStatus(projectId: string, kind: "done" | "doing"): Promise<string | null> {
  const order = kind === "done" ? "c.is_done DESC" : "c.is_doing DESC, c.is_todo DESC";
  const where = kind === "done" ? "c.is_done IS TRUE" : "(c.is_doing IS TRUE OR c.is_todo IS TRUE)";
  const result = await db.query(
    `SELECT s.id FROM task_statuses s JOIN sys_task_status_categories c ON c.id = s.category_id
     WHERE s.project_id = $1 AND ${where} ORDER BY ${order}, s.sort_order LIMIT 1`,
    [projectId],
  );
  return result.rows[0]?.id || null;
}

async function saveLink(projectId: string, task: IWlTask, tlTaskId: string, tlProjectId: string, done: boolean, assignees: string, tlStatus: string | null, name: string) {
  await db.query(
    `INSERT INTO teamlogger_task_links (task_id, project_id, tl_task_id, tl_project_id, last_name, last_done, last_assignees, last_tl_status, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CURRENT_TIMESTAMP)
     ON CONFLICT (task_id) DO UPDATE SET tl_task_id = $3, tl_project_id = $4, last_name = $5, last_done = $6,
       last_assignees = $7, last_tl_status = $8, updated_at = CURRENT_TIMESTAMP`,
    [task.id, projectId, tlTaskId, tlProjectId, name, done, assignees, tlStatus],
  );
}

async function syncProject(
  client: TeamLoggerClient,
  project: IProjectRow,
  tlProjectId: string,
  tlUsers: Set<string>,
  summary: ITeamLoggerSyncSummary,
) {
  const tlTasks = await client.getProjectTasks(tlProjectId);
  const tlById = new Map<string, ITeamLoggerTask>(tlTasks.map((t) => [t.task_id, t]));
  const tlByExternal = new Map<string, ITeamLoggerTask>(
    tlTasks.filter((t) => t.external_id).map((t) => [String(t.external_id), t]),
  );

  const wlResult = await db.query(
    `SELECT t.id, t.name, t.archived, t.status_id, t.parent_task_id, COALESCE(c.is_done, FALSE) AS done,
            COALESCE(STRING_AGG(DISTINCT LOWER(u.email), ',' ORDER BY LOWER(u.email)), '') AS emails
     FROM tasks t
     JOIN task_statuses s ON s.id = t.status_id
     LEFT JOIN sys_task_status_categories c ON c.id = s.category_id
     LEFT JOIN tasks_assignees ta ON ta.task_id = t.id
     LEFT JOIN team_members tm ON tm.id = ta.team_member_id
     LEFT JOIN users u ON u.id = tm.user_id
     WHERE t.project_id = $1
     GROUP BY t.id, c.is_done`,
    [project.id],
  );
  const wlTasks: IWlTask[] = wlResult.rows;
  const wlById = new Map(wlTasks.map((t) => [t.id, t]));

  const linkResult = await db.query(`SELECT * FROM teamlogger_task_links WHERE project_id = $1`, [project.id]);
  const links = new Map<string, ITaskLink>(linkResult.rows.map((l: ITaskLink) => [l.task_id, l]));
  const linkedTl = new Set(linkResult.rows.map((l: ITaskLink) => l.tl_task_id));

  // Deleted in Worklenz: cancel the TeamLogger copy.
  for (const link of links.values()) {
    if (wlById.has(link.task_id)) continue;
    const tl = tlById.get(link.tl_task_id);
    try {
      if (tl && !isTlCancelled(tl.task_status) && !isTlDone(tl.task_status)) {
        await client.cancelTask(link.tl_project_id, link.tl_task_id);
        summary.cancelled_in_teamlogger++;
        await sleep(PAUSE_MS);
      }
      await db.query(`DELETE FROM teamlogger_task_links WHERE task_id = $1`, [link.task_id]);
    } catch (error) {
      summary.errors.push(`${project.name}: cancel deleted task: ${errorText(error)}`);
    }
  }

  let doneStatus: string | null | undefined;
  let doingStatus: string | null | undefined;

  for (const task of wlTasks) {
    const assignees = task.emails
      .split(",")
      .filter((e) => e && tlUsers.has(e))
      .join(",");
    const link = links.get(task.id);

    try {
      if (!link) {
        if (task.archived || task.done) continue;
        // An existing TeamLogger task: one already carrying this task's id, or one with the same name not yet
        // linked to anything (tasks people made in TeamLogger before the sync).
        let tl = tlByExternal.get(task.id);
        if (!tl) {
          tl = tlTasks.find(
            (t) => !t.external_id && !linkedTl.has(t.task_id) && !isTlCancelled(t.task_status) && norm(t.task_name) === norm(task.name),
          );
          if (tl) await client.setTaskExternalId(tl.task_id, task.id);
        }
        if (tl) {
          linkedTl.add(tl.task_id);
          const tlAssignees = (tl.assignees || []).map((a) => norm(a.split("<")[0])).sort().join(",");
          if (assignees !== tlAssignees) {
            await client.reassignTask(tlProjectId, tl.task_id, assignees ? assignees.split(",") : []);
            summary.reassigned++;
          }
          await saveLink(project.id, task, tl.task_id, tlProjectId, false, assignees, tl.task_status, task.name);
          summary.tasks_linked++;
        } else {
          const emails = assignees ? assignees.split(",") : [];
          const tlTaskId = await client.createTask(tlProjectId, task.name, task.id, emails[0]);
          if (emails.length > 1) await client.reassignTask(tlProjectId, tlTaskId, emails);
          linkedTl.add(tlTaskId);
          await saveLink(project.id, task, tlTaskId, tlProjectId, false, assignees, "ACTIVE", task.name);
          summary.tasks_created++;
        }
        await sleep(PAUSE_MS);
        continue;
      }

      const tl = tlById.get(link.tl_task_id);
      if (!tl) {
        // Gone from TeamLogger: forget the link; an open task gets a new TeamLogger copy next time.
        await db.query(`DELETE FROM teamlogger_task_links WHERE task_id = $1`, [task.id]);
        continue;
      }

      if (task.archived) {
        if (!isTlCancelled(tl.task_status) && !isTlDone(tl.task_status)) {
          await client.cancelTask(link.tl_project_id, link.tl_task_id);
          summary.cancelled_in_teamlogger++;
        }
        await db.query(`DELETE FROM teamlogger_task_links WHERE task_id = $1`, [task.id]);
        continue;
      }

      const tlStatus = tl.task_status || "";
      const tlDone = isTlDone(tlStatus);
      const tlCancelled = isTlCancelled(tlStatus);
      const wlChanged = task.done !== link.last_done;
      const tlChanged = tlStatus !== (link.last_tl_status || "");
      let wlDone = task.done;

      if (task.done && !tlDone && (wlChanged || !tlChanged)) {
        await client.completeTask(link.tl_project_id, link.tl_task_id);
        summary.closed_in_teamlogger++;
      } else if (!task.done && (tlDone || tlCancelled) && wlChanged && !tlChanged) {
        await client.reactivateTask(link.tl_project_id, link.tl_task_id);
        summary.reopened_in_teamlogger++;
      } else if (!task.done && tlDone && tlChanged) {
        if (doneStatus === undefined) doneStatus = await projectStatus(project.id, "done");
        if (doneStatus) {
          await moveWorklenzTask(task, project.id, doneStatus, project.owner_id);
          wlDone = true;
          summary.closed_in_worklenz++;
        }
      } else if (task.done && !tlDone && !tlCancelled && tlChanged && !wlChanged) {
        if (doingStatus === undefined) doingStatus = await projectStatus(project.id, "doing");
        if (doingStatus) {
          await moveWorklenzTask(task, project.id, doingStatus, project.owner_id);
          wlDone = false;
          summary.reopened_in_worklenz++;
        }
      }

      let name = task.name;
      if (task.name !== link.last_name) {
        await client.renameTask(link.tl_task_id, task.name);
        summary.renamed++;
      } else if (tl.task_name && tl.task_name !== link.last_name) {
        await db.query(`UPDATE tasks SET name = $2 WHERE id = $1`, [task.id, tl.task_name]);
        name = tl.task_name;
        summary.renamed++;
      }

      if (assignees !== link.last_assignees) {
        await client.reassignTask(link.tl_project_id, link.tl_task_id, assignees ? assignees.split(",") : []);
        summary.reassigned++;
      }

      if (wlDone !== link.last_done || tlStatus !== (link.last_tl_status || "") || name !== link.last_name || assignees !== link.last_assignees) {
        await saveLink(project.id, task, link.tl_task_id, link.tl_project_id, wlDone, assignees, tlStatus, name);
      }
    } catch (error) {
      summary.errors.push(`${project.name} / ${task.name}: ${errorText(error)}`);
    }
  }
}

/** One full sync. Returns null when it is off or another server instance is already running one. */
export async function runTeamLoggerSync(): Promise<ITeamLoggerSyncSummary | null> {
  if (!isTeamLoggerSyncEnabled()) return null;

  const lock = await db.pool.connect();
  let locked = false;
  const summary: ITeamLoggerSyncSummary = {
    started_at: new Date().toISOString(),
    projects_linked: 0,
    projects_created: 0,
    tasks_created: 0,
    tasks_linked: 0,
    closed_in_teamlogger: 0,
    reopened_in_teamlogger: 0,
    closed_in_worklenz: 0,
    reopened_in_worklenz: 0,
    cancelled_in_teamlogger: 0,
    renamed: 0,
    reassigned: 0,
    errors: [],
  };

  try {
    const res = await lock.query("SELECT pg_try_advisory_lock($1) AS acquired;", [ADVISORY_LOCK_ID]);
    locked = res.rows[0]?.acquired === true;
    if (!locked) return null;

    const client = new TeamLoggerClient(process.env.TEAMLOGGER_API_KEY as string);
    const tlUsers = new Set(
      (await client.listUsers()).filter((u) => (u.status || "ACTIVE") === "ACTIVE").map((u) => norm(u.email)),
    );
    const tlProjects = await client.listProjects();
    const aliases = new Map<string, string>(
      (await db.query(`SELECT worklenz_project_name, teamlogger_project_name FROM teamlogger_project_aliases`)).rows.map(
        (r: { worklenz_project_name: string; teamlogger_project_name: string }) => [norm(r.worklenz_project_name), norm(r.teamlogger_project_name)],
      ),
    );
    const takenTl = new Set(
      (await db.query(`SELECT tl_project_id FROM teamlogger_project_links`)).rows.map((r: { tl_project_id: string }) => r.tl_project_id),
    );

    const teamId = process.env.TEAMLOGGER_TEAM_ID || null;
    const projects: IProjectRow[] = (
      await db.query(
        `SELECT p.id, p.name, p.owner_id, l.tl_project_id,
                (SELECT COUNT(*) FROM tasks t JOIN task_statuses s ON s.id = t.status_id
                   LEFT JOIN sys_task_status_categories c ON c.id = s.category_id
                 WHERE t.project_id = p.id AND NOT t.archived AND NOT COALESCE(c.is_done, FALSE))::INT AS open_tasks
         FROM projects p
         LEFT JOIN teamlogger_project_links l ON l.project_id = p.id
         WHERE NOT p.archived_for_team AND p.deleted_at IS NULL AND ($1::UUID IS NULL OR p.team_id = $1::UUID)
         ORDER BY p.name`,
        [teamId],
      )
    ).rows;

    const skip = skipRegex();
    for (const project of projects) {
      if (skip.test(project.name)) continue;
      try {
        let tlProjectId = project.tl_project_id;
        if (!tlProjectId) {
          if (!project.open_tasks) continue;
          const wanted = aliases.get(norm(project.name)) || norm(project.name);
          const match = tlProjects.find(
            (p) => !takenTl.has(p.project_id) && (norm(p.project_name) === wanted || compact(p.project_name) === compact(wanted)),
          );
          if (match) {
            tlProjectId = match.project_id;
            summary.projects_linked++;
          } else {
            tlProjectId = await client.createProject(project.name, project.id);
            summary.projects_created++;
          }
          takenTl.add(tlProjectId);
          await db.query(
            `INSERT INTO teamlogger_project_links (project_id, tl_project_id) VALUES ($1, $2) ON CONFLICT (project_id) DO NOTHING`,
            [project.id, tlProjectId],
          );
        }
        await syncProject(client, project, tlProjectId, tlUsers, summary);
      } catch (error) {
        summary.errors.push(`${project.name}: ${errorText(error)}`);
      }
    }

    summary.finished_at = new Date().toISOString();
    const changed =
      summary.projects_linked + summary.projects_created + summary.tasks_created + summary.tasks_linked +
      summary.closed_in_teamlogger + summary.reopened_in_teamlogger + summary.closed_in_worklenz +
      summary.reopened_in_worklenz + summary.cancelled_in_teamlogger + summary.renamed + summary.reassigned;
    if (changed || summary.errors.length) {
      log(JSON.stringify({ ...summary, errors: summary.errors.slice(0, 20) }));
    }
    lastSummary = summary;
    return summary;
  } catch (error) {
    log_error(error);
    summary.errors.push(errorText(error));
    lastSummary = summary;
    return summary;
  } finally {
    if (locked) {
      try {
        await lock.query("SELECT pg_advisory_unlock($1);", [ADVISORY_LOCK_ID]);
      } catch (error) {
        log_error(error);
      }
    }
    lock.release();
  }
}
