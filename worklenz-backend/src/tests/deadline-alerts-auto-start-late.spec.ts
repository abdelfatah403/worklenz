/**
 * Deadline reminders, automatic start date and the HR late-tasks report, without a database: the pure
 * rules, and the services against a mocked db. The same features against real PostgreSQL (triggers,
 * recipients SQL) are in __tests__/deadline-auto-start-late.integration.test.ts.
 */

jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
    pool: { connect: jest.fn() },
  },
}));

jest.mock("../services/notifications/notifications.service", () => ({
  NotificationsService: { createNotification: jest.fn().mockResolvedValue(undefined) },
}));

jest.mock("../shared/email", () => ({
  sendEmail: jest.fn().mockResolvedValue("message-id"),
}));

jest.mock("../services/activity-logs/activity-logs.service", () => ({
  insertToActivityLogs: jest.fn().mockResolvedValue(undefined),
}));

import { NextFunction } from "express";
import fs from "fs";
import path from "path";
import { Socket } from "socket.io";

import db from "../config/db";
import WorklenzReportController from "../controllers/worklenz-report-controller";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { worklenzReportApiKeyAuth } from "../middlewares/worklenz-report-api-key-middleware";
import { worklenzReportExternalApiRouter } from "../routes/apis/worklenz-report-api-router";
import { insertToActivityLogs } from "../services/activity-logs/activity-logs.service";
import {
  buildDeadlineMessage,
  DEADLINE_KINDS,
  getDeadlineConfig,
  getDueDeadlineKinds,
  IDeadlineRecipientRow,
  IDeadlineTiming,
  resolveDeadlineRecipients,
} from "../services/deadline-notifications/deadline-rules";
import {
  buildDeadlineEmail,
  processDeadlineNotifications,
} from "../services/deadline-notifications/deadline-notifications.service";
import {
  buildLateTasksReport,
  ILateTaskRow,
  resolveLateTasksPeriod,
} from "../services/hr-report/late-tasks.service";
import { NotificationsService } from "../services/notifications/notifications.service";
import { withAutoStartDate } from "../services/tasks/task-auto-start.service";
import { sendEmail } from "../shared/email";
import { SocketEvents } from "../socket.io/events";

const query = db.query as jest.Mock;
const createNotification = NotificationsService.createNotification as jest.Mock;
const config = getDeadlineConfig({});
const at = (iso: string) => new Date(iso);

beforeEach(() => {
  query.mockReset();
  createNotification.mockClear();
  (sendEmail as jest.Mock).mockClear();
  (insertToActivityLogs as jest.Mock).mockClear();
});

describe("deadline configuration", () => {
  it("has safe defaults and ignores invalid values", () => {
    expect(config).toEqual({
      enabled: true,
      cron: "*/15 * * * *",
      leadHours: 24,
      reminderHour: 9,
      passedMaxAgeHours: 48,
      emailEnabled: true,
    });
    expect(
      getDeadlineConfig({
        DEADLINE_NOTIFICATIONS_ENABLED: "false",
        DEADLINE_NOTIFICATIONS_CRON: "*/30 * * * *",
        DEADLINE_APPROACHING_LEAD_HOURS: "48",
        DEADLINE_REMINDER_HOUR: "25",
        DEADLINE_PASSED_MAX_AGE_HOURS: "abc",
        DEADLINE_NOTIFICATIONS_EMAIL_ENABLED: "false",
      })
    ).toEqual({
      enabled: false,
      cron: "*/30 * * * *",
      leadHours: 48,
      reminderHour: 9,
      passedMaxAgeHours: 48,
      emailEnabled: false,
    });
  });
});

describe("which reminder is due", () => {
  // Due 12 March 2030, no due time, team in Cairo (UTC+2): deadline = 12 March 24:00 Cairo.
  const dateOnly: IDeadlineTiming = {
    deadline: at("2030-03-12T22:00:00Z"),
    dueDate: "2030-03-12",
    hasDueTime: false,
    timezone: "Africa/Cairo",
  };
  const kinds = (timing: IDeadlineTiming, iso: string, cfg = config) => getDueDeadlineKinds(timing, at(iso), cfg);

  it("date-only: the morning of the day before, the morning of the due day, then passed", () => {
    expect(kinds(dateOnly, "2030-03-10T12:00:00Z")).toEqual([]);
    expect(kinds(dateOnly, "2030-03-11T06:59:00Z")).toEqual([]); // 08:59 Cairo
    expect(kinds(dateOnly, "2030-03-11T07:00:00Z")).toEqual([DEADLINE_KINDS.APPROACHING]); // 09:00 Cairo
    expect(kinds(dateOnly, "2030-03-12T06:59:00Z")).toEqual([DEADLINE_KINDS.APPROACHING]);
    expect(kinds(dateOnly, "2030-03-12T07:00:00Z")).toEqual([DEADLINE_KINDS.DUE_TODAY]);
    expect(kinds(dateOnly, "2030-03-12T21:59:00Z")).toEqual([DEADLINE_KINDS.DUE_TODAY]);
    expect(kinds(dateOnly, "2030-03-12T22:00:00Z")).toEqual([DEADLINE_KINDS.PASSED]);
  });

  it("passed is only announced while the deadline is recent", () => {
    expect(kinds(dateOnly, "2030-03-14T21:59:00Z")).toEqual([DEADLINE_KINDS.PASSED]);
    expect(kinds(dateOnly, "2030-03-14T22:00:00Z")).toEqual([]);
  });

  it("with a due time: lead hours before the exact time", () => {
    const timed: IDeadlineTiming = {
      deadline: at("2030-03-20T13:00:00Z"), // 15:00 Cairo
      dueDate: "2030-03-20",
      hasDueTime: true,
      timezone: "Africa/Cairo",
    };
    expect(kinds(timed, "2030-03-19T12:59:00Z")).toEqual([]);
    expect(kinds(timed, "2030-03-19T13:00:00Z")).toEqual([DEADLINE_KINDS.APPROACHING]);
    expect(kinds(timed, "2030-03-20T07:00:00Z")).toEqual([DEADLINE_KINDS.DUE_TODAY]);
    expect(kinds(timed, "2030-03-20T13:00:00Z")).toEqual([DEADLINE_KINDS.PASSED]);

    // Due before the morning reminder hour: there is no "due today", only approaching and passed.
    const early: IDeadlineTiming = { ...timed, deadline: at("2030-03-20T05:00:00Z") };
    expect(kinds(early, "2030-03-20T04:00:00Z")).toEqual([DEADLINE_KINDS.APPROACHING]);
  });

  it("honours a longer lead time and falls back to UTC for an unknown timezone", () => {
    const twoDays = { ...config, leadHours: 48 };
    expect(kinds(dateOnly, "2030-03-10T07:00:00Z", twoDays)).toEqual([DEADLINE_KINDS.APPROACHING]);
    expect(kinds(dateOnly, "2030-03-10T06:00:00Z", twoDays)).toEqual([]);

    const unknownZone: IDeadlineTiming = { ...dateOnly, deadline: at("2030-03-13T00:00:00Z"), timezone: "Nope/Zone" };
    expect(kinds(unknownZone, "2030-03-11T08:59:00Z")).toEqual([]);
    expect(kinds(unknownZone, "2030-03-11T09:00:00Z")).toEqual([DEADLINE_KINDS.APPROACHING]);
  });
});

describe("recipients", () => {
  const row = (role: IDeadlineRecipientRow["role"], userId: string | null, extra: Partial<IDeadlineRecipientRow> = {}) => ({
    role,
    user_id: userId,
    team_member_id: `tm-${userId}`,
    email: userId ? `${userId}@example.test` : null,
    email_notifications_enabled: true,
    ...extra,
  });

  it("assignee, Team Lead, Head and Project Manager, one entry per person", () => {
    const recipients = resolveDeadlineRecipients([
      row("project_manager", "pm"),
      row("head", "head"),
      row("team_lead", "lead"),
      row("assignee", "emp"),
    ]);
    expect(recipients.map(r => [r.userId, r.role])).toEqual([
      ["emp", "assignee"],
      ["lead", "team_lead"],
      ["head", "head"],
      ["pm", "project_manager"],
    ]);
  });

  it("de-duplicates across roles, keeping the role closest to the task", () => {
    const recipients = resolveDeadlineRecipients([
      row("project_manager", "lead"), // the Team Lead is also the Project Manager
      row("team_lead", "lead"),
      row("head", "emp2"), // an assignee is also someone's Head
      row("assignee", "emp"),
      row("assignee", "emp2"),
      row("team_lead", "lead"), // the lead of both assignees
    ]);
    expect(recipients.map(r => [r.userId, r.role])).toEqual([
      ["emp", "assignee"],
      ["emp2", "assignee"],
      ["lead", "team_lead"],
    ]);
  });

  it("skips members without a user account and reads the email setting strictly", () => {
    const recipients = resolveDeadlineRecipients([
      row("assignee", null),
      row("team_lead", "lead", { email_notifications_enabled: null }),
      row("head", "head", { email_notifications_enabled: false }),
    ]);
    expect(recipients).toEqual([
      { userId: "lead", role: "team_lead", email: "lead@example.test", emailEnabled: false },
      { userId: "head", role: "head", email: "head@example.test", emailEnabled: false },
    ]);
  });
});

describe("message", () => {
  const base = { task: "Render", project: "The Vie", due: "2030-03-12", assignees: "Mona" };

  it("assignees get the plain text, everyone else also sees the assignee", () => {
    const own = buildDeadlineMessage({ ...base, kind: DEADLINE_KINDS.APPROACHING, isAssignee: true });
    expect(own).toEqual({
      message: "Deadline approaching: <b>Render</b> in <b>The Vie</b> is due on <b>2030-03-12</b>",
      messageKey: "notifications.deadlineApproaching",
      messageParams: { task: "Render", project: "The Vie", due: "2030-03-12" },
      notificationTypeKey: "TASK_DEADLINE_APPROACHING",
    });

    const lead = buildDeadlineMessage({ ...base, kind: DEADLINE_KINDS.PASSED, isAssignee: false });
    expect(lead.messageKey).toBe("notifications.deadlinePassedFor");
    expect(lead.messageParams.assignee).toBe("Mona");
    expect(lead.message).toBe(
      "Deadline passed: <b>Render</b> in <b>The Vie</b> was due on <b>2030-03-12</b> and is not done (assigned to <b>Mona</b>)"
    );
    expect(lead.notificationTypeKey).toBe("TASK_DEADLINE_PASSED");
  });

  it("an unassigned task has no assignee part", () => {
    const pm = buildDeadlineMessage({ ...base, assignees: "", kind: DEADLINE_KINDS.DUE_TODAY, isAssignee: false });
    expect(pm.messageKey).toBe("notifications.deadlineDueToday");
    expect(pm.messageParams).not.toHaveProperty("assignee");
  });

  it("every message key exists in the frontend and backend English locale files", () => {
    const readJson = (file: string): Record<string, unknown> | null =>
      fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>) : null;
    // The frontend folder is absent in backend-only checkouts (Docker build context).
    const frontend = readJson(path.join(__dirname, "../../../worklenz-frontend/public/locales/en/notifications.json"));
    const backend = readJson(path.join(__dirname, "../public/locales/en/notifications.json"));
    expect(backend).not.toBeNull();
    for (const kind of Object.values(DEADLINE_KINDS)) {
      for (const isAssignee of [true, false]) {
        const key = buildDeadlineMessage({ ...base, kind, isAssignee }).messageKey.replace("notifications.", "");
        if (frontend) expect(typeof frontend[key]).toBe("string");
        expect(typeof backend?.[key]).toBe("string");
      }
    }
  });

  it("one email per person lists every task, most urgent kind in the subject", () => {
    const email = buildDeadlineEmail([
      { kind: DEADLINE_KINDS.APPROACHING, html: "<b>A</b>", url: "https://x.test/worklenz/projects/p?task=a" },
      { kind: DEADLINE_KINDS.PASSED, html: "<b>B</b>", url: "https://x.test/worklenz/projects/p?task=b" },
    ]);
    expect(email.subject).toBe("Task deadlines passed on Worklenz");
    expect(email.html).toContain("<b>A</b>");
    expect(email.html).toContain("https://x.test/worklenz/projects/p?task=b");
  });
});

describe("processDeadlineNotifications (mocked database)", () => {
  interface IClaim {
    taskId: string;
    kind: string;
    dueAt: string;
  }

  /** A tiny database: one task, the claims table and four recipients. */
  const createWorld = (endDate: string, deadline: string) => {
    const state = { dueDate: endDate, deadline, claims: [] as IClaim[], done: false };

    query.mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (sql.includes("FROM tasks t") && sql.includes("task_deadline_at")) {
        if (state.done) return { rows: [] };
        return {
          rows: [
            {
              id: "task-1",
              name: "Render <script>",
              project_id: "project-1",
              project_name: "The Vie",
              team_id: "team-1",
              due_date: state.dueDate,
              due_time: null,
              timezone: "UTC",
              deadline: new Date(state.deadline),
              sent_kinds: state.claims
                .filter(c => c.dueAt === new Date(state.deadline).toISOString())
                .map(c => c.kind),
            },
          ],
        };
      }
      if (sql.includes("INSERT INTO task_deadline_notifications")) {
        const [taskId, kind, dueAt] = params as string[];
        if (state.claims.some(c => c.taskId === taskId && c.kind === kind && c.dueAt === dueAt)) return { rows: [] };
        state.claims.push({ taskId, kind, dueAt });
        return { rows: [{ id: `claim-${state.claims.length}` }] };
      }
      if (sql.includes("WITH assignees AS")) {
        return {
          rows: [
            { role: "assignee", team_member_id: "tm-emp", user_id: "emp", email: "emp@example.test", email_notifications_enabled: true },
            { role: "team_lead", team_member_id: "tm-lead", user_id: "lead", email: "lead@example.test", email_notifications_enabled: false },
            { role: "head", team_member_id: "tm-head", user_id: "head", email: "head@example.test", email_notifications_enabled: null },
            { role: "project_manager", team_member_id: "tm-lead", user_id: "lead", email: "lead@example.test", email_notifications_enabled: false },
            { role: "project_manager", team_member_id: "tm-pm", user_id: "pm", email: "pm@example.test", email_notifications_enabled: true },
          ],
        };
      }
      if (sql.includes("STRING_AGG")) return { rows: [{ names: "Mona" }] };
      return { rows: [] };
    });

    return state;
  };

  it("notifies each person once and never sends the same reminder twice", async () => {
    const state = createWorld("2030-03-12", "2030-03-13T00:00:00Z");

    const first = await processDeadlineNotifications(at("2030-03-11T09:00:00Z"), config);
    expect(first).toEqual({ candidates: 1, reminders: 1, notifications: 4, emails: 2 });
    expect(createNotification.mock.calls.map(([request]) => request.userId).sort()).toEqual(["emp", "head", "lead", "pm"]);
    expect(createNotification.mock.calls[0][0]).toMatchObject({
      teamId: "team-1",
      taskId: "task-1",
      projectId: "project-1",
      messageKey: "notifications.deadlineApproaching",
      notificationTypeKey: "TASK_DEADLINE_APPROACHING",
    });
    // Names are sanitized before they reach the notification text.
    expect(createNotification.mock.calls[0][0].message).not.toContain("<script>");
    // Email only for people whose email notifications are on.
    expect((sendEmail as jest.Mock).mock.calls.map(([mail]) => mail.to[0]).sort()).toEqual(["emp@example.test", "pm@example.test"]);

    createNotification.mockClear();
    const second = await processDeadlineNotifications(at("2030-03-11T09:15:00Z"), config);
    expect(second.reminders).toBe(0);
    expect(createNotification).not.toHaveBeenCalled();
    expect(state.claims).toHaveLength(1);
  });

  it("does not send when another instance already claimed the reminder", async () => {
    createWorld("2030-03-12", "2030-03-13T00:00:00Z");
    const original = query.getMockImplementation() as (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>;
    query.mockImplementation(async (sql: string, params?: unknown[]) =>
      sql.includes("INSERT INTO task_deadline_notifications") ? { rows: [] } : original(sql, params)
    );

    const outcome = await processDeadlineNotifications(at("2030-03-11T09:00:00Z"), config);
    expect(outcome.reminders).toBe(0);
    expect(createNotification).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("goes approaching -> due today -> passed, and re-arms when the due date changes", async () => {
    const state = createWorld("2030-03-12", "2030-03-13T00:00:00Z");

    await processDeadlineNotifications(at("2030-03-11T09:00:00Z"), config);
    await processDeadlineNotifications(at("2030-03-12T09:00:00Z"), config);
    await processDeadlineNotifications(at("2030-03-12T15:00:00Z"), config);
    expect(state.claims.map(c => c.kind)).toEqual(["approaching", "due_today"]);

    // The due date moves two days: both reminders are sent again for the new deadline.
    state.dueDate = "2030-03-14";
    state.deadline = "2030-03-15T00:00:00Z";
    await processDeadlineNotifications(at("2030-03-12T16:00:00Z"), config);
    expect(state.claims).toHaveLength(2);
    await processDeadlineNotifications(at("2030-03-13T09:00:00Z"), config);
    await processDeadlineNotifications(at("2030-03-14T09:00:00Z"), config);
    expect(state.claims.map(c => `${c.kind}@${c.dueAt.slice(0, 10)}`)).toEqual([
      "approaching@2030-03-13",
      "due_today@2030-03-13",
      "approaching@2030-03-15",
      "due_today@2030-03-15",
    ]);

    createNotification.mockClear();
    await processDeadlineNotifications(at("2030-03-15T00:05:00Z"), config);
    await processDeadlineNotifications(at("2030-03-15T00:20:00Z"), config);
    expect(state.claims.filter(c => c.kind === "passed")).toHaveLength(1);
    expect(createNotification).toHaveBeenCalledTimes(4);
    expect(createNotification.mock.calls[0][0].notificationTypeKey).toBe("TASK_DEADLINE_PASSED");
  });

  it("sends nothing once the task is done (it is no longer a candidate)", async () => {
    const state = createWorld("2030-03-12", "2030-03-13T00:00:00Z");
    state.done = true;
    const outcome = await processDeadlineNotifications(at("2030-03-13T00:05:00Z"), config);
    expect(outcome).toEqual({ candidates: 0, reminders: 0, notifications: 0, emails: 0 });
  });

  it("keeps email off when DEADLINE_NOTIFICATIONS_EMAIL_ENABLED=false", async () => {
    createWorld("2030-03-12", "2030-03-13T00:00:00Z");
    await processDeadlineNotifications(at("2030-03-11T09:00:00Z"), { ...config, emailEnabled: false });
    expect(createNotification).toHaveBeenCalledTimes(4);
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("automatic start date and start time bookkeeping (mocked database)", () => {
  interface ITaskStart {
    date: string | null;
    time: string | null;
  }

  /** `before`: start date and time before the change; the change itself sets what the trigger sets. */
  const createTasks = (before: Record<string, ITaskStart>) => {
    const tasks = { ...before };
    query.mockImplementation(async (sql: string, params: unknown[] = []) => {
      const ids = (params[0] as string[]) ?? [];
      if (sql.includes("no_start_date")) {
        return {
          rows: ids
            .filter(id => tasks[id] && (tasks[id].date === null || tasks[id].time === null))
            .map(id => ({ id, no_start_date: tasks[id].date === null, no_start_time: tasks[id].time === null })),
        };
      }
      if (sql.includes("start_date IS NOT NULL OR start_time IS NOT NULL")) {
        return {
          rows: ids
            .filter(id => tasks[id] && (tasks[id].date !== null || tasks[id].time !== null))
            .map(id => ({
              id,
              parent_task_id: null,
              start_date: tasks[id].date,
              start_time: tasks[id].time,
              end_date: null,
            })),
        };
      }
      return { rows: [] };
    });
    return tasks;
  };

  it("logs and emits the start date and start time the status change just set", async () => {
    const tasks = createTasks({ a: { date: null, time: null } });
    const emit = jest.fn();

    const outcome = await withAutoStartDate(
      ["a"],
      "user-1",
      async () => {
        tasks.a = { date: "2030-03-11", time: "09:30" }; // what the database trigger does
        return "changed";
      },
      { emit } as unknown as Socket
    );

    expect(outcome).toBe("changed");
    expect(insertToActivityLogs).toHaveBeenCalledWith({
      task_id: "a",
      user_id: "user-1",
      attribute_type: "start_date",
      log_type: "update",
      old_value: null,
      new_value: "2030-03-11",
    });
    expect(emit).toHaveBeenCalledWith(SocketEvents.TASK_START_DATE_CHANGE.toString(), {
      id: "a",
      start_date: "2030-03-11",
      start_time: "09:30",
      parent_task: null,
      end_date: null,
    });
  });

  it("announces a new start time without logging a start date when the task already had a planned one", async () => {
    const tasks = createTasks({ planned: { date: "2030-03-20", time: null } });
    const emit = jest.fn();

    await withAutoStartDate(["planned"], "user-1", async () => {
      tasks.planned = { date: "2030-03-20", time: "14:05" };
    }, { emit } as unknown as Socket);

    expect(insertToActivityLogs).not.toHaveBeenCalled();
    expect(emit).toHaveBeenCalledWith(SocketEvents.TASK_START_DATE_CHANGE.toString(), {
      id: "planned",
      start_date: "2030-03-20",
      start_time: "14:05",
      parent_task: null,
      end_date: null,
    });
  });

  it("does nothing for a task that was already started or did not get a start", async () => {
    const tasks = createTasks({
      started: { date: "2030-01-01", time: "08:00" },
      todo: { date: null, time: null },
    });
    const emit = jest.fn();

    await withAutoStartDate(["started", "todo", undefined, null], "user-1", async () => {
      tasks.started = { date: "2030-01-01", time: "08:00" };
    }, { emit } as unknown as Socket);

    expect(insertToActivityLogs).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });

  it("handles several tasks (bulk) and works without a socket or a user", async () => {
    const tasks = createTasks({
      a: { date: null, time: null },
      b: { date: null, time: null },
      c: { date: "2030-01-01", time: "08:00" },
    });
    await withAutoStartDate(["a", "b", "c", "a"], "user-1", async () => {
      tasks.a = { date: "2030-03-11", time: "09:30" };
      tasks.b = { date: "2030-03-11", time: "09:30" };
    });
    expect((insertToActivityLogs as jest.Mock).mock.calls.map(([log]) => log.task_id).sort()).toEqual(["a", "b"]);

    (insertToActivityLogs as jest.Mock).mockClear();
    const again = createTasks({ d: { date: null, time: null } });
    await withAutoStartDate(["d"], null, async () => {
      again.d = { date: "2030-03-11", time: "09:30" };
    });
    expect(insertToActivityLogs).not.toHaveBeenCalled();
  });

  it("never fails the status change when the bookkeeping fails, and lets its own error through", async () => {
    query.mockRejectedValue(new Error("db down"));
    await expect(withAutoStartDate(["a"], "user-1", async () => "ok")).resolves.toBe("ok");
    await expect(
      withAutoStartDate(["a"], "user-1", async () => {
        throw new Error("status change failed");
      })
    ).rejects.toThrow("status change failed");
  });
});

describe("HR late-tasks report", () => {
  const row = (extra: Partial<ILateTaskRow>): ILateTaskRow => ({
    team_member_id: "tm-1",
    user_id: "user-1",
    member_name: "Mona",
    member_email: "mona@example.test",
    team_id: "team-1",
    team_name: "VOOM",
    task_id: "task",
    task_name: "Task",
    project_id: "project-1",
    project_name: "The Vie",
    due_date: "2030-03-10",
    due_time: null,
    completed_at: null,
    completed_date: null,
    days_late: null,
    days_overdue: null,
    is_completed: false,
    ...extra,
  });

  it("counts completed, completed late (with the list) and overdue still open per employee", () => {
    const report = buildLateTasksReport(
      [
        row({ task_id: "on-time", is_completed: true, completed_at: "2030-03-09T10:00:00Z", completed_date: "2030-03-09", days_late: 0 }),
        row({ task_id: "late", is_completed: true, completed_at: new Date("2030-03-13T10:00:00Z"), completed_date: "2030-03-13", days_late: 3 }),
        row({ task_id: "open", days_overdue: 5 }),
        row({ team_member_id: "tm-2", member_name: "Adam", task_id: "open-2", days_overdue: 0 }),
      ],
      { from: "2030-03-01", to: "2030-03-31" },
      at("2030-03-31T00:00:00Z")
    );

    expect(report.period).toEqual({ from: "2030-03-01", to: "2030-03-31" });
    expect(report.totals).toEqual({ completed_count: 2, completed_late_count: 1, overdue_open_count: 2 });
    expect(report.members.map(m => m.name)).toEqual(["Adam", "Mona"]);

    const mona = report.members[1];
    expect(mona).toMatchObject({ completed_count: 2, completed_late_count: 1, overdue_open_count: 1 });
    expect(mona.late_tasks).toEqual([
      {
        task_id: "late",
        task_name: "Task",
        project_id: "project-1",
        project_name: "The Vie",
        due_date: "2030-03-10",
        due_time: null,
        completed_at: "2030-03-13T10:00:00.000Z",
        completed_date: "2030-03-13",
        days_late: 3,
        status: "completed_late",
      },
    ]);
    expect(mona.overdue_tasks[0]).toMatchObject({ task_id: "open", days_late: 5, status: "overdue_open", completed_at: null });
    // Overdue by less than a day still counts as one day.
    expect(report.members[0].overdue_tasks[0].days_late).toBe(1);
  });

  it("a reopened task is not completed: it only shows up if it is overdue", () => {
    const report = buildLateTasksReport([row({ task_id: "reopened", days_overdue: 2 })], { from: "2030-03-01", to: "2030-03-31" });
    expect(report.members[0]).toMatchObject({ completed_count: 0, completed_late_count: 0, overdue_open_count: 1 });
  });

  it("validates the period", () => {
    const now = at("2030-03-17T10:00:00Z");
    expect(resolveLateTasksPeriod(undefined, undefined, now)).toEqual({ from: "2030-03-01", to: "2030-03-17" });
    expect(resolveLateTasksPeriod("2030-02-01", "2030-02-28", now)).toEqual({ from: "2030-02-01", to: "2030-02-28" });
    expect(resolveLateTasksPeriod("2030-02-30", "2030-03-01", now)).toBeNull();
    expect(resolveLateTasksPeriod("2030-03-02", "2030-03-01", now)).toBeNull();
    expect(resolveLateTasksPeriod("1 OR 1=1", undefined, now)).toBeNull();
    expect(resolveLateTasksPeriod(["2030-03-01"], undefined, now)).toBeNull();
  });
});

describe("late-tasks endpoint authentication", () => {
  const originalKey = process.env.WORKLENZ_REPORT_API_KEY;
  afterEach(() => {
    if (originalKey === undefined) delete process.env.WORKLENZ_REPORT_API_KEY;
    else process.env.WORKLENZ_REPORT_API_KEY = originalKey;
  });

  const createResponse = () => {
    const res = { statusCode: 200, body: undefined as unknown } as { statusCode: number; body: unknown } & Record<string, unknown>;
    res.status = jest.fn((code: number) => {
      res.statusCode = code;
      return res;
    });
    res.send = jest.fn((body: unknown) => {
      res.body = body;
      return res;
    });
    return res as unknown as IWorkLenzResponse & { statusCode: number; body: { done: boolean; body: unknown; message: string } };
  };

  const authenticate = (headers: Record<string, string>) => {
    const req = { headers } as unknown as IWorkLenzRequest;
    const res = createResponse();
    const next = jest.fn() as unknown as NextFunction;
    worklenzReportApiKeyAuth(req, res, next);
    return { req, res, next: next as unknown as jest.Mock };
  };

  it("is registered on the HR router behind the API-key middleware", () => {
    const stack = (worklenzReportExternalApiRouter as unknown as {
      stack: Array<{ handle: unknown; route?: { path: string; methods: Record<string, boolean> } }>;
    }).stack;
    const authIndex = stack.findIndex(layer => layer.handle === worklenzReportApiKeyAuth);
    const routeIndex = stack.findIndex(layer => layer.route?.path === "/late-tasks");
    expect(authIndex).toBeGreaterThanOrEqual(0);
    expect(routeIndex).toBeGreaterThan(authIndex);
    expect(stack[routeIndex].route?.methods).toEqual({ get: true });
  });

  it("is disabled without a configured key and rejects a missing or wrong key", () => {
    delete process.env.WORKLENZ_REPORT_API_KEY;
    expect(authenticate({ "x-api-key": "anything" }).res.statusCode).toBe(503);

    process.env.WORKLENZ_REPORT_API_KEY = "secret-key";
    const missing = authenticate({});
    expect(missing.res.statusCode).toBe(401);
    expect(missing.next).not.toHaveBeenCalled();
    const wrong = authenticate({ "x-api-key": "secret-kez" });
    expect(wrong.res.statusCode).toBe(401);
    expect(wrong.next).not.toHaveBeenCalled();
  });

  it("with the right key reads every team; rows come back grouped per employee", async () => {
    process.env.WORKLENZ_REPORT_API_KEY = "secret-key";
    const { req, res, next } = authenticate({ "x-api-key": "secret-key" });
    expect(next).toHaveBeenCalledTimes(1);
    expect(req.reportScope).toEqual({ allTeams: true });

    query.mockResolvedValue({ rows: [] });
    req.query = { from: "2030-03-01", to: "2030-03-31" };
    await WorklenzReportController.getLateTasks(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.body).toMatchObject({ period: { from: "2030-03-01", to: "2030-03-31" }, members: [] });
    // allTeams = true, no owner / team restriction, no member filter.
    expect(query.mock.calls[0][1]).toEqual([true, null, null, "2030-03-01", "2030-03-31", null]);
  });

  it("a logged-in request stays inside its own organization, and an anonymous one is refused", async () => {
    query.mockResolvedValue({ rows: [] });
    const memberId = "0b0a0c38-5d0c-4e0e-9a55-2f0b0f3f3a11";
    const req = {
      headers: {},
      query: { team_member_id: memberId },
      user: { id: "user-1", owner_id: "owner-1", team_id: "team-1" },
    } as unknown as IWorkLenzRequest;
    const res = createResponse();
    await WorklenzReportController.getLateTasks(req, res);
    expect(res.statusCode).toBe(200);
    expect(query.mock.calls[0][1].slice(0, 3)).toEqual([false, "owner-1", "team-1"]);
    expect(query.mock.calls[0][1][5]).toBe(memberId);

    const anonymous = createResponse();
    await WorklenzReportController.getLateTasks({ headers: {}, query: {} } as unknown as IWorkLenzRequest, anonymous);
    expect(anonymous.statusCode).toBe(401);
  });

  it("rejects invalid input", async () => {
    const call = async (queryParams: Record<string, unknown>) => {
      const res = createResponse();
      await WorklenzReportController.getLateTasks(
        { headers: {}, query: queryParams, reportScope: { allTeams: true } } as unknown as IWorkLenzRequest,
        res
      );
      return res.statusCode;
    };
    expect(await call({ from: "2030-13-01" })).toBe(400);
    expect(await call({ from: "2030-03-02", to: "2030-03-01" })).toBe(400);
    expect(await call({ team_member_id: "not-a-uuid" })).toBe(400);
    expect(query).not.toHaveBeenCalled();
  });
});
