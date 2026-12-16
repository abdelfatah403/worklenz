/**
 * Deadline reminders, automatic start date and late-completion tracking against a real, fully migrated
 * PostgreSQL database: the triggers, the SQL functions and the services run their real SQL. Skipped unless
 * TEST_DEADLINE_DATABASE_URL points at a DISPOSABLE database with every migration applied (the test seeds
 * its own team, with unique names, and leaves it behind).
 *
 *   TEST_DEADLINE_DATABASE_URL=postgres://user@host:port/db npx jest deadline-auto-start-late.integration
 */

jest.mock("../config/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Pool } = require("pg");
  const url = process.env.TEST_DEADLINE_DATABASE_URL;
  const pool = url ? new Pool({ connectionString: url, max: 4 }) : { query: jest.fn(), connect: jest.fn(), end: jest.fn() };
  return {
    __esModule: true,
    default: {
      pool,
      query: (text: string, params?: unknown[]) => pool.query(text, params),
    },
  };
});

jest.mock("../services/notifications/web-push.service", () => ({
  WebPushService: { sendToUser: jest.fn().mockResolvedValue(undefined) },
}));

jest.mock("../shared/email", () => ({
  sendEmail: jest.fn().mockResolvedValue("message-id"),
}));

import { randomUUID } from "crypto";
import { Socket } from "socket.io";

import db from "../config/db";
import { getDeadlineConfig } from "../services/deadline-notifications/deadline-rules";
import {
  getDeadlineRecipients,
  IDeadlineCandidate,
  processDeadlineNotifications,
  runDeadlineNotificationsJob,
} from "../services/deadline-notifications/deadline-notifications.service";
import { getLateTasksReport } from "../services/hr-report/late-tasks.service";
import { withAutoStartDate } from "../services/tasks/task-auto-start.service";
import { sendEmail } from "../shared/email";
import { SocketEvents } from "../socket.io/events";

const integration = process.env.TEST_DEADLINE_DATABASE_URL ? describe : describe.skip;

const suffix = randomUUID().slice(0, 8);
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> =>
  (await db.query(sql, params)).rows as T[];
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T> =>
  (await q<T>(sql, params))[0];

interface IPerson {
  userId: string;
  teamMemberId: string;
  email: string;
}

interface IWorld {
  teamId: string;
  ownerUserId: string;
  roles: Record<string, string>;
  projectId: string;
  statuses: { todo: string; doing: string; done: string; done2: string };
  member: IPerson;
  member2: IPerson;
  lead: IPerson;
  head: IPerson;
  manager: IPerson;
  projectMembers: Record<string, string>;
}

let world: IWorld;
let sortOrder = 0;

const addPerson = async (name: string, roleId: string, reportsTo: string | null = null): Promise<IPerson> => {
  const email = `${name.toLowerCase().replace(/\s/g, ".")}-${suffix}@example.test`;
  const user = await one<{ id: string }>(
    "INSERT INTO users (name, email, timezone_id) VALUES ($1, $2, (SELECT id FROM timezones WHERE name = 'UTC' LIMIT 1)) RETURNING id",
    [name, email]
  );
  const tm = await one<{ id: string }>(
    "INSERT INTO team_members (user_id, team_id, role_id, active, reports_to_member_id) VALUES ($1, $2, $3, TRUE, $4) RETURNING id",
    [user.id, world.teamId, roleId, reportsTo]
  );
  return { userId: user.id, teamMemberId: tm.id, email };
};

const addStatus = async (name: string, category: "is_todo" | "is_doing" | "is_done", sort: number) =>
  (await one<{ id: string }>(
    `INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order)
     VALUES ($1, $2, $3, (SELECT id FROM sys_task_status_categories WHERE ${category} LIMIT 1), $4) RETURNING id`,
    [name, world.projectId, world.teamId, sort]
  )).id;

const addProjectMember = async (person: IPerson, accessKey = "MEMBER") =>
  (await one<{ id: string }>(
    `INSERT INTO project_members (team_member_id, project_access_level_id, project_id, role_id)
     VALUES ($1, (SELECT id FROM project_access_levels WHERE key = $3), $2, $4) RETURNING id`,
    [person.teamMemberId, world.projectId, accessKey, world.roles.Member]
  )).id;

interface ITaskOptions {
  endDate?: string | null;
  dueTime?: string | null;
  startDate?: string | null;
  assignees?: IPerson[];
}

const addTask = async (name: string, options: ITaskOptions = {}): Promise<string> => {
  const task = await one<{ id: string }>(
    `INSERT INTO tasks (name, project_id, reporter_id, status_id, priority_id, sort_order, end_date, due_time, start_date)
     VALUES ($1, $2, $3, $4, (SELECT id FROM task_priorities LIMIT 1), $5, $6::TIMESTAMPTZ, $7::TIME, $8::TIMESTAMPTZ)
     RETURNING id`,
    [
      `${name} ${suffix}`,
      world.projectId,
      world.ownerUserId,
      world.statuses.todo,
      ++sortOrder,
      options.endDate ? `${options.endDate}T00:00:00Z` : null,
      options.dueTime ?? null,
      options.startDate ? `${options.startDate}T00:00:00Z` : null,
    ]
  );
  for (const person of options.assignees ?? []) {
    await q("INSERT INTO tasks_assignees (task_id, project_member_id, team_member_id, assigned_by) VALUES ($1, $2, $3, $4)", [
      task.id,
      world.projectMembers[person.teamMemberId],
      person.teamMemberId,
      world.ownerUserId,
    ]);
  }
  return task.id;
};

interface ITaskState {
  start_date: string | null;
  start_time: string | null;
  completed_at: Date | null;
  completed_late: boolean | null;
  days_late: number | null;
}

/** "HH:mm" as minutes since midnight. */
const minutesOf = (time: string): number => {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
};

const taskState = (taskId: string) =>
  one<ITaskState>(
    `SELECT TO_CHAR(start_date AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS start_date,
            TO_CHAR(start_time, 'HH24:MI') AS start_time, completed_at, completed_late, days_late
     FROM tasks WHERE id = $1`,
    [taskId]
  );

const setStatus = (taskId: string, statusId: string) =>
  q("SELECT handle_on_task_status_change($1, $2, $3)", [world.ownerUserId, taskId, statusId]);

const notificationsFor = (taskId: string) =>
  q<{ user_id: string; message_key: string; message_params: Record<string, string>; notification_type_key: string }>(
    "SELECT user_id, message_key, message_params, notification_type_key FROM user_notifications WHERE task_id = $1 ORDER BY created_at",
    [taskId]
  );

const sentKinds = async (taskId: string) =>
  (await q<{ kind: string }>("SELECT kind FROM task_deadline_notifications WHERE task_id = $1 ORDER BY sent_at, kind", [taskId]))
    .map(row => row.kind);

const config = getDeadlineConfig({});
const at = (iso: string) => new Date(iso);
const todayInUtc = async () => (await one<{ today: string }>("SELECT TO_CHAR(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS today")).today;

integration("deadline reminders, automatic start date and late tracking (real database)", () => {
  beforeAll(async () => {
    const registered = await one<{ result: { id: string; team_id: string } }>("SELECT register_user($1::json) AS result", [
      JSON.stringify({
        name: "Deadline Owner",
        email: `owner-deadline-${suffix}@example.test`,
        password: "x",
        team_name: `Deadline ${suffix}`,
        timezone: "UTC",
      }),
    ]);
    const teamId = registered.result.team_id;
    const roles = Object.fromEntries(
      (await q<{ name: string; id: string }>("SELECT name, id FROM roles WHERE team_id = $1", [teamId])).map(r => [r.name, r.id])
    );
    // The team's timezone is the owner's: Cairo (UTC+2 in March, no DST then).
    await q("UPDATE users SET timezone_id = (SELECT id FROM timezones WHERE name = 'Africa/Cairo' LIMIT 1) WHERE id = $1", [
      registered.result.id,
    ]);

    const project = await one<{ id: string }>(
      `INSERT INTO projects (name, key, team_id, owner_id, status_id, priority_id)
       VALUES ($1, $2, $3, $4, (SELECT id FROM sys_project_statuses LIMIT 1), (SELECT id FROM sys_project_priorities LIMIT 1))
       RETURNING id`,
      [`Deadline Project ${suffix}`, `DL${suffix.slice(0, 4).toUpperCase()}`, teamId, registered.result.id]
    );

    world = {
      teamId,
      ownerUserId: registered.result.id,
      roles,
      projectId: project.id,
    } as IWorld;

    await q("DELETE FROM task_statuses WHERE project_id = $1", [project.id]);
    world.statuses = {
      todo: await addStatus("To do", "is_todo", 0),
      doing: await addStatus("Working on it", "is_doing", 1),
      done: await addStatus("Done", "is_done", 2),
      done2: await addStatus("Approved", "is_done", 3),
    };

    world.head = await addPerson("Hana Head", roles["Team Lead"]);
    world.lead = await addPerson("Lina Lead", roles["Team Lead"], world.head.teamMemberId);
    world.member = await addPerson("Mona Member", roles.Member, world.lead.teamMemberId);
    // Reports to the person who is also the Project Manager: that person must be notified once.
    world.manager = await addPerson("Pat Manager", roles.Member);
    world.member2 = await addPerson("Sam Second", roles.Member, world.manager.teamMemberId);

    world.projectMembers = {
      [world.member.teamMemberId]: await addProjectMember(world.member),
      [world.member2.teamMemberId]: await addProjectMember(world.member2),
      [world.manager.teamMemberId]: await addProjectMember(world.manager, "PROJECT_MANAGER"),
    };

    // Email notifications: on for the lead only.
    for (const person of [world.member, world.member2, world.lead, world.head, world.manager]) {
      await q(
        `INSERT INTO notification_settings (user_id, team_id, email_notifications_enabled, popup_notifications_enabled)
         VALUES ($1, $2, $3, TRUE)
         ON CONFLICT (user_id, team_id) DO UPDATE SET email_notifications_enabled = EXCLUDED.email_notifications_enabled`,
        [person.userId, teamId, person === world.lead]
      );
    }
  });

  afterAll(async () => {
    await db.pool.end();
  });

  describe("recipients", () => {
    const candidate = (taskId: string): IDeadlineCandidate => ({
      id: taskId,
      name: "t",
      project_id: world.projectId,
      project_name: "p",
      team_id: world.teamId,
      due_date: "2030-03-12",
      due_time: null,
      timezone: "UTC",
      deadline: at("2030-03-13T00:00:00Z"),
      sent_kinds: [],
    });

    it("assignee, their Team Lead, that lead's Head and the Project Manager", async () => {
      const taskId = await addTask("Recipients", { assignees: [world.member] });
      const recipients = await getDeadlineRecipients(candidate(taskId));
      expect(Object.fromEntries(recipients.map(r => [r.userId, r.role]))).toEqual({
        [world.member.userId]: "assignee",
        [world.lead.userId]: "team_lead",
        [world.head.userId]: "head",
        [world.manager.userId]: "project_manager",
      });
      expect(recipients.find(r => r.userId === world.lead.userId)?.emailEnabled).toBe(true);
      expect(recipients.find(r => r.userId === world.member.userId)?.emailEnabled).toBe(false);
    });

    it("notifies someone holding two roles once, and an unassigned task only reaches the Project Manager", async () => {
      const shared = await addTask("Shared", { assignees: [world.member2] });
      const sharedRecipients = await getDeadlineRecipients(candidate(shared));
      // Pat is Sam's Team Lead and the Project Manager.
      expect(sharedRecipients.map(r => [r.userId, r.role]).sort()).toEqual(
        [
          [world.member2.userId, "assignee"],
          [world.manager.userId, "team_lead"],
        ].sort()
      );

      const unassigned = await addTask("Unassigned");
      expect((await getDeadlineRecipients(candidate(unassigned))).map(r => r.userId)).toEqual([world.manager.userId]);
    });

    it("skips inactive members and people who archived the project for themselves", async () => {
      const taskId = await addTask("Skips", { assignees: [world.member] });
      await q("UPDATE team_members SET active = FALSE WHERE id = $1", [world.head.teamMemberId]);
      await q("INSERT INTO archived_projects (user_id, project_id) VALUES ($1, $2)", [world.manager.userId, world.projectId]);
      try {
        const recipients = await getDeadlineRecipients(candidate(taskId));
        expect(recipients.map(r => r.userId).sort()).toEqual([world.member.userId, world.lead.userId].sort());
      } finally {
        await q("UPDATE team_members SET active = TRUE WHERE id = $1", [world.head.teamMemberId]);
        await q("DELETE FROM archived_projects WHERE user_id = $1 AND project_id = $2", [world.manager.userId, world.projectId]);
      }
    });
  });

  describe("reminders", () => {
    it("sends approaching, due today and passed once each, re-arms when the due date moves", async () => {
      // Due 12 March, no due time: deadline = end of 12 March in Cairo = 2030-03-12T22:00Z.
      const taskId = await addTask("Reminders", { endDate: "2030-03-12", assignees: [world.member] });
      (sendEmail as jest.Mock).mockClear();

      // Two days before: nothing yet.
      await processDeadlineNotifications(at("2030-03-10T12:00:00Z"), config);
      expect(await sentKinds(taskId)).toEqual([]);

      // 09:30 Cairo on the day before: "approaching", to all four people.
      await processDeadlineNotifications(at("2030-03-11T07:30:00Z"), config);
      expect(await sentKinds(taskId)).toEqual(["approaching"]);
      let rows = await notificationsFor(taskId);
      expect(rows.map(r => r.user_id).sort()).toEqual(
        [world.member.userId, world.lead.userId, world.head.userId, world.manager.userId].sort()
      );
      const forAssignee = rows.find(r => r.user_id === world.member.userId);
      const forLead = rows.find(r => r.user_id === world.lead.userId);
      expect(forAssignee?.message_key).toBe("notifications.deadlineApproaching");
      expect(forAssignee?.message_params).toEqual({
        task: `Reminders ${suffix}`,
        project: `Deadline Project ${suffix}`,
        due: "2030-03-12",
      });
      expect(forLead?.message_key).toBe("notifications.deadlineApproachingFor");
      expect(forLead?.message_params.assignee).toBe("Mona Member");
      expect(forLead?.notification_type_key).toBe("TASK_DEADLINE_APPROACHING");

      // Only the lead has email notifications on: one email, to them.
      const emailCalls = (sendEmail as jest.Mock).mock.calls.filter(([mail]) => mail.html.includes(`Reminders ${suffix}`));
      expect(emailCalls).toHaveLength(1);
      expect(emailCalls[0][0].to).toEqual([world.lead.email]);

      // Later runs in the same window send nothing more.
      await processDeadlineNotifications(at("2030-03-11T07:45:00Z"), config);
      await processDeadlineNotifications(at("2030-03-11T20:00:00Z"), config);
      expect(await notificationsFor(taskId)).toHaveLength(4);

      // Morning of the due day: "due today", once.
      await processDeadlineNotifications(at("2030-03-12T07:30:00Z"), config);
      await processDeadlineNotifications(at("2030-03-12T09:00:00Z"), config);
      expect(await sentKinds(taskId)).toEqual(["approaching", "due_today"]);
      expect(await notificationsFor(taskId)).toHaveLength(8);

      // The due date moves to 14 March: the reminders are armed again for the new deadline.
      await q("UPDATE tasks SET end_date = '2030-03-14T00:00:00Z' WHERE id = $1", [taskId]);
      await processDeadlineNotifications(at("2030-03-12T10:00:00Z"), config);
      expect(await notificationsFor(taskId)).toHaveLength(8);
      await processDeadlineNotifications(at("2030-03-13T07:30:00Z"), config);
      expect(await sentKinds(taskId)).toEqual(["approaching", "due_today", "approaching"]);
      expect(await notificationsFor(taskId)).toHaveLength(12);

      // After the deadline (14 March 22:00Z) and still open: "passed", once.
      await processDeadlineNotifications(at("2030-03-14T22:10:00Z"), config);
      await processDeadlineNotifications(at("2030-03-14T22:25:00Z"), config);
      await processDeadlineNotifications(at("2030-03-15T08:00:00Z"), config);
      rows = await notificationsFor(taskId);
      expect(rows.filter(r => r.notification_type_key === "TASK_DEADLINE_PASSED")).toHaveLength(4);
      expect(rows).toHaveLength(16);
      expect(rows.find(r => r.notification_type_key === "TASK_DEADLINE_PASSED" && r.user_id === world.head.userId)?.message_key)
        .toBe("notifications.deadlinePassedFor");
    });

    it("uses the due time when there is one (24 hours before, then passed)", async () => {
      // Due 20 March 15:00 Cairo = 13:00Z.
      const taskId = await addTask("Timed", { endDate: "2030-03-20", dueTime: "15:00", assignees: [world.member] });

      await processDeadlineNotifications(at("2030-03-19T12:50:00Z"), config);
      expect(await sentKinds(taskId)).toEqual([]);
      await processDeadlineNotifications(at("2030-03-19T13:05:00Z"), config);
      expect(await sentKinds(taskId)).toEqual(["approaching"]);
      expect((await notificationsFor(taskId))[0].message_params.due).toBe("2030-03-20 15:00");

      await processDeadlineNotifications(at("2030-03-20T13:05:00Z"), config);
      expect(await sentKinds(taskId)).toEqual(["approaching", "passed"]);
    });

    it("never notifies for done or archived tasks, archived projects, or a deadline that passed long ago", async () => {
      const done = await addTask("Done one", { endDate: "2030-04-12", assignees: [world.member] });
      await setStatus(done, world.statuses.done);
      const archived = await addTask("Archived one", { endDate: "2030-04-12", assignees: [world.member] });
      await q("UPDATE tasks SET archived = TRUE WHERE id = $1", [archived]);
      const open = await addTask("Open one", { endDate: "2030-04-12", assignees: [world.member] });

      // Long after the deadline (more than DEADLINE_PASSED_MAX_AGE_HOURS): nothing, not even for the open task.
      await processDeadlineNotifications(at("2030-04-20T08:00:00Z"), config);
      expect(await sentKinds(open)).toEqual([]);

      await q("UPDATE projects SET archived_for_team = TRUE WHERE id = $1", [world.projectId]);
      try {
        await processDeadlineNotifications(at("2030-04-12T23:00:00Z"), config);
        expect(await sentKinds(open)).toEqual([]);
      } finally {
        await q("UPDATE projects SET archived_for_team = FALSE WHERE id = $1", [world.projectId]);
      }

      await processDeadlineNotifications(at("2030-04-12T23:00:00Z"), config);
      expect(await sentKinds(open)).toEqual(["passed"]);
      expect(await sentKinds(done)).toEqual([]);
      expect(await sentKinds(archived)).toEqual([]);
    });

    it("the cron entry point takes the advisory lock and runs", async () => {
      const outcome = await runDeadlineNotificationsJob(at("2031-01-01T00:00:00Z"));
      expect(outcome).toEqual({ candidates: 0, reminders: 0, notifications: 0, emails: 0 });
    });
  });

  describe("automatic start date", () => {
    it("is set to today when a task without a start date moves to a doing status, with log and event", async () => {
      const taskId = await addTask("Auto start");
      const emit = jest.fn();
      const socket = { emit } as unknown as Socket;

      await withAutoStartDate([taskId], world.ownerUserId, () => setStatus(taskId, world.statuses.doing), socket);

      // Cairo is ahead of UTC, so "today" there is today or tomorrow in UTC.
      const state = await taskState(taskId);
      const cairoToday = (await one<{ d: string }>("SELECT TO_CHAR(NOW() AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD') AS d")).d;
      expect(state.start_date).toBe(cairoToday);

      // The start time is the time of day in the same (team) timezone, to the minute.
      const cairoNow = (await one<{ t: string }>("SELECT TO_CHAR(NOW() AT TIME ZONE 'Africa/Cairo', 'HH24:MI') AS t")).t;
      expect(state.start_time).toMatch(/^\d{2}:\d{2}$/);
      expect(Math.abs(minutesOf(state.start_time as string) - minutesOf(cairoNow))).toBeLessThanOrEqual(1);

      expect(emit).toHaveBeenCalledWith(SocketEvents.TASK_START_DATE_CHANGE.toString(), {
        id: taskId,
        start_date: cairoToday,
        start_time: state.start_time,
        parent_task: null,
        end_date: null,
      });

      const logs = await q<{ old_value: string | null; new_value: string; user_id: string }>(
        "SELECT old_value, new_value, user_id FROM task_activity_logs WHERE task_id = $1 AND attribute_type = 'start_date'",
        [taskId]
      );
      expect(logs).toEqual([{ old_value: null, new_value: cairoToday, user_id: world.ownerUserId }]);
    });

    it("is set only once: going back and starting again keeps the first start date", async () => {
      const taskId = await addTask("Once");
      await setStatus(taskId, world.statuses.doing);
      await q("UPDATE tasks SET start_date = '2029-01-05T00:00:00Z' WHERE id = $1", [taskId]);

      const emit = jest.fn();
      await setStatus(taskId, world.statuses.todo);
      await withAutoStartDate([taskId], world.ownerUserId, () => setStatus(taskId, world.statuses.doing), { emit } as unknown as Socket);

      expect((await taskState(taskId)).start_date).toBe("2029-01-05");
      expect(emit).not.toHaveBeenCalled();
    });

    it("never overwrites an existing start date, but still records the start time", async () => {
      const taskId = await addTask("Planned", { startDate: "2029-02-01" });
      const emit = jest.fn();
      await withAutoStartDate([taskId], world.ownerUserId, () => setStatus(taskId, world.statuses.doing), { emit } as unknown as Socket);

      const state = await taskState(taskId);
      expect(state.start_date).toBe("2029-02-01");
      expect(state.start_time).toMatch(/^\d{2}:\d{2}$/);
      expect(emit).toHaveBeenCalledWith(SocketEvents.TASK_START_DATE_CHANGE.toString(), {
        id: taskId,
        start_date: "2029-02-01",
        start_time: state.start_time,
        parent_task: null,
        end_date: null,
      });
      // The start date was planned, not set automatically: no activity log entry for it.
      expect(
        await q("SELECT 1 FROM task_activity_logs WHERE task_id = $1 AND attribute_type = 'start_date'", [taskId])
      ).toHaveLength(0);
    });

    it("records the start time once: starting the task again keeps the first one", async () => {
      const taskId = await addTask("Start time once");
      await setStatus(taskId, world.statuses.doing);
      await q("UPDATE tasks SET start_time = '07:15' WHERE id = $1", [taskId]);

      await setStatus(taskId, world.statuses.todo);
      await setStatus(taskId, world.statuses.doing);
      await setStatus(taskId, world.statuses.done);
      await setStatus(taskId, world.statuses.doing);

      expect((await taskState(taskId)).start_time).toBe("07:15");
    });

    it("is not set by other statuses (to do, done)", async () => {
      const taskId = await addTask("Skipped");
      await setStatus(taskId, world.statuses.done);
      await setStatus(taskId, world.statuses.todo);
      const state = await taskState(taskId);
      expect(state.start_date).toBeNull();
      expect(state.start_time).toBeNull();
    });

    it("covers every change path: bulk status, board drag and a direct update", async () => {
      const bulk = await addTask("Bulk");
      const drag = await addTask("Drag");
      const direct = await addTask("Direct");
      const emit = jest.fn();

      await withAutoStartDate([bulk], world.ownerUserId, () =>
        q("SELECT bulk_change_tasks_status($1::json, $2::uuid)", [
          JSON.stringify({ tasks: [{ id: bulk }], status_id: world.statuses.doing }),
          world.ownerUserId,
        ])
      );
      await withAutoStartDate(
        [drag],
        world.ownerUserId,
        () =>
          q("SELECT update_task_sort_orders_bulk($1::json, $2)", [
            JSON.stringify([{ task_id: drag, sort_order: 1, status_id: world.statuses.doing }]),
            "status",
          ]),
        { emit } as unknown as Socket
      );
      await q("UPDATE tasks SET status_id = $2 WHERE id = $1", [direct, world.statuses.doing]);

      for (const taskId of [bulk, drag, direct]) {
        expect((await taskState(taskId)).start_date).not.toBeNull();
      }
      expect(emit).toHaveBeenCalledTimes(1);
      expect(
        await q("SELECT 1 FROM task_activity_logs WHERE task_id = ANY($1::UUID[]) AND attribute_type = 'start_date'", [[bulk, drag]])
      ).toHaveLength(2);
    });
  });

  describe("late tracking", () => {
    it("records a late completion with the days late and clears it when the task is reopened", async () => {
      const today = await todayInUtc();
      const taskId = await addTask("Late", { endDate: "2020-01-10", assignees: [world.member] });

      await setStatus(taskId, world.statuses.done);
      let state = await taskState(taskId);
      expect(state.completed_at).not.toBeNull();
      expect(state.completed_late).toBe(true);
      expect(state.days_late).toBeGreaterThan(365);

      await setStatus(taskId, world.statuses.doing);
      state = await taskState(taskId);
      expect(state).toMatchObject({ completed_at: null, completed_late: null, days_late: null });

      // Completed again after the due date moved into the future: on time.
      await q("UPDATE tasks SET end_date = NOW() + INTERVAL '10 days' WHERE id = $1", [taskId]);
      await setStatus(taskId, world.statuses.done);
      state = await taskState(taskId);
      expect(state).toMatchObject({ completed_late: false, days_late: 0 });
      expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it("counts started days after the end of the due day (team timezone)", async () => {
      const taskId = await addTask("Days");
      await q("UPDATE tasks SET status_id = $2 WHERE id = $1", [taskId, world.statuses.done]);

      // Due 10 March (deadline 22:00Z in Cairo time); completed_at is set by hand to check the arithmetic.
      const check = async (completedAt: string) => {
        await q("UPDATE tasks SET end_date = '2030-03-10T00:00:00Z', completed_at = $2::TIMESTAMPTZ WHERE id = $1", [taskId, completedAt]);
        const state = await taskState(taskId);
        return [state.completed_late, state.days_late];
      };
      expect(await check("2030-03-10T21:59:00Z")).toEqual([false, 0]);
      expect(await check("2030-03-10T22:01:00Z")).toEqual([true, 1]);
      expect(await check("2030-03-11T21:00:00Z")).toEqual([true, 1]);
      expect(await check("2030-03-12T23:00:00Z")).toEqual([true, 3]);

      // A due time moves the deadline to that time.
      await q("UPDATE tasks SET due_time = '10:00' WHERE id = $1", [taskId]);
      expect(await check("2030-03-10T09:00:00Z")).toEqual([true, 1]);
      expect(await check("2030-03-10T07:59:00Z")).toEqual([false, 0]);

      // No due date: never late.
      await q("UPDATE tasks SET end_date = NULL WHERE id = $1", [taskId]);
      expect(await taskState(taskId)).toMatchObject({ completed_late: false, days_late: 0 });
    });

    it("keeps the completion time when moving between two done statuses", async () => {
      const taskId = await addTask("Done to done", { endDate: "2020-01-10" });
      await setStatus(taskId, world.statuses.done);
      await q("UPDATE tasks SET completed_at = '2020-01-10T10:00:00Z' WHERE id = $1", [taskId]);
      expect(await taskState(taskId)).toMatchObject({ completed_late: false, days_late: 0 });

      await setStatus(taskId, world.statuses.done2);
      const state = await taskState(taskId);
      expect(state.completed_at?.toISOString()).toBe("2020-01-10T10:00:00.000Z");
      expect(state.completed_late).toBe(false);
    });

    it("reports per employee: completed, completed late with the list, overdue still open", async () => {
      const today = await todayInUtc();
      const person = await addPerson("Rita Report", world.roles.Member);
      world.projectMembers[person.teamMemberId] = await addProjectMember(person);

      const late = await addTask("Report late", { endDate: "2020-05-01", assignees: [person] });
      const onTime = await addTask("Report on time", { endDate: "2099-01-01", assignees: [person] });
      const overdue = await addTask("Report overdue", { endDate: "2020-06-01", assignees: [person] });
      const reopened = await addTask("Report reopened", { endDate: "2099-01-01", assignees: [person] });
      await setStatus(late, world.statuses.done);
      await setStatus(onTime, world.statuses.done);
      await setStatus(reopened, world.statuses.done);
      await setStatus(reopened, world.statuses.doing);

      const tomorrow = new Date(Date.now() + 2 * 86400_000).toISOString().slice(0, 10);
      const report = await getLateTasksReport(
        { allTeams: true, ownerId: null, activeTeamId: null },
        { from: "2020-01-01", to: tomorrow, teamMemberId: person.teamMemberId }
      );

      expect(report.members).toHaveLength(1);
      const [member] = report.members;
      expect(member).toMatchObject({
        team_member_id: person.teamMemberId,
        name: "Rita Report",
        email: person.email,
        completed_count: 2,
        completed_late_count: 1,
        overdue_open_count: 1,
      });
      expect(member.late_tasks).toHaveLength(1);
      expect(member.late_tasks[0]).toMatchObject({
        task_id: late,
        project_name: `Deadline Project ${suffix}`,
        due_date: "2020-05-01",
        status: "completed_late",
      });
      expect(member.late_tasks[0].days_late).toBeGreaterThan(365);
      expect(member.late_tasks[0].completed_date?.slice(0, 4)).toBe(today.slice(0, 4));
      expect(member.overdue_tasks.map(t => [t.task_id, t.status])).toEqual([[overdue, "overdue_open"]]);

      // A logged-in owner of another organization sees nothing of this team.
      const foreign = await getLateTasksReport(
        { allTeams: false, ownerId: randomUUID(), activeTeamId: null },
        { from: "2020-01-01", to: tomorrow, teamMemberId: person.teamMemberId }
      );
      expect(foreign.members).toEqual([]);
    });
  });
});
