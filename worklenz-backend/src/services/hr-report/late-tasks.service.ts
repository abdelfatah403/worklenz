import db from "../../config/db";

/**
 * Late tasks per employee, for the HR system (GET /api/hr/worklenz-report/late-tasks).
 *
 * "Late" has one definition, shared with the deadline reminders (migration
 * 1794260080000_task_deadline_alerts_auto_start_late):
 *   - the deadline is the end of the due date in the team's timezone, or the due time when one is set;
 *   - completed late: the task is in a "done" status and was completed after its deadline
 *     (tasks.completed_late / tasks.days_late, recorded at completion and cleared when it is reopened);
 *   - overdue open: the task is not done and its deadline has passed.
 *
 * Per employee and period:
 *   - completed_count / completed_late_count and the list of late tasks: tasks completed inside the period;
 *   - overdue_open_count and its list: tasks that are overdue and still open NOW, whose due date is not
 *     after the end of the period (the start of the period does not limit them: an old task that is still
 *     open is still overdue).
 * A task with several assignees counts for each of them. Archived and trashed tasks, trashed projects
 * and, for overdue tasks, archived projects are left out.
 */

export const LATE_TASK_STATUS = {
  COMPLETED_LATE: "completed_late",
  OVERDUE_OPEN: "overdue_open",
} as const;

export type LateTaskStatus = typeof LATE_TASK_STATUS[keyof typeof LATE_TASK_STATUS];

export interface ILateTasksScope {
  /** API-key requests read every team. */
  allTeams: boolean;
  /** Logged-in requests: the organization owner whose teams may be read... */
  ownerId: string | null;
  /** ...or, without an owner id, only the active team. */
  activeTeamId: string | null;
}

export interface ILateTasksQuery {
  from: string;
  to: string;
  teamMemberId?: string | null;
}

export interface ILateTaskRow {
  team_member_id: string;
  user_id: string | null;
  member_name: string;
  member_email: string;
  team_id: string;
  team_name: string;
  task_id: string;
  task_name: string;
  project_id: string;
  project_name: string;
  due_date: string | null;
  due_time: string | null;
  completed_at: Date | string | null;
  completed_date: string | null;
  days_late: number | null;
  days_overdue: number | null;
  is_completed: boolean;
}

export interface ILateTaskItem {
  task_id: string;
  task_name: string;
  project_id: string;
  project_name: string;
  due_date: string | null;
  due_time: string | null;
  completed_at: string | null;
  completed_date: string | null;
  days_late: number;
  status: LateTaskStatus;
}

export interface ILateTasksMember {
  team_member_id: string;
  user_id: string | null;
  name: string;
  email: string;
  team_id: string;
  team_name: string;
  completed_count: number;
  completed_late_count: number;
  overdue_open_count: number;
  late_tasks: ILateTaskItem[];
  overdue_tasks: ILateTaskItem[];
}

export interface ILateTasksReport {
  period: { from: string; to: string };
  generated_at: string;
  totals: { completed_count: number; completed_late_count: number; overdue_open_count: number };
  members: ILateTasksMember[];
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const isRealDate = (value: string): boolean => {
  if (!DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

/**
 * `from` / `to` (YYYY-MM-DD, inclusive). Defaults: the current month up to today (UTC). Null when a value
 * is not a date or the range is reversed.
 */
export const resolveLateTasksPeriod = (
  from: unknown,
  to: unknown,
  now: Date = new Date()
): { from: string; to: string } | null => {
  const today = now.toISOString().slice(0, 10);
  const resolvedTo = to === undefined || to === "" ? today : to;
  const resolvedFrom = from === undefined || from === "" ? `${today.slice(0, 8)}01` : from;

  if (typeof resolvedFrom !== "string" || typeof resolvedTo !== "string") return null;
  if (!isRealDate(resolvedFrom) || !isRealDate(resolvedTo)) return null;
  if (resolvedFrom > resolvedTo) return null;
  return { from: resolvedFrom, to: resolvedTo };
};

const toIso = (value: Date | string | null): string | null => {
  if (!value) return null;
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
};

/** Groups the task rows per employee (pure). */
export const buildLateTasksReport = (
  rows: ILateTaskRow[],
  period: { from: string; to: string },
  now: Date = new Date()
): ILateTasksReport => {
  const members = new Map<string, ILateTasksMember>();
  const totals = { completed_count: 0, completed_late_count: 0, overdue_open_count: 0 };

  for (const row of rows) {
    let member = members.get(row.team_member_id);
    if (!member) {
      member = {
        team_member_id: row.team_member_id,
        user_id: row.user_id,
        name: row.member_name,
        email: row.member_email,
        team_id: row.team_id,
        team_name: row.team_name,
        completed_count: 0,
        completed_late_count: 0,
        overdue_open_count: 0,
        late_tasks: [],
        overdue_tasks: [],
      };
      members.set(row.team_member_id, member);
    }

    const item = {
      task_id: row.task_id,
      task_name: row.task_name,
      project_id: row.project_id,
      project_name: row.project_name,
      due_date: row.due_date,
      due_time: row.due_time,
    };

    if (row.is_completed) {
      member.completed_count++;
      totals.completed_count++;
      const daysLate = Number(row.days_late) || 0;
      if (daysLate > 0) {
        member.completed_late_count++;
        totals.completed_late_count++;
        member.late_tasks.push({
          ...item,
          completed_at: toIso(row.completed_at),
          completed_date: row.completed_date,
          days_late: daysLate,
          status: LATE_TASK_STATUS.COMPLETED_LATE,
        });
      }
    } else {
      member.overdue_open_count++;
      totals.overdue_open_count++;
      member.overdue_tasks.push({
        ...item,
        completed_at: null,
        completed_date: null,
        days_late: Math.max(1, Number(row.days_overdue) || 0),
        status: LATE_TASK_STATUS.OVERDUE_OPEN,
      });
    }
  }

  return {
    period,
    generated_at: now.toISOString(),
    totals,
    members: [...members.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
};

const LATE_TASKS_SQL = `
  SELECT tm.id AS team_member_id,
         tm.user_id,
         COALESCE(u.name, ei.name, u.email, ei.email, 'Unnamed Member') AS member_name,
         COALESCE(u.email, ei.email, '') AS member_email,
         tm.team_id,
         tn.name AS team_name,
         t.id AS task_id,
         t.name AS task_name,
         t.project_id,
         p.name AS project_name,
         TO_CHAR(t.end_date AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS due_date,
         TO_CHAR(t.due_time, 'HH24:MI') AS due_time,
         t.completed_at,
         TO_CHAR(t.completed_at AT TIME ZONE z.timezone, 'YYYY-MM-DD') AS completed_date,
         COALESCE(t.days_late, 0) AS days_late,
         CASE
           WHEN t.completed_at IS NULL AND d.deadline IS NOT NULL
             THEN CEIL(EXTRACT(EPOCH FROM (NOW() - d.deadline)) / 86400.0)::INT
           END AS days_overdue,
         (t.completed_at IS NOT NULL) AS is_completed
  FROM team_members tm
         JOIN teams tn ON tn.id = tm.team_id
         LEFT JOIN users u ON u.id = tm.user_id
         LEFT JOIN LATERAL (SELECT name, email FROM email_invitations WHERE team_member_id = tm.id LIMIT 1) ei ON TRUE
         JOIN tasks_assignees ta ON ta.team_member_id = tm.id
         JOIN tasks t ON t.id = ta.task_id
         JOIN projects p ON p.id = t.project_id AND p.team_id = tm.team_id
         JOIN task_statuses ts ON ts.id = t.status_id
         JOIN sys_task_status_categories stc ON stc.id = ts.category_id
         CROSS JOIN LATERAL (SELECT task_deadline_timezone(t.project_id) AS timezone) z
         CROSS JOIN LATERAL (SELECT task_deadline_at(t.end_date, t.due_time, z.timezone) AS deadline) d
  WHERE ($1::BOOLEAN IS TRUE
    OR ($2::UUID IS NOT NULL AND tn.user_id = $2::UUID)
    OR ($2::UUID IS NULL AND tn.id = $3::UUID))
    AND ($6::UUID IS NULL OR tm.id = $6::UUID)
    AND t.archived IS FALSE
    AND t.deleted_at IS NULL
    AND p.deleted_at IS NULL
    AND (
      (stc.is_done IS TRUE
        AND t.completed_at IS NOT NULL
        AND (t.completed_at AT TIME ZONE z.timezone)::DATE BETWEEN $4::DATE AND $5::DATE)
      OR
      (stc.is_done IS FALSE
        AND t.completed_at IS NULL
        AND p.archived_for_team IS FALSE
        AND d.deadline IS NOT NULL
        AND d.deadline < NOW()
        AND (t.end_date AT TIME ZONE 'UTC')::DATE <= $5::DATE)
    )
  ORDER BY member_name, t.end_date NULLS LAST, t.id
`;

export async function getLateTasksReport(scope: ILateTasksScope, query: ILateTasksQuery): Promise<ILateTasksReport> {
  const result = await db.query(LATE_TASKS_SQL, [
    scope.allTeams,
    scope.ownerId,
    scope.activeTeamId,
    query.from,
    query.to,
    query.teamMemberId ?? null,
  ]);
  return buildLateTasksReport(result.rows as ILateTaskRow[], { from: query.from, to: query.to });
}
