import momentTime from "moment-timezone";
import db from "../config/db";
import HandleExceptions from "../decorators/handle-exceptions";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import { NotificationsService } from "../services/notifications/notifications.service";
import {
  buildMultiProjectAssigneeScopeClause,
  isAssigneeScopeSessionExempt,
} from "../shared/assignee-task-scope";
import { IMentionedName, toMentionExcerpt } from "../shared/home-mentions";
import { buildUserCanListProjectSql } from "../shared/phase-only-access";
import { hasTeamAdminPrivileges, isTeamLeadFromSession } from "../shared/team-permissions";
import { sanitizePlainText } from "../shared/utils";
import { isValidUuid } from "../shared/validation-helpers";
import WorklenzControllerBase from "./worklenz-controller-base";

type User = IWorkLenzRequest["user"];

interface IWaitingPerson {
  team_member_id: string;
  user_id: string | null;
  name: string;
  avatar_url: string | null;
}

/**
 * The Home overview's widgets about other people's work and the caller's projects and hours.
 * In every query $1 is the team, $2 the caller and, where days matter, $3 their time zone.
 */
export default class HomeWidgetsController extends WorklenzControllerBase {
  private static readonly NEEDS_YOU_LIMIT = 20;
  private static readonly PROJECTS_LIMIT = 6;
  private static readonly TEAM_LIMIT = 30;
  private static readonly TEAM_PAGE_LIMIT = 500;
  private static readonly WAITING_LIMIT = 20;
  /** Late tasks listed per teammate on Home > My Team (the count stays exact). */
  private static readonly LATE_TASKS_LIMIT = 20;
  private static readonly COMMENT_NOTIFICATIONS = "('COMMENT_ADDED', 'TASK_COMMENT_MENTION')";
  private static readonly NUDGE_NOTIFICATION = "TASK_NUDGE";

  private static readonly MY_TEAM_MEMBER_ID =
    "(SELECT id FROM team_members WHERE user_id = $2 AND team_id = $1 AND active IS TRUE LIMIT 1)";

  /** Live, in the team, and not in a project the caller archived. */
  private static readonly LIVE_TASK = `t.archived IS FALSE
        AND p.team_id = $1
        AND NOT EXISTS(SELECT 1
                       FROM archived_projects
                       WHERE project_id = p.id
                         AND user_id = $2)`;

  private static readonly IS_DONE = `EXISTS(SELECT 1
                       FROM task_statuses ts
                              JOIN sys_task_status_categories sc ON sc.id = ts.category_id
                       WHERE ts.id = t.status_id
                         AND sc.is_done IS TRUE)`;

  /** Whether the caller can open project `p`. Owners and admins can open every project of the team. */
  private static canOpenProject(user: User): string {
    return hasTeamAdminPrivileges(user) ? "TRUE" : `(${buildUserCanListProjectSql("p.id", "$2", "$1")})`;
  }

  /** Keeps members who may only see their own tasks from seeing other tasks `t` (starts with AND, or is empty). */
  private static taskScope(user: User): string {
    return buildMultiProjectAssigneeScopeClause(
      "t.id",
      2,
      isAssigneeScopeSessionExempt(user),
      hasTeamAdminPrivileges(user)
    );
  }

  private static send(res: IWorkLenzResponse, body: unknown): IWorkLenzResponse {
    res.set("Cache-Control", "no-store");
    return res.status(200).send(new ServerResponse(true, body));
  }

  /** Task comments the caller has not read yet: one row per task, with its newest unread comment. */
  @HandleExceptions()
  public static async getNeedsYou(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const q = `
      WITH unread AS (SELECT un.task_id,
                             un.comment_id,
                             BOOL_OR(un.notification_type_key = 'TASK_COMMENT_MENTION') AS is_mention
                      FROM user_notifications un
                      WHERE un.user_id = $2
                        AND un.team_id = $1
                        AND un.read IS FALSE
                        AND un.task_id IS NOT NULL
                        AND un.comment_id IS NOT NULL
                        AND un.notification_type_key IN ${this.COMMENT_NOTIFICATIONS}
                      GROUP BY un.task_id, un.comment_id),
           latest AS (SELECT DISTINCT ON (unread.task_id) unread.task_id,
                                                          tc.id,
                                                          tc.user_id,
                                                          tc.team_member_id,
                                                          tc.created_at,
                                                          BOOL_OR(unread.is_mention) OVER (PARTITION BY unread.task_id) AS is_mention,
                                                          (COUNT(*) OVER (PARTITION BY unread.task_id))::INT AS unread_count
                      FROM unread
                             JOIN task_comments tc ON tc.id = unread.comment_id
                      WHERE tc.is_deleted IS NOT TRUE
                      ORDER BY unread.task_id, tc.created_at DESC)
      SELECT latest.id,
             latest.task_id,
             t.name AS task_name,
             t.project_id,
             latest.is_mention,
             latest.unread_count,
             latest.team_member_id AS author_team_member_id,
             author.name AS author_name,
             author.avatar_url AS author_avatar_url,
             (SELECT text_content
              FROM task_comment_contents
              WHERE comment_id = latest.id
              ORDER BY index
              LIMIT 1) AS content,
             (SELECT COALESCE(JSON_AGG(JSON_BUILD_OBJECT('index', m.mentioned_index, 'name', tmiv.name)
                                       ORDER BY m.mentioned_index), '[]'::JSON)
              FROM task_comment_mentions m
                     JOIN team_member_info_view tmiv ON tmiv.team_member_id = m.informed_by
              WHERE m.comment_id = latest.id) AS mentions,
             latest.created_at
      FROM latest
             JOIN tasks t ON t.id = latest.task_id
             JOIN projects p ON p.id = t.project_id
             JOIN users author ON author.id = latest.user_id
      WHERE ${this.LIVE_TASK}
        AND ${this.canOpenProject(req.user)}
        ${this.taskScope(req.user)}
      ORDER BY latest.created_at DESC
      LIMIT ${this.NEEDS_YOU_LIMIT}`;

    const result = await db.query(q, [req.user?.team_id, req.user?.id]);
    return this.send(
      res,
      result.rows.map(({ content, mentions, ...row }) => ({
        ...row,
        excerpt: toMentionExcerpt(content, mentions as IMentionedName[]),
      }))
    );
  }

  /** Marks every comment notification the caller has for a task as read. */
  @HandleExceptions()
  public static async markNeedsYouRead(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    if (!isValidUuid(req.params.taskId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid task id"));
    }
    await db.query(
      `UPDATE user_notifications
       SET read = TRUE
       WHERE user_id = $2
         AND team_id = $1
         AND task_id = $3
         AND read IS FALSE
         AND notification_type_key IN ${this.COMMENT_NOTIFICATIONS}`,
      [req.user?.team_id, req.user?.id, req.params.taskId]
    );
    return this.send(res, null);
  }

  /** The caller's running projects: how far each one is, what is late and what is due next. */
  @HandleExceptions()
  public static async getProjectProgress(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const timeZone = (req.query.time_zone as string) || "UTC";
    const scope = this.taskScope(req.user);

    const q = `
      SELECT p.id,
             p.name,
             p.color_code AS color,
             counts.total,
             counts.done,
             counts.doing,
             counts.late,
             next_task.name AS next_task_name,
             next_task.day AS next_task_day
      FROM projects p
             LEFT JOIN sys_project_statuses ps ON ps.id = p.status_id
             CROSS JOIN LATERAL (SELECT COUNT(*)::INT AS total,
                                        (COUNT(*) FILTER (WHERE task.is_done))::INT AS done,
                                        (COUNT(*) FILTER (WHERE task.is_doing))::INT AS doing,
                                        (COUNT(*) FILTER (WHERE NOT task.is_done AND task.day < (NOW() AT TIME ZONE $3)::DATE))::INT AS late
                                 FROM (SELECT COALESCE(sc.is_done, FALSE) AS is_done,
                                              COALESCE(sc.is_doing, FALSE) AS is_doing,
                                              (t.end_date AT TIME ZONE $3)::DATE AS day
                                       FROM tasks t
                                              LEFT JOIN task_statuses ts ON ts.id = t.status_id
                                              LEFT JOIN sys_task_status_categories sc ON sc.id = ts.category_id
                                       WHERE t.project_id = p.id
                                         AND t.archived IS FALSE
                                         ${scope}) task) counts
             LEFT JOIN LATERAL (SELECT t.name,
                                       TO_CHAR(t.end_date AT TIME ZONE $3, 'YYYY-MM-DD') AS day
                                FROM tasks t
                                WHERE t.project_id = p.id
                                  AND t.archived IS FALSE
                                  AND NOT ${this.IS_DONE}
                                  AND (t.end_date AT TIME ZONE $3)::DATE >= (NOW() AT TIME ZONE $3)::DATE
                                  ${scope}
                                ORDER BY t.end_date, t.id
                                LIMIT 1) next_task ON TRUE
      WHERE p.team_id = $1
        AND (ps.name IS NULL OR ps.name NOT IN ('Completed', 'Cancelled'))
        AND NOT EXISTS(SELECT 1
                       FROM archived_projects
                       WHERE project_id = p.id
                         AND user_id = $2)
        AND (${buildUserCanListProjectSql("p.id", "$2", "$1")})
      ORDER BY counts.total = 0, counts.late DESC, next_task.day NULLS LAST, p.updated_at DESC, p.id
      LIMIT ${this.PROJECTS_LIMIT}`;

    const result = await db.query(q, [req.user?.team_id, req.user?.id, timeZone]);
    return this.send(res, result.rows);
  }

  /** The caller's logged time this week, per day and project, beside the hours the team plans to work. */
  @HandleExceptions()
  public static async getTimeWeek(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const timeZone = (req.query.time_zone as string) || "UTC";
    const week = momentTime.tz(timeZone).startOf("week");
    const start = week.format("YYYY-MM-DD");
    const end = week.clone().endOf("week").format("YYYY-MM-DD");

    const logs = `
      SELECT TO_CHAR(twl.created_at AT TIME ZONE $3, 'YYYY-MM-DD') AS day,
             p.id AS project_id,
             p.name AS project_name,
             p.color_code AS project_color,
             SUM(twl.time_spent)::INT AS seconds
      FROM task_work_log twl
             JOIN tasks t ON t.id = twl.task_id AND t.archived IS FALSE
             JOIN projects p ON p.id = t.project_id AND p.team_id = $1
      WHERE twl.user_id = $2
        AND twl.created_at >= $4
        AND twl.created_at <= $5
      GROUP BY 1, p.id
      HAVING SUM(twl.time_spent) > 0
      ORDER BY 1, p.name`;

    const planned = `
      SELECT (COALESCE(o.hours_per_day, o.working_hours, 8) * 3600 *
              (d.monday::INT + d.tuesday::INT + d.wednesday::INT + d.thursday::INT + d.friday::INT +
               d.saturday::INT + d.sunday::INT))::INT AS seconds
      FROM teams
             JOIN organizations o ON o.id = teams.organization_id
             JOIN organization_working_days d ON d.organization_id = o.id
      WHERE teams.id = $1
      LIMIT 1`;

    const [logged, plan] = await Promise.all([
      db.query(logs, [
        req.user?.team_id,
        req.user?.id,
        timeZone,
        week.toISOString(),
        week.clone().endOf("week").toISOString(),
      ]),
      db.query(planned, [req.user?.team_id]),
    ]);
    return this.send(res, { start, end, planned_seconds: plan.rows[0]?.seconds ?? 0, logs: logged.rows });
  }

  /**
   * Home > My Team: the projects a teammate is a member of, for the "projects" number on their card. Only projects
   * the caller can open are listed; `hidden` counts the others, so the number on the card still adds up.
   */
  @HandleExceptions()
  public static async getMemberProjects(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const teamMemberId = String(req.params.teamMemberId || "");
    if (!/^[0-9a-f-]{36}$/i.test(teamMemberId)) return res.status(400).send(new ServerResponse(false, null, "Invalid member"));

    const q = `
      WITH mine AS (SELECT p.id, p.name, p.color_code, ps.name AS status,
                           ${this.canOpenProject(req.user)} AS can_open,
                           EXISTS(SELECT 1 FROM archived_projects ap WHERE ap.project_id = p.id AND ap.user_id = $2) AS archived
                    FROM project_members pm
                           JOIN projects p ON p.id = pm.project_id
                           LEFT JOIN sys_project_statuses ps ON ps.id = p.status_id
                    WHERE pm.team_member_id = $3
                      AND p.team_id = $1)
      SELECT COALESCE(JSON_AGG(JSON_BUILD_OBJECT('id', id, 'name', name, 'color', color_code, 'status', status,
                                                 'archived', archived)
                               ORDER BY archived, LOWER(name)) FILTER (WHERE can_open), '[]'::JSON) AS projects,
             (COUNT(*) FILTER (WHERE NOT can_open))::INT AS hidden
      FROM mine`;
    const result = await db.query(q, [req.user?.team_id, req.user?.id, teamMemberId]);
    return this.send(res, result.rows[0] ?? { projects: [], hidden: 0 });
  }

  /**
   * The people around the caller today: tasks due and time off for everyone. What someone is timing
   * right now and how much of their work is late is only shown to owners, admins and their team lead.
   */
  @HandleExceptions()
  public static async getTeamToday(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const timeZone = (req.query.time_zone as string) || "UTC";
    const isAdmin = hasTeamAdminPrivileges(req.user);
    const isManaged = `member.team_member_id IN (SELECT managed_member_id
                                                FROM team_lead_managed_members
                                                WHERE manager_id = ${this.MY_TEAM_MEMBER_ID})`;

    let seesWork = "FALSE";
    if (isAdmin) seesWork = "TRUE";
    else if (isTeamLeadFromSession(req.user)) seesWork = isManaged;

    // Home > My Team asks for the whole team, the caller included (their own work is always theirs to see).
    const forTeamPage = req.query.scope === "team";
    if (forTeamPage && seesWork !== "TRUE") seesWork = `(${seesWork} OR member.user_id = $2)`;

    const sharesProject = `EXISTS(SELECT 1
                                  FROM project_members pm
                                         JOIN projects p ON p.id = pm.project_id
                                  WHERE pm.team_member_id = member.team_member_id
                                    AND p.team_id = $1
                                    AND ${this.canOpenProject(req.user)})`;

    const q = `
      WITH people AS (SELECT member.team_member_id,
                             member.user_id,
                             member.name,
                             member.avatar_url,
                             ${seesWork} AS sees_work
                      FROM team_member_info_view member
                      WHERE member.team_id = $1
                        AND member.active IS TRUE
                        AND member.user_id IS NOT NULL
                        ${forTeamPage ? "" : "AND member.user_id <> $2"}
                        AND (${seesWork} OR ${sharesProject})),
           work AS (SELECT people.team_member_id,
                           (COUNT(*) FILTER (WHERE (t.end_date AT TIME ZONE $3)::DATE = (NOW() AT TIME ZONE $3)::DATE))::INT AS due_today,
                           (COUNT(*) FILTER (WHERE (t.end_date AT TIME ZONE $3)::DATE < (NOW() AT TIME ZONE $3)::DATE))::INT AS late
                    FROM people
                           JOIN tasks_assignees ta ON ta.team_member_id = people.team_member_id
                           JOIN tasks t ON t.id = ta.task_id
                           JOIN projects p ON p.id = t.project_id
                    WHERE ${this.LIVE_TASK}
                      AND NOT ${this.IS_DONE}
                      AND (people.sees_work OR ${this.canOpenProject(req.user)})
                      ${this.taskScope(req.user)}
                    GROUP BY people.team_member_id)
      SELECT people.team_member_id,
             people.user_id,
             people.name,
             people.avatar_url,
             COALESCE(work.due_today, 0) AS due_today,
             CASE WHEN people.sees_work THEN COALESCE(work.late, 0) END AS late,
             timer.info AS timer,
             time_off.until AS off_until,
             COALESCE(late_tasks.list, '[]'::JSON) AS late_tasks
      FROM people
             LEFT JOIN work ON work.team_member_id = people.team_member_id
             -- The late tasks themselves, oldest first, so the "late" number opens them.
             LEFT JOIN LATERAL (SELECT JSON_AGG(JSON_BUILD_OBJECT('id', late.id, 'name', late.name,
                                                                  'project_id', late.project_id,
                                                                  'project_name', late.project_name,
                                                                  'end_date', late.end_date)
                                                ORDER BY late.end_date) AS list
                                FROM (SELECT t.id, t.name, t.project_id, p.name AS project_name, t.end_date
                                      FROM tasks_assignees ta
                                             JOIN tasks t ON t.id = ta.task_id
                                             JOIN projects p ON p.id = t.project_id
                                      WHERE people.sees_work
                                        AND ta.team_member_id = people.team_member_id
                                        AND ${this.LIVE_TASK}
                                        AND NOT ${this.IS_DONE}
                                        ${this.taskScope(req.user)}
                                        AND (t.end_date AT TIME ZONE $3)::DATE < (NOW() AT TIME ZONE $3)::DATE
                                      ORDER BY t.end_date
                                      LIMIT ${this.LATE_TASKS_LIMIT}) late) late_tasks ON TRUE
             LEFT JOIN LATERAL (SELECT JSON_BUILD_OBJECT('task_id', t.id, 'task_name', t.name,
                                                         'project_id', t.project_id,
                                                         'started_at', tt.start_time) AS info
                                FROM task_timers tt
                                       JOIN tasks t ON t.id = tt.task_id
                                       JOIN projects p ON p.id = t.project_id
                                WHERE people.sees_work
                                  AND tt.user_id = people.user_id
                                  AND p.team_id = $1
                                ORDER BY tt.start_time DESC
                                LIMIT 1) timer ON TRUE
             LEFT JOIN LATERAL (SELECT TO_CHAR(MAX(mto.end_date) AT TIME ZONE $3, 'YYYY-MM-DD') AS until
                                FROM member_time_off mto
                                WHERE mto.team_member_id = people.team_member_id
                                  AND mto.is_full_day IS TRUE
                                  AND (NOW() AT TIME ZONE $3)::DATE BETWEEN (mto.start_date AT TIME ZONE $3)::DATE
                                                                        AND (mto.end_date AT TIME ZONE $3)::DATE) time_off ON TRUE
      ORDER BY timer.info IS NULL,
               time_off.until IS NOT NULL,
               COALESCE(work.late, 0) * people.sees_work::INT DESC,
               COALESCE(work.due_today, 0) DESC,
               people.name
      LIMIT ${forTeamPage ? this.TEAM_PAGE_LIMIT : this.TEAM_LIMIT}`;

    const result = await db.query(q, [req.user?.team_id, req.user?.id, timeZone]);
    return this.send(res, result.rows);
  }

  /**
   * Open tasks other people have to finish for the caller: ones the caller assigned to them, and ones
   * that block a task of the caller's. `onlyTaskId` narrows it to one task.
   */
  private static async getWaitingTasks(user: User, timeZone: string, onlyTaskId: string | null = null) {
    const q = `
      SELECT waiting.*
      FROM (SELECT t.id,
                   t.name,
                   t.project_id,
                   p.name AS project_name,
                   p.color_code AS project_color,
                   TO_CHAR(t.end_date AT TIME ZONE $3, 'YYYY-MM-DD') AS day,
                   (SELECT mine.name
                    FROM task_dependencies td
                           JOIN tasks mine ON mine.id = td.task_id
                           JOIN tasks_assignees ta ON ta.task_id = mine.id
                    WHERE td.related_task_id = t.id
                      AND td.dependency_type = 'blocked_by'
                      AND ta.team_member_id = ${this.MY_TEAM_MEMBER_ID}
                      AND mine.archived IS FALSE
                      AND NOT is_completed(mine.status_id, mine.project_id)
                    ORDER BY mine.end_date NULLS LAST, mine.id
                    LIMIT 1) AS blocks_task_name,
                   (SELECT COALESCE(JSON_AGG(JSON_BUILD_OBJECT('team_member_id', tmiv.team_member_id,
                                                               'user_id', tmiv.user_id,
                                                               'name', tmiv.name,
                                                               'avatar_url', tmiv.avatar_url)
                                             ORDER BY tmiv.name), '[]'::JSON)
                    FROM tasks_assignees ta
                           JOIN team_member_info_view tmiv ON tmiv.team_member_id = ta.team_member_id
                    WHERE ta.task_id = t.id) AS people,
                   EXISTS(SELECT 1
                          FROM tasks_assignees
                          WHERE task_id = t.id
                            AND assigned_by = $2) AS is_handed_over,
                   EXISTS(SELECT 1
                          FROM user_notifications un
                          WHERE un.task_id = t.id
                            AND un.notification_type_key = '${this.NUDGE_NOTIFICATION}'
                            AND un.message_params ->> 'by' = $2::TEXT
                            AND un.created_at > NOW() - INTERVAL '1 day') AS is_nudged
            FROM tasks t
                   JOIN projects p ON p.id = t.project_id
            WHERE ${this.LIVE_TASK}
              AND NOT ${this.IS_DONE}
              AND ($4::UUID IS NULL OR t.id = $4::UUID)
              AND NOT EXISTS(SELECT 1
                             FROM tasks_assignees
                             WHERE task_id = t.id
                               AND team_member_id = ${this.MY_TEAM_MEMBER_ID})
              AND (EXISTS(SELECT 1 FROM tasks_assignees WHERE task_id = t.id AND assigned_by = $2)
                OR EXISTS(SELECT 1 FROM task_dependencies WHERE related_task_id = t.id))
              AND ${this.canOpenProject(user)}
              ${this.taskScope(user)}) waiting
      WHERE waiting.is_handed_over
         OR waiting.blocks_task_name IS NOT NULL
      ORDER BY waiting.blocks_task_name IS NULL, waiting.day NULLS LAST, waiting.id
      LIMIT ${this.WAITING_LIMIT}`;

    const result = await db.query(q, [user?.team_id, user?.id, timeZone, onlyTaskId]);
    return result.rows as { id: string; name: string; project_id: string; people: IWaitingPerson[]; is_nudged: boolean }[];
  }

  @HandleExceptions()
  public static async getWaiting(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const timeZone = (req.query.time_zone as string) || "UTC";
    return this.send(res, await this.getWaitingTasks(req.user, timeZone));
  }

  /** Reminds the people working on a task the caller waits for, at most once a day per task. */
  @HandleExceptions()
  public static async nudge(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { taskId } = req.params;
    const [task] = isValidUuid(taskId) ? await this.getWaitingTasks(req.user, "UTC", taskId) : [];
    if (!task) return res.status(404).send(new ServerResponse(false, null, "Task not found"));

    if (!task.is_nudged) {
      const userName = sanitizePlainText(req.user?.name || "");
      const taskName = sanitizePlainText(task.name);
      for (const person of task.people) {
        if (!person.user_id) continue;
        await NotificationsService.createNotification({
          userId: person.user_id,
          teamId: req.user?.team_id as string,
          message: `<b>${userName}</b> is waiting for you to finish <b>${taskName}</b>`,
          messageKey: "notifications.taskNudge",
          // `by` is how the next reminder knows this one was sent.
          messageParams: { user: userName, task: taskName, by: req.user?.id },
          notificationTypeKey: this.NUDGE_NOTIFICATION,
          taskId: task.id,
          projectId: task.project_id,
        });
      }
    }
    return this.send(res, null);
  }
}
