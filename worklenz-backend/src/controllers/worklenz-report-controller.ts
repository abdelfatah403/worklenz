import ExcelJS from "exceljs";
import db from "../config/db";
import HandleExceptions from "../decorators/handle-exceptions";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import { isValidUuid } from "../shared/validation-helpers";
import { getLateTasksReport, resolveLateTasksPeriod } from "../services/hr-report/late-tasks.service";
import WorklenzControllerBase from "./worklenz-controller-base";

/** True for API-key (server-to-server) requests, which may read every team in the instance. */
const hasAllTeamsScope = (req: IWorkLenzRequest): boolean => req.reportScope?.allTeams === true;

/**
 * Organization owner whose data a logged-in request may read.
 * API-key requests are not owner-scoped (see hasAllTeamsScope).
 */
const resolveOwnerId = (req: IWorkLenzRequest): string | undefined =>
  hasAllTeamsScope(req) ? undefined : req.user?.owner_id || req.user?.id;

export default class WorklenzReportController extends WorklenzControllerBase {
  /**
   * GET /api/v1/worklenz-report/teams
   * Returns all teams in the Worklenz organization along with all members
   * inside each team and per-member / per-team summary metrics.
   */
  @HandleExceptions()
  public static async getTeamsWithMembers(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const ownerId = resolveOwnerId(req);
    const activeTeamId = req.user?.team_id;
    const allTeams = hasAllTeamsScope(req);
    const rawSearch = typeof req.query.search === "string" ? req.query.search.trim() : "";

    if (!allTeams && !ownerId && !activeTeamId) {
      return res
        .status(401)
        .send(new ServerResponse(false, null, "Authentication required"));
    }

    const teamsQuery = `
      SELECT
        t.id,
        t.name,
        t.created_at,
        (SELECT COUNT(*)::INT FROM projects p WHERE p.team_id = t.id) AS projects_count
      FROM teams t
      WHERE $3::BOOLEAN IS TRUE
         OR ($1::UUID IS NOT NULL AND t.user_id = $1::UUID)
         OR ($1::UUID IS NULL AND t.id = $2::UUID)
      ORDER BY t.name ASC, t.created_at ASC
    `;

    const teamsResult = await db.query(teamsQuery, [
      ownerId || null,
      activeTeamId || null,
      allTeams,
    ]);
    const teams = teamsResult.rows as Array<{
      id: string;
      name: string;
      created_at: string;
      projects_count: number;
    }>;

    if (teams.length === 0) {
      return res.status(200).send(
        new ServerResponse(true, {
          teams: [],
          totals: {
            teams_count: 0,
            members_count: 0,
            projects_count: 0,
            tasks_count: 0,
            completed_tasks_count: 0,
            total_time_minutes: 0,
          },
        })
      );
    }

    const teamIds = teams.map(t => t.id);

    const membersQuery = `
      SELECT
        tm.id AS id,
        tm.id AS team_member_id,
        tm.user_id,
        tm.team_id,
        t.name AS team_name,
        COALESCE(
          u.name,
          (SELECT ei.name FROM email_invitations ei WHERE ei.team_member_id = tm.id LIMIT 1),
          u.email,
          'Unnamed Member'
        ) AS name,
        COALESCE(
          u.email,
          (SELECT ei.email FROM email_invitations ei WHERE ei.team_member_id = tm.id LIMIT 1),
          ''
        ) AS email,
        u.avatar_url,
        COALESCE(r.name, 'Member') AS role_name,
        jt.name AS job_title,
        COALESCE(tm.active, TRUE) AS active,
        tm.created_at,
        (
          SELECT COUNT(DISTINCT pm.project_id)::INT
          FROM project_members pm
          INNER JOIN projects p ON p.id = pm.project_id
          WHERE pm.team_member_id = tm.id
            AND p.team_id = tm.team_id
        ) AS projects_count,
        (
          SELECT COUNT(DISTINCT ta.task_id)::INT
          FROM tasks_assignees ta
          INNER JOIN tasks tk ON tk.id = ta.task_id
          INNER JOIN projects p ON p.id = tk.project_id
          WHERE ta.team_member_id = tm.id
            AND tk.archived IS FALSE
            AND p.team_id = tm.team_id
        ) AS tasks_count,
        (
          SELECT COUNT(DISTINCT ta.task_id)::INT
          FROM tasks_assignees ta
          INNER JOIN tasks tk ON tk.id = ta.task_id
          INNER JOIN projects p ON p.id = tk.project_id
          WHERE ta.team_member_id = tm.id
            AND tk.archived IS FALSE
            AND p.team_id = tm.team_id
            AND is_completed(tk.status_id, tk.project_id) IS TRUE
        ) AS completed_tasks_count,
        (
          SELECT COUNT(DISTINCT ta.task_id)::INT
          FROM tasks_assignees ta
          INNER JOIN tasks tk ON tk.id = ta.task_id
          INNER JOIN projects p ON p.id = tk.project_id
          WHERE ta.team_member_id = tm.id
            AND tk.archived IS FALSE
            AND p.team_id = tm.team_id
            AND tk.end_date IS NOT NULL
            AND tk.end_date < NOW()
            AND is_completed(tk.status_id, tk.project_id) IS FALSE
        ) AS overdue_tasks_count,
        COALESCE((
          SELECT SUM(twl.time_spent)::INT
          FROM task_work_log twl
          INNER JOIN tasks tk ON tk.id = twl.task_id
          INNER JOIN projects p ON p.id = tk.project_id
          WHERE twl.user_id = tm.user_id
            AND p.team_id = tm.team_id
        ), 0) AS total_time_minutes
      FROM team_members tm
      INNER JOIN teams t ON t.id = tm.team_id
      LEFT JOIN users u ON u.id = tm.user_id
      LEFT JOIN roles r ON r.id = tm.role_id
      LEFT JOIN job_titles jt ON jt.id = tm.job_title_id
      WHERE tm.team_id = ANY($1::UUID[])
        AND COALESCE(tm.active, TRUE) IS TRUE
      ORDER BY t.name ASC, name ASC
    `;

    const membersResult = await db.query(membersQuery, [teamIds]);
    const allMembers = membersResult.rows as Array<{
      id: string;
      team_member_id: string;
      user_id: string | null;
      team_id: string;
      team_name: string;
      name: string;
      email: string;
      avatar_url: string | null;
      role_name: string;
      job_title: string | null;
      active: boolean;
      created_at: string;
      projects_count: number;
      tasks_count: number;
      completed_tasks_count: number;
      overdue_tasks_count: number;
      total_time_minutes: number;
    }>;

    const searchLower = rawSearch.toLowerCase();
    const membersByTeam = new Map<string, typeof allMembers>();
    for (const member of allMembers) {
      const list = membersByTeam.get(member.team_id) ?? [];
      list.push(member);
      membersByTeam.set(member.team_id, list);
    }

    const enrichedTeams = teams
      .map(team => {
        const teamMembers = membersByTeam.get(team.id) ?? [];
        const teamMatches = !searchLower || team.name.toLowerCase().includes(searchLower);
        const filteredMembers = teamMatches
          ? teamMembers
          : teamMembers.filter(
              m =>
                m.name.toLowerCase().includes(searchLower) ||
                m.email.toLowerCase().includes(searchLower) ||
                (m.job_title || "").toLowerCase().includes(searchLower) ||
                m.role_name.toLowerCase().includes(searchLower)
            );

        if (searchLower && !teamMatches && filteredMembers.length === 0) {
          return null;
        }

        const totalTasks = filteredMembers.reduce((sum, m) => sum + (m.tasks_count || 0), 0);
        const completedTasks = filteredMembers.reduce(
          (sum, m) => sum + (m.completed_tasks_count || 0),
          0
        );
        const totalTimeMinutes = filteredMembers.reduce(
          (sum, m) => sum + (m.total_time_minutes || 0),
          0
        );

        return {
          id: team.id,
          name: team.name,
          created_at: team.created_at,
          projects_count: team.projects_count || 0,
          members_count: filteredMembers.length,
          tasks_count: totalTasks,
          completed_tasks_count: completedTasks,
          total_time_minutes: totalTimeMinutes,
          members: filteredMembers,
        };
      })
      .filter((team): team is NonNullable<typeof team> => team !== null);

    const totals = {
      teams_count: enrichedTeams.length,
      members_count: enrichedTeams.reduce((sum, t) => sum + t.members_count, 0),
      projects_count: enrichedTeams.reduce((sum, t) => sum + t.projects_count, 0),
      tasks_count: enrichedTeams.reduce((sum, t) => sum + t.tasks_count, 0),
      completed_tasks_count: enrichedTeams.reduce((sum, t) => sum + t.completed_tasks_count, 0),
      total_time_minutes: enrichedTeams.reduce((sum, t) => sum + t.total_time_minutes, 0),
    };

    return res.status(200).send(new ServerResponse(true, { teams: enrichedTeams, totals }));
  }

  /**
   * GET /api/v1/worklenz-report/members/:teamMemberId
   * Optional query params: start_date (YYYY-MM-DD), end_date (YYYY-MM-DD)
   * Returns complete details for an employee: profile, summary stats,
   * projects, tasks, and time logs.
   */
  @HandleExceptions()
  public static async getMemberDetail(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const ownerId = resolveOwnerId(req);
    const activeTeamId = req.user?.team_id;
    const { teamMemberId } = req.params;
    const startDate =
      typeof req.query.start_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.start_date)
        ? req.query.start_date
        : null;
    const endDate =
      typeof req.query.end_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.query.end_date)
        ? req.query.end_date
        : null;

    if (!teamMemberId || !isValidUuid(teamMemberId)) {
      return res
        .status(400)
        .send(new ServerResponse(false, null, "Valid teamMemberId is required"));
    }

    const memberQuery = `
      SELECT
        tm.id AS id,
        tm.id AS team_member_id,
        tm.user_id,
        tm.team_id,
        t.name AS team_name,
        COALESCE(
          u.name,
          (SELECT ei.name FROM email_invitations ei WHERE ei.team_member_id = tm.id LIMIT 1),
          u.email,
          'Unnamed Member'
        ) AS name,
        COALESCE(
          u.email,
          (SELECT ei.email FROM email_invitations ei WHERE ei.team_member_id = tm.id LIMIT 1),
          ''
        ) AS email,
        u.avatar_url,
        COALESCE(r.name, 'Member') AS role_name,
        jt.name AS job_title,
        COALESCE(tm.active, TRUE) AS active,
        tm.created_at
      FROM team_members tm
      INNER JOIN teams t ON t.id = tm.team_id
      LEFT JOIN users u ON u.id = tm.user_id
      LEFT JOIN roles r ON r.id = tm.role_id
      LEFT JOIN job_titles jt ON jt.id = tm.job_title_id
      WHERE tm.id = $1::UUID
        AND (
          $4::BOOLEAN IS TRUE
          OR ($2::UUID IS NOT NULL AND t.user_id = $2::UUID)
          OR ($2::UUID IS NULL AND t.id = $3::UUID)
        )
      LIMIT 1
    `;

    const memberResult = await db.query(memberQuery, [
      teamMemberId,
      ownerId || null,
      activeTeamId || null,
      hasAllTeamsScope(req),
    ]);

    if (memberResult.rows.length === 0) {
      return res
        .status(404)
        .send(new ServerResponse(false, null, "Team member not found"));
    }

    const member = memberResult.rows[0] as {
      id: string;
      team_member_id: string;
      user_id: string | null;
      team_id: string;
      team_name: string;
      name: string;
      email: string;
      avatar_url: string | null;
      role_name: string;
      job_title: string | null;
      active: boolean;
      created_at: string;
    };

    const tasksQuery = `
      SELECT
        tk.id,
        tk.name,
        tk.project_id,
        p.name AS project_name,
        p.color_code AS project_color,
        ts.name AS status_name,
        COALESCE(ts.color_code, stc.color_code) AS status_color,
        COALESCE(ts.color_code, stc.color_code_dark, stc.color_code) AS status_color_dark,
        is_todo(tk.status_id, tk.project_id) AS is_todo,
        is_doing(tk.status_id, tk.project_id) AS is_doing,
        is_completed(tk.status_id, tk.project_id) AS is_completed,
        tp.name AS priority_name,
        tp.color_code AS priority_color,
        tk.start_date,
        tk.end_date,
        tk.completed_at,
        COALESCE(tk.completed_late, FALSE) AS completed_late,
        COALESCE(tk.days_late, 0) AS days_late,
        COALESCE(tk.total_minutes, 0)::INT AS total_minutes,
        COALESCE((
          SELECT SUM(twl.time_spent)::INT
          FROM task_work_log twl
          WHERE twl.task_id = tk.id
            AND ($3::UUID IS NOT NULL AND twl.user_id = $3::UUID)
        ), 0) AS logged_minutes,
        tk.archived,
        tk.created_at
      FROM tasks_assignees ta
      INNER JOIN tasks tk ON tk.id = ta.task_id
      INNER JOIN projects p ON p.id = tk.project_id
      LEFT JOIN task_statuses ts ON ts.id = tk.status_id
      LEFT JOIN sys_task_status_categories stc ON stc.id = ts.category_id
      LEFT JOIN task_priorities tp ON tp.id = tk.priority_id
      WHERE ta.team_member_id = $1::UUID
        AND p.team_id = $2::UUID
        AND tk.archived IS FALSE
      ORDER BY
        is_completed(tk.status_id, tk.project_id) ASC,
        tk.end_date ASC NULLS LAST,
        tk.created_at DESC
    `;

    const projectsQuery = `
      SELECT
        p.id,
        p.name,
        p.color_code,
        ps.name AS status_name,
        ps.color_code AS status_color,
        (
          SELECT COUNT(DISTINCT ta.task_id)::INT
          FROM tasks_assignees ta
          INNER JOIN tasks tk ON tk.id = ta.task_id
          WHERE ta.team_member_id = $1::UUID
            AND tk.project_id = p.id
            AND tk.archived IS FALSE
        ) AS tasks_count,
        (
          SELECT COUNT(DISTINCT ta.task_id)::INT
          FROM tasks_assignees ta
          INNER JOIN tasks tk ON tk.id = ta.task_id
          WHERE ta.team_member_id = $1::UUID
            AND tk.project_id = p.id
            AND tk.archived IS FALSE
            AND is_completed(tk.status_id, tk.project_id) IS TRUE
        ) AS completed_tasks_count,
        COALESCE((
          SELECT SUM(twl.time_spent)::INT
          FROM task_work_log twl
          INNER JOIN tasks tk ON tk.id = twl.task_id
          WHERE tk.project_id = p.id
            AND ($3::UUID IS NOT NULL AND twl.user_id = $3::UUID)
        ), 0) AS total_time_minutes
      FROM project_members pm
      INNER JOIN projects p ON p.id = pm.project_id
      LEFT JOIN sys_project_statuses ps ON ps.id = p.status_id
      WHERE pm.team_member_id = $1::UUID
        AND p.team_id = $2::UUID
      ORDER BY p.name ASC
    `;

    const timeLogsParams: (string | null)[] = [member.user_id, member.team_id];
    let dateFilterSql = "";
    if (startDate) {
      timeLogsParams.push(startDate);
      dateFilterSql += ` AND twl.created_at >= $${timeLogsParams.length}::DATE`;
    }
    if (endDate) {
      timeLogsParams.push(endDate);
      dateFilterSql += ` AND twl.created_at < ($${timeLogsParams.length}::DATE + INTERVAL '1 day')`;
    }

    const timeLogsQuery = `
      SELECT
        twl.id,
        twl.task_id,
        tk.name AS task_name,
        tk.project_id,
        p.name AS project_name,
        p.color_code AS project_color,
        COALESCE(twl.time_spent, 0)::INT AS time_spent,
        twl.description,
        twl.created_at,
        COALESCE(twl.logged_by_timer, FALSE) AS logged_by_timer
      FROM task_work_log twl
      INNER JOIN tasks tk ON tk.id = twl.task_id
      INNER JOIN projects p ON p.id = tk.project_id
      WHERE $1::UUID IS NOT NULL
        AND twl.user_id = $1::UUID
        AND p.team_id = $2::UUID
        ${dateFilterSql}
      ORDER BY twl.created_at DESC
      LIMIT 500
    `;

    const [tasksResult, projectsResult, timeLogsResult] = await Promise.all([
      db.query(tasksQuery, [member.team_member_id, member.team_id, member.user_id]),
      db.query(projectsQuery, [member.team_member_id, member.team_id, member.user_id]),
      db.query(timeLogsQuery, timeLogsParams),
    ]);

    const tasks = tasksResult.rows;
    const projects = projectsResult.rows;
    const timeLogs = timeLogsResult.rows;

    const nowMs = Date.now();
    const todoTasks = tasks.filter(t => t.is_todo).length;
    const inProgressTasks = tasks.filter(t => t.is_doing).length;
    const completedTasks = tasks.filter(t => t.is_completed).length;
    const overdueTasks = tasks.filter(
      t => !t.is_completed && t.end_date && new Date(t.end_date).getTime() < nowMs
    ).length;
    const totalTimeMinutes = timeLogs.reduce(
      (sum, log) => sum + (Number(log.time_spent) || 0),
      0
    );

    return res.status(200).send(
      new ServerResponse(true, {
        member,
        summary: {
          total_tasks: tasks.length,
          todo_tasks: todoTasks,
          in_progress_tasks: inProgressTasks,
          completed_tasks: completedTasks,
          overdue_tasks: overdueTasks,
          projects_count: projects.length,
          total_time_minutes: totalTimeMinutes,
          total_time_logs: timeLogs.length,
        },
        projects,
        tasks,
        time_logs: timeLogs,
      })
    );
  }

  /**
   * GET /api/v1/worklenz-report/late-tasks (and /api/hr/worklenz-report/late-tasks with x-api-key)
   * Optional query params: from, to (YYYY-MM-DD, inclusive; default: the current month up to today),
   * team_member_id (one employee).
   * Per employee: tasks completed in the period, how many of them late (with the list: task, project,
   * due date, completion date, days late) and the tasks that are overdue and still open.
   * See services/hr-report/late-tasks.service.ts for the exact rules.
   */
  @HandleExceptions()
  public static async getLateTasks(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse> {
    const ownerId = resolveOwnerId(req);
    const activeTeamId = req.user?.team_id;
    const allTeams = hasAllTeamsScope(req);

    if (!allTeams && !ownerId && !activeTeamId) {
      return res.status(401).send(new ServerResponse(false, null, "Authentication required"));
    }

    const period = resolveLateTasksPeriod(req.query.from, req.query.to);
    if (!period) {
      return res
        .status(400)
        .send(new ServerResponse(false, null, "from and to must be dates (YYYY-MM-DD) with from <= to"));
    }

    const rawMemberId = req.query.team_member_id;
    if (rawMemberId !== undefined && (typeof rawMemberId !== "string" || !isValidUuid(rawMemberId))) {
      return res.status(400).send(new ServerResponse(false, null, "team_member_id must be a valid id"));
    }

    const report = await getLateTasksReport(
      { allTeams, ownerId: ownerId || null, activeTeamId: activeTeamId || null },
      { ...period, teamMemberId: rawMemberId ?? null }
    );

    return res.status(200).send(new ServerResponse(true, report));
  }

  /**
   * GET /api/v1/worklenz-report/export-employees
   * Owner/Admin only (enforced by router middleware).
   * Exports all employees across all teams in the organization along with
   * their database IDs as an Excel (.xlsx) file.
   */
  @HandleExceptions()
  public static async exportEmployeesExcel(
    req: IWorkLenzRequest,
    res: IWorkLenzResponse
  ): Promise<IWorkLenzResponse | void> {
    const ownerId = resolveOwnerId(req);
    const activeTeamId = req.user?.team_id;
    const allTeams = hasAllTeamsScope(req);

    if (!allTeams && !ownerId && !activeTeamId) {
      return res
        .status(401)
        .send(new ServerResponse(false, null, "Authentication required"));
    }

    const q = `
      SELECT
        tm.id AS team_member_id,
        tm.user_id,
        COALESCE(
          u.name,
          (SELECT ei.name FROM email_invitations ei WHERE ei.team_member_id = tm.id LIMIT 1),
          u.email,
          'Unnamed Member'
        ) AS name,
        COALESCE(
          u.email,
          (SELECT ei.email FROM email_invitations ei WHERE ei.team_member_id = tm.id LIMIT 1),
          ''
        ) AS email,
        t.name AS team_name,
        t.id AS team_id,
        COALESCE(r.name, 'Member') AS role_name,
        COALESCE(jt.name, '') AS job_title,
        COALESCE(tm.active, TRUE) AS active,
        tm.created_at
      FROM team_members tm
      INNER JOIN teams t ON t.id = tm.team_id
      LEFT JOIN users u ON u.id = tm.user_id
      LEFT JOIN roles r ON r.id = tm.role_id
      LEFT JOIN job_titles jt ON jt.id = tm.job_title_id
      WHERE $3::BOOLEAN IS TRUE
         OR ($1::UUID IS NOT NULL AND t.user_id = $1::UUID)
         OR ($1::UUID IS NULL AND t.id = $2::UUID)
      ORDER BY t.name ASC, name ASC;
    `;

    const result = await db.query(q, [ownerId || null, activeTeamId || null, allTeams]);

    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet("Worklenz Employees");

    worksheet.columns = [
      { header: "Member ID (team_members.id)", key: "team_member_id", width: 38 },
      { header: "User ID (users.id)", key: "user_id", width: 38 },
      { header: "Name", key: "name", width: 26 },
      { header: "Email", key: "email", width: 32 },
      { header: "Team", key: "team_name", width: 24 },
      { header: "Team ID", key: "team_id", width: 38 },
      { header: "Role", key: "role_name", width: 16 },
      { header: "Job Title", key: "job_title", width: 22 },
      { header: "Active", key: "active", width: 10 },
      { header: "Created At", key: "created_at", width: 22 },
    ];

    worksheet.getRow(1).font = { bold: true };
    worksheet.getRow(1).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFE6F4FF" },
    };
    worksheet.views = [{ state: "frozen", ySplit: 1 }];

    for (const row of result.rows) {
      worksheet.addRow({
        team_member_id: row.team_member_id,
        user_id: row.user_id || "",
        name: row.name,
        email: row.email,
        team_name: row.team_name,
        team_id: row.team_id,
        role_name: row.role_name,
        job_title: row.job_title,
        active: row.active ? "Yes" : "No",
        created_at: row.created_at
          ? new Date(row.created_at).toISOString().slice(0, 19).replace("T", " ")
          : "",
      });
    }

    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="worklenz_employees.xlsx"'
    );
    return res.status(200).send(Buffer.from(buffer));
  }
}
