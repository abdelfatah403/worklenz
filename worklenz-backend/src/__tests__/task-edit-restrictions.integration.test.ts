/**
 * Member task-field restrictions, the subtasks-done gate and the approval gate against a real, fully
 * migrated PostgreSQL database: the guards run their real SQL, and the socket handlers / HTTP guards are
 * called the way the app calls them. Skipped unless TEST_PERMS_DATABASE_URL points at a DISPOSABLE database
 * with every migration applied (the test seeds its own team, with unique names, and leaves it behind).
 *
 *   TEST_PERMS_DATABASE_URL=postgres://user@host:port/db npx jest task-edit-restrictions.integration
 */

jest.mock("../config/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Pool } = require("pg");
  const url = process.env.TEST_PERMS_DATABASE_URL;
  const pool = url ? new Pool({ connectionString: url, max: 4 }) : { query: jest.fn(), connect: jest.fn(), end: jest.fn() };
  return {
    __esModule: true,
    default: {
      pool,
      connect: () => pool.connect(),
      query: (text: string, params?: unknown[]) => pool.query(text, params),
    },
  };
});

// Access to the task itself is covered by its own suites; here every caller reaches the task, so the
// only thing that can stop a change is the guard under test.
jest.mock("../socket.io/authorization", () => ({
  verifyNonGuestTaskAccessSocket: jest.fn().mockResolvedValue(true),
  verifyNonGuestProjectAccessSocket: jest.fn().mockResolvedValue(true),
  verifyTaskAccessSocket: jest.fn().mockResolvedValue(true),
  logUnauthorizedSocketAccess: jest.fn(),
}));
jest.mock("../shared/assignee-task-scope", () => ({
  canUserEditTask: jest.fn().mockResolvedValue(true),
  canUserAccessTaskDetail: jest.fn().mockResolvedValue(true),
  isAssigneeScopeEditRestrictedForTask: jest.fn().mockResolvedValue(false),
  emitToTaskVisibleProjectMembers: jest.fn().mockResolvedValue(undefined),
}));
jest.mock("../services/external-notifications.service", () => ({
  ExternalNotificationsService: { sendExternalNotifications: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock("../services/notifications/notifications.service", () => ({
  NotificationsService: { createNotification: jest.fn(), createTaskUpdate: jest.fn() },
}));
jest.mock("../services/notifications/web-push.service", () => ({
  WebPushService: { sendToUser: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock("../shared/email", () => ({ sendEmail: jest.fn().mockResolvedValue("message-id") }));

import { randomUUID } from "crypto";
import { Server, Socket } from "socket.io";

import db from "../config/db";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import {
  bulkTaskIds,
  denyBlockedCompletion,
  denyRestrictedTaskField,
  guardTaskCreation,
  guardTaskDuplicate,
  guardTaskGroupChange,
  guardTaskUpdate,
  paramTaskId,
} from "../middlewares/task-edit-restrictions";
import { getTaskApproval, setTaskApproval } from "../services/tasks/task-approval.service";
import {
  getDoneBlocker,
  getDoneBlockers,
  getRestrictionMessage,
  getTaskApprovalRights,
  getTaskFieldPermissionFlags,
  isMemberFieldEditRestricted,
  isMemberFieldEditRestrictedForTask,
  RESTRICTED_TASK_FIELDS,
  RestrictedTaskField,
  TASK_RESTRICTION_CODES,
} from "../shared/task-edit-restrictions";
import { on_create_label } from "../socket.io/commands/on-create-label";
import { on_gannt_drag_change } from "../socket.io/commands/on_gannt_drag_change";
import { on_quick_assign_or_remove } from "../socket.io/commands/on-quick-assign-or-remove";
import { on_task_due_time_change } from "../socket.io/commands/on-task-due-time-change";
import { on_task_end_date_change } from "../socket.io/commands/on-task-end-date-change";
import { on_task_label_change } from "../socket.io/commands/on-task-labels-change";
import { on_task_phase_change } from "../socket.io/commands/on-task-phase-change";
import { on_task_priority_change } from "../socket.io/commands/on-task-priority-change";
import { on_task_sort_order_change } from "../socket.io/commands/on-task-sort-order-change";
import { on_task_start_date_change } from "../socket.io/commands/on-task-start-date-change";
import { on_task_status_change } from "../socket.io/commands/on-task-status-change";
import { SocketEvents } from "../socket.io/events";

const integration = process.env.TEST_PERMS_DATABASE_URL ? describe : describe.skip;

const suffix = randomUUID().slice(0, 8);
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> =>
  (await db.query(sql, params)).rows as T[];
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T> =>
  (await q<T>(sql, params))[0];

interface IPerson {
  userId: string;
  teamMemberId: string;
}

type RoleKey = "owner" | "admin" | "head" | "lead" | "otherLead" | "manager" | "member" | "member2" | "phaseOnly" | "guest";

interface IWorld {
  teamId: string;
  ownerUserId: string;
  roles: Record<string, string>;
  projectId: string;
  statuses: { todo: string; doing: string; done: string; done2: string };
  priorities: { low: string; high: string };
  phases: { design: string; build: string };
  labelId: string;
  people: Record<RoleKey, IPerson>;
  projectMembers: Record<string, string>;
}

let world: IWorld;
let sortOrder = 0;
const io = {} as Server;

const addPerson = async (
  name: string,
  roleId: string,
  reportsTo: string | null = null,
  options: { guest?: boolean; jobTitle?: string } = {}
): Promise<IPerson> => {
  const email = `${name.toLowerCase().replace(/\s/g, ".")}-${suffix}@example.test`;
  const user = await one<{ id: string }>(
    "INSERT INTO users (name, email, timezone_id) VALUES ($1, $2, (SELECT id FROM timezones WHERE name = 'UTC' LIMIT 1)) RETURNING id",
    [name, email]
  );
  let jobTitleId: string | null = null;
  if (options.jobTitle) {
    jobTitleId = (await one<{ id: string }>("INSERT INTO job_titles (name, team_id) VALUES ($1, $2) RETURNING id", [
      `${options.jobTitle} ${suffix}`,
      world.teamId,
    ])).id;
  }
  const tm = await one<{ id: string }>(
    `INSERT INTO team_members (user_id, team_id, role_id, active, reports_to_member_id, is_guest, job_title_id)
     VALUES ($1, $2, $3, TRUE, $4, $5, $6) RETURNING id`,
    [user.id, world.teamId, roleId, reportsTo, options.guest === true, jobTitleId]
  );
  return { userId: user.id, teamMemberId: tm.id };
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
  assignees?: IPerson[];
  parentId?: string | null;
  statusId?: string;
  phaseId?: string;
  archived?: boolean;
  approval?: string;
}

const addTask = async (name: string, options: ITaskOptions = {}): Promise<string> => {
  const task = await one<{ id: string }>(
    `INSERT INTO tasks (name, project_id, reporter_id, status_id, priority_id, sort_order, parent_task_id, archived, approval_state)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id`,
    [
      `${name} ${suffix}`,
      world.projectId,
      world.ownerUserId,
      options.statusId ?? world.statuses.todo,
      world.priorities.low,
      ++sortOrder,
      options.parentId ?? null,
      options.archived === true,
      options.approval ?? "none",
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
  if (options.phaseId) {
    await q("INSERT INTO task_phase (task_id, phase_id) VALUES ($1, $2)", [task.id, options.phaseId]);
  }
  return task.id;
};

interface ITaskRow {
  status_id: string;
  priority_id: string;
  start_date: string | null;
  end_date: string | null;
  due_time: string | null;
  approval_state: string;
  approved_by: string | null;
  phase_id: string | null;
  assignees: string[];
  labels: string[];
}

const taskRow = (taskId: string) =>
  one<ITaskRow>(
    `SELECT t.status_id,
            t.priority_id,
            TO_CHAR(t.start_date AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS start_date,
            TO_CHAR(t.end_date AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS end_date,
            t.due_time::TEXT AS due_time,
            t.approval_state,
            t.approved_by,
            (SELECT tp.phase_id FROM task_phase tp WHERE tp.task_id = t.id) AS phase_id,
            ARRAY(SELECT ta.team_member_id::TEXT FROM tasks_assignees ta WHERE ta.task_id = t.id) AS assignees,
            ARRAY(SELECT tl.label_id::TEXT FROM task_labels tl WHERE tl.task_id = t.id) AS labels
     FROM tasks t WHERE t.id = $1`,
    [taskId]
  );

const setOrgSettings = (settings: { fields?: boolean; approval?: boolean; subtasks?: boolean }) =>
  q(
    `UPDATE organizations
     SET members_cannot_edit_task_fields    = COALESCE($2, members_cannot_edit_task_fields),
         require_approval_before_done       = COALESCE($3, require_approval_before_done),
         parent_done_requires_subtasks_done = COALESCE($4, parent_done_requires_subtasks_done)
     WHERE user_id = $1`,
    [world.ownerUserId, settings.fields ?? null, settings.approval ?? null, settings.subtasks ?? null]
  );

interface IFakeSocket {
  socket: Socket;
  emit: jest.Mock;
}

const socketFor = (person: IPerson): IFakeSocket => {
  const emit = jest.fn();
  const socket = {
    id: `socket-${person.userId}`,
    emit,
    request: { session: { passport: { user: { id: person.userId, team_id: world.teamId } } } },
  } as unknown as Socket;
  return { socket, emit };
};

const rejections = (emit: jest.Mock) =>
  emit.mock.calls
    .filter(call => call[0] === SocketEvents.TASK_CHANGE_REJECTED.toString())
    .map(call => call[1] as { code: string; field: string; message: string; open_subtasks?: number; total_subtasks?: number });

interface IFakeResponse {
  res: IWorkLenzResponse;
  statusCode: () => number | null;
  body: () => { done: boolean; body: Record<string, unknown> | null; message: string | null } | null;
}

const fakeResponse = (): IFakeResponse => {
  let statusCode: number | null = null;
  let body: ReturnType<IFakeResponse["body"]> = null;
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    send(payload: ReturnType<IFakeResponse["body"]>) {
      body = payload;
      return res;
    },
  } as unknown as IWorkLenzResponse;
  return { res, statusCode: () => statusCode, body: () => body };
};

const requestOf = (person: IPerson, parts: { params?: Record<string, string>; body?: Record<string, unknown> }) =>
  ({
    user: { id: person.userId, team_id: world.teamId },
    params: parts.params || {},
    body: parts.body || {},
    query: {},
  }) as unknown as IWorkLenzRequest;

type Guard = (req: IWorkLenzRequest, res: IWorkLenzResponse, next: () => void) => unknown;

/** Runs an Express guard; `passed` tells whether it called next(). */
const runGuard = async (guard: Guard, req: IWorkLenzRequest) => {
  const response = fakeResponse();
  const next = jest.fn();
  await guard(req, response.res, next);
  return { passed: next.mock.calls.length === 1, status: response.statusCode(), body: response.body() };
};

const RESTRICTED: RoleKey[] = ["member", "member2", "phaseOnly", "guest"];
const UNRESTRICTED: RoleKey[] = ["owner", "admin", "head", "lead", "otherLead", "manager"];

integration("member field restrictions, subtasks gate and approval gate (real database)", () => {
  beforeAll(async () => {
    const registered = await one<{ result: { id: string; team_id: string } }>("SELECT register_user($1::json) AS result", [
      JSON.stringify({
        name: "Perms Owner",
        email: `owner-perms-${suffix}@example.test`,
        password: "x",
        team_name: `Perms ${suffix}`,
        timezone: "UTC",
      }),
    ]);
    const teamId = registered.result.team_id;
    const roles = Object.fromEntries(
      (await q<{ name: string; id: string }>("SELECT name, id FROM roles WHERE team_id = $1", [teamId])).map(r => [r.name, r.id])
    );
    const project = await one<{ id: string }>(
      `INSERT INTO projects (name, key, team_id, owner_id, status_id, priority_id)
       VALUES ($1, $2, $3, $4, (SELECT id FROM sys_project_statuses LIMIT 1), (SELECT id FROM sys_project_priorities LIMIT 1))
       RETURNING id`,
      [`Perms Project ${suffix}`, `PM${suffix.slice(0, 4).toUpperCase()}`, teamId, registered.result.id]
    );

    world = { teamId, ownerUserId: registered.result.id, roles, projectId: project.id } as IWorld;

    await q("DELETE FROM task_statuses WHERE project_id = $1", [project.id]);
    world.statuses = {
      todo: await addStatus("To do", "is_todo", 0),
      doing: await addStatus("Working on it", "is_doing", 1),
      done: await addStatus("Done", "is_done", 2),
      done2: await addStatus("Delivered", "is_done", 3),
    };
    world.priorities = {
      low: (await one<{ id: string }>("SELECT id FROM task_priorities ORDER BY value LIMIT 1")).id,
      high: (await one<{ id: string }>("SELECT id FROM task_priorities ORDER BY value DESC LIMIT 1")).id,
    };
    const phase = async (name: string, index: number) =>
      (await one<{ id: string }>(
        "INSERT INTO project_phases (name, color_code, project_id, sort_index) VALUES ($1, '#70a6f3', $2, $3) RETURNING id",
        [name, project.id, index]
      )).id;
    world.phases = { design: await phase("Design", 0), build: await phase("Build", 1) };
    world.labelId = (await one<{ id: string }>(
      "INSERT INTO team_labels (name, color_code, team_id) VALUES ($1, '#70a6f3', $2) RETURNING id",
      [`Urgent ${suffix}`, teamId]
    )).id;

    const ownerMember = await one<{ id: string }>("SELECT id FROM team_members WHERE user_id = $1 AND team_id = $2", [
      registered.result.id,
      teamId,
    ]);
    const people = { owner: { userId: registered.result.id, teamMemberId: ownerMember.id } } as Record<RoleKey, IPerson>;
    people.admin = await addPerson("Adam Admin", roles.Admin);
    // The Head holds the plain Member role: what makes them a Head is that a lead reports to them.
    people.head = await addPerson("Hana Head", roles.Member, null, { jobTitle: "Head of Interior" });
    people.lead = await addPerson("Lina Lead", roles["Team Lead"], people.head.teamMemberId);
    people.otherLead = await addPerson("Omar Other Lead", roles["Team Lead"]);
    people.manager = await addPerson("Pat Manager", roles.Member);
    people.member = await addPerson("Mona Member", roles.Member, people.lead.teamMemberId);
    people.member2 = await addPerson("Sam Second", roles.Member, people.lead.teamMemberId);
    people.phaseOnly = await addPerson("Phil Phase", roles.Member);
    people.guest = await addPerson("Gina Guest", roles.Member, null, { guest: true });
    world.people = people;

    world.projectMembers = {
      [people.member.teamMemberId]: await addProjectMember(people.member),
      [people.member2.teamMemberId]: await addProjectMember(people.member2),
      [people.lead.teamMemberId]: await addProjectMember(people.lead),
      [people.otherLead.teamMemberId]: await addProjectMember(people.otherLead),
      [people.head.teamMemberId]: await addProjectMember(people.head),
      [people.manager.teamMemberId]: await addProjectMember(people.manager, "PROJECT_MANAGER"),
      [people.guest.teamMemberId]: await addProjectMember(people.guest, "GUEST"),
    };
    // Phase-only: assigned to the Build phase without being a project member.
    await q("INSERT INTO project_phase_assignees (phase_id, team_member_id) VALUES ($1, $2)", [
      world.phases.build,
      people.phaseOnly.teamMemberId,
    ]);
    // The other Team Lead is the assignee of the Design phase.
    await q("INSERT INTO project_phase_assignees (phase_id, team_member_id) VALUES ($1, $2)", [
      world.phases.design,
      people.otherLead.teamMemberId,
    ]);
  });

  beforeEach(async () => {
    await setOrgSettings({ fields: true, approval: true, subtasks: true });
  });

  afterAll(async () => {
    await db.pool.end();
  });

  describe("settings", () => {
    it("default to ON for every organization", async () => {
      const defaults = await q<{ column_name: string; column_default: string }>(
        `SELECT column_name, column_default FROM information_schema.columns
         WHERE table_name = 'organizations'
           AND column_name IN ('members_cannot_edit_task_fields', 'require_approval_before_done', 'parent_done_requires_subtasks_done')`
      );
      expect(defaults).toHaveLength(3);
      for (const column of defaults) expect(column.column_default).toBe("true");
    });

    it("flags sent with the project describe the user", async () => {
      expect(await getTaskFieldPermissionFlags(world.people.member.userId, world.projectId)).toEqual({
        members_cannot_edit_task_fields: true,
        require_approval_before_done: true,
        parent_done_requires_subtasks_done: true,
        can_edit_restricted_fields: false,
        can_approve_all_tasks: false,
        may_approve_tasks: false,
      });
      expect(await getTaskFieldPermissionFlags(world.people.lead.userId, world.projectId)).toMatchObject({
        can_edit_restricted_fields: true,
        can_approve_all_tasks: false,
        may_approve_tasks: true,
      });
      expect(await getTaskFieldPermissionFlags(world.people.manager.userId, world.projectId)).toMatchObject({
        can_edit_restricted_fields: true,
        can_approve_all_tasks: true,
      });
    });
  });

  describe("A. who is restricted", () => {
    it.each(RESTRICTED)("%s may not change dates, assignees, labels, phase or priority", async role => {
      expect(await isMemberFieldEditRestricted(world.people[role].userId, world.projectId)).toBe(true);
    });

    it.each(UNRESTRICTED)("%s is not restricted", async role => {
      expect(await isMemberFieldEditRestricted(world.people[role].userId, world.projectId)).toBe(false);
    });

    it("nobody is restricted when the setting is off", async () => {
      await setOrgSettings({ fields: false });
      for (const role of RESTRICTED) {
        expect(await isMemberFieldEditRestricted(world.people[role].userId, world.projectId)).toBe(false);
      }
    });

    it("someone who is not in the team at all is refused (fails closed)", async () => {
      const stranger = await one<{ id: string }>("INSERT INTO users (name, email, timezone_id) VALUES ('Stranger', $1, (SELECT id FROM timezones WHERE name = 'UTC' LIMIT 1)) RETURNING id",
        [`stranger-${suffix}@example.test`]);
      expect(await isMemberFieldEditRestricted(stranger.id, world.projectId)).toBe(true);
      expect(await isMemberFieldEditRestricted(null, world.projectId)).toBe(true);
    });

    it("the message is translated for the user", async () => {
      await q("UPDATE users SET language = 'de' WHERE id = $1", [world.people.member2.userId]);
      // i18next is not initialised in this suite: the English fallback is returned, with its numbers.
      expect(await getRestrictionMessage(world.people.member.userId, TASK_RESTRICTION_CODES.FIELD_RESTRICTED)).toBe(
        "Only team leads and managers can change this"
      );
      expect(
        await getRestrictionMessage(world.people.member.userId, TASK_RESTRICTION_CODES.SUBTASKS_OPEN, { open: 2, total: 5 })
      ).toBe("Finish all subtasks first (2 of 5 still open)");
    });
  });

  describe("A. socket handlers", () => {
    interface ISocketCase {
      field: RestrictedTaskField;
      name: string;
      run: (socket: Socket, taskId: string) => Promise<unknown>;
      changed: (row: ITaskRow) => boolean;
    }

    const cases = (): ISocketCase[] => [
      {
        field: RESTRICTED_TASK_FIELDS.DATES,
        name: "start date",
        run: (socket, taskId) =>
          on_task_start_date_change(io, socket, JSON.stringify({ task_id: taskId, start_date: "2031-01-10T00:00:00Z" })),
        changed: row => row.start_date === "2031-01-10",
      },
      {
        field: RESTRICTED_TASK_FIELDS.DATES,
        name: "due date",
        run: (socket, taskId) =>
          on_task_end_date_change(io, socket, JSON.stringify({ task_id: taskId, end_date: "2031-02-10T00:00:00Z" })),
        changed: row => row.end_date === "2031-02-10",
      },
      {
        field: RESTRICTED_TASK_FIELDS.DATES,
        name: "due time",
        run: (socket, taskId) => on_task_due_time_change(io, socket, JSON.stringify({ task_id: taskId, due_time: "14:30" })),
        changed: row => (row.due_time || "").startsWith("14:30"),
      },
      {
        field: RESTRICTED_TASK_FIELDS.DATES,
        name: "gantt drag",
        run: (socket, taskId) =>
          on_gannt_drag_change(
            io,
            socket,
            JSON.stringify({ task_id: taskId, chart_start: "2031-03-01", from_start: 2, task_duration: 3 })
          ),
        changed: row => row.start_date !== null && row.end_date !== null,
      },
      {
        field: RESTRICTED_TASK_FIELDS.PRIORITY,
        name: "priority",
        run: (socket, taskId) =>
          on_task_priority_change(io, socket, JSON.stringify({ task_id: taskId, priority_id: world.priorities.high })),
        changed: row => row.priority_id === world.priorities.high,
      },
      {
        field: RESTRICTED_TASK_FIELDS.LABELS,
        name: "label",
        run: (socket, taskId) =>
          on_task_label_change(io, socket, JSON.stringify({ task_id: taskId, label_id: world.labelId })),
        changed: row => row.labels.includes(world.labelId),
      },
      {
        field: RESTRICTED_TASK_FIELDS.LABELS,
        name: "new label",
        run: (socket, taskId) =>
          on_create_label(io, socket, JSON.stringify({ task_id: taskId, team_id: world.teamId, label: `New ${randomUUID().slice(0, 6)}` })),
        changed: row => row.labels.length > 0,
      },
      {
        field: RESTRICTED_TASK_FIELDS.PHASE,
        name: "phase",
        run: (socket, taskId) => on_task_phase_change(io, socket, { task_id: taskId, phase_id: world.phases.design }),
        changed: row => row.phase_id === world.phases.design,
      },
      {
        field: RESTRICTED_TASK_FIELDS.ASSIGNEES,
        name: "assign",
        run: (socket, taskId) =>
          on_quick_assign_or_remove(
            io,
            socket,
            JSON.stringify({ task_id: taskId, team_member_id: world.people.member2.teamMemberId, mode: 0, reporter_id: world.ownerUserId })
          ),
        changed: row => row.assignees.includes(world.people.member2.teamMemberId),
      },
    ];

    describe.each(["member", "phaseOnly"] as RoleKey[])("%s", role => {
      it.each(cases().map(c => [c.name]))("cannot change: %s", async name => {
        const testCase = cases().find(c => c.name === name) as ISocketCase;
        const taskId = await addTask(`Socket ${name}`, { phaseId: world.phases.build });
        const { socket, emit } = socketFor(world.people[role]);
        await testCase.run(socket, taskId);
        expect(testCase.changed(await taskRow(taskId))).toBe(false);
        const [rejection] = rejections(emit);
        expect(rejection).toMatchObject({ code: TASK_RESTRICTION_CODES.FIELD_RESTRICTED, field: testCase.field });
        expect(rejection.message).toBe("Only team leads and managers can change this");
      });
    });

    describe.each(["lead", "head", "manager", "admin"] as RoleKey[])("%s", role => {
      it.each(cases().map(c => [c.name]))("can change: %s", async name => {
        const testCase = cases().find(c => c.name === name) as ISocketCase;
        const taskId = await addTask(`Socket ok ${name}`, { phaseId: world.phases.build });
        const { socket, emit } = socketFor(world.people[role]);
        await testCase.run(socket, taskId);
        expect(testCase.changed(await taskRow(taskId))).toBe(true);
        expect(rejections(emit)).toHaveLength(0);
      });
    });

    it("a Member cannot assign themselves, or unassign themselves", async () => {
      const taskId = await addTask("Self assign");
      const { socket, emit } = socketFor(world.people.member);
      await on_quick_assign_or_remove(
        io,
        socket,
        JSON.stringify({ task_id: taskId, team_member_id: world.people.member.teamMemberId, mode: 0, reporter_id: world.people.member.userId })
      );
      expect((await taskRow(taskId)).assignees).toEqual([]);
      expect(rejections(emit)[0]).toMatchObject({ field: RESTRICTED_TASK_FIELDS.ASSIGNEES });

      const assigned = await addTask("Self unassign", { assignees: [world.people.member] });
      await on_quick_assign_or_remove(
        io,
        socket,
        JSON.stringify({ task_id: assigned, team_member_id: world.people.member.teamMemberId, mode: 1 })
      );
      expect((await taskRow(assigned)).assignees).toEqual([world.people.member.teamMemberId]);
    });

    it("a Member cannot drag a task into another priority or phase group, but may reorder", async () => {
      const taskId = await addTask("Drag", { phaseId: world.phases.build });
      const { socket, emit } = socketFor(world.people.member);
      const drag = (groupBy: string, toGroup: string, fromGroup: string, update: Record<string, unknown>) =>
        on_task_sort_order_change(io, socket, {
          project_id: world.projectId,
          group_by: groupBy,
          from_group: fromGroup,
          to_group: toGroup,
          from_index: 0,
          to_index: 1,
          to_last_index: false,
          team_id: world.teamId,
          task: { id: taskId, project_id: world.projectId, status: world.statuses.todo, priority: world.priorities.low },
          task_updates: [{ task_id: taskId, sort_order: 5, ...update }],
        });

      await drag("priority", world.priorities.high, world.priorities.low, { priority_id: world.priorities.high });
      expect((await taskRow(taskId)).priority_id).toBe(world.priorities.low);
      await drag("phase", world.phases.design, world.phases.build, { phase_id: world.phases.design });
      expect((await taskRow(taskId)).phase_id).toBe(world.phases.build);
      expect(rejections(emit).map(r => r.field)).toEqual([RESTRICTED_TASK_FIELDS.PRIORITY, RESTRICTED_TASK_FIELDS.PHASE]);

      emit.mockClear();
      // Reordering inside the same priority group sends the unchanged priority: allowed.
      await drag("priority", world.priorities.low, world.priorities.low, { priority_id: world.priorities.low });
      expect(rejections(emit)).toHaveLength(0);
      // A status drag cannot smuggle a priority change.
      await drag("status", world.statuses.doing, world.statuses.todo, { status_id: world.statuses.doing, priority_id: world.priorities.high });
      expect(rejections(emit)).toHaveLength(1);
      expect((await taskRow(taskId)).priority_id).toBe(world.priorities.low);
    });

    it("the same changes work for a Member when the setting is off", async () => {
      await setOrgSettings({ fields: false });
      const taskId = await addTask("Setting off");
      const { socket, emit } = socketFor(world.people.member);
      await on_task_priority_change(io, socket, JSON.stringify({ task_id: taskId, priority_id: world.priorities.high }));
      await on_task_end_date_change(io, socket, JSON.stringify({ task_id: taskId, end_date: "2031-05-05T00:00:00Z" }));
      const row = await taskRow(taskId);
      expect(row.priority_id).toBe(world.priorities.high);
      expect(row.end_date).toBe("2031-05-05");
      expect(rejections(emit)).toHaveLength(0);
    });
  });

  describe("A. HTTP and bulk guards", () => {
    const fields: Array<[string, RestrictedTaskField]> = [
      ["bulk priority", RESTRICTED_TASK_FIELDS.PRIORITY],
      ["bulk phase", RESTRICTED_TASK_FIELDS.PHASE],
      ["bulk assign", RESTRICTED_TASK_FIELDS.ASSIGNEES],
      ["bulk label", RESTRICTED_TASK_FIELDS.LABELS],
      ["bulk dates", RESTRICTED_TASK_FIELDS.DATES],
    ];

    describe.each(fields)("%s", (_name, field) => {
      it.each(RESTRICTED)("%s is refused with 403", async role => {
        const taskId = await addTask("Bulk", { phaseId: world.phases.build });
        const result = await runGuard(
          denyRestrictedTaskField(field, bulkTaskIds),
          requestOf(world.people[role], { body: { tasks: [{ id: taskId }] } })
        );
        expect(result.passed).toBe(false);
        expect(result.status).toBe(403);
        expect(result.body?.body).toMatchObject({ code: TASK_RESTRICTION_CODES.FIELD_RESTRICTED, field });
        expect(result.body?.message).toBe("Only team leads and managers can change this");
      });

      it.each(UNRESTRICTED)("%s passes", async role => {
        const taskId = await addTask("Bulk ok");
        const result = await runGuard(
          denyRestrictedTaskField(field, bulkTaskIds),
          requestOf(world.people[role], { body: { tasks: [taskId] } })
        );
        expect(result.passed).toBe(true);
      });
    });

    it("single-task routes resolve the task from the URL", async () => {
      const taskId = await addTask("Duration");
      const guard = denyRestrictedTaskField(RESTRICTED_TASK_FIELDS.DATES, paramTaskId());
      expect((await runGuard(guard, requestOf(world.people.member, { params: { id: taskId } }))).status).toBe(403);
      expect((await runGuard(guard, requestOf(world.people.lead, { params: { id: taskId } }))).passed).toBe(true);
    });

    it("group change (list/board drag over HTTP): priority and phase refused for a Member", async () => {
      const taskId = await addTask("Group");
      for (const groupType of ["priority", "phase"]) {
        const denied = await runGuard(
          guardTaskGroupChange,
          requestOf(world.people.member, { params: { id: taskId }, body: { group_type: groupType, group_value: world.priorities.high } })
        );
        expect(denied.status).toBe(403);
        const allowed = await runGuard(
          guardTaskGroupChange,
          requestOf(world.people.manager, { params: { id: taskId }, body: { group_type: groupType, group_value: world.priorities.high } })
        );
        expect(allowed.passed).toBe(true);
      }
      // A status change to a not-done status is not a restricted field.
      const status = await runGuard(
        guardTaskGroupChange,
        requestOf(world.people.member, { params: { id: taskId }, body: { group_type: "status", group_value: world.statuses.doing } })
      );
      expect(status.passed).toBe(true);
    });

    it("full task update (PUT /tasks/:id): a Member may only resend the current values", async () => {
      const taskId = await addTask("Update", { assignees: [world.people.member] });
      await q("UPDATE tasks SET end_date = '2031-06-01T00:00:00Z' WHERE id = $1", [taskId]);
      const current = {
        name: "Renamed",
        start: null,
        end: "2031-06-01T00:00:00.000Z",
        priority_id: world.priorities.low,
        status_id: world.statuses.doing,
        assignees: [world.people.member.teamMemberId],
        labels: [],
        inline: false,
      };
      const run = (person: IPerson, change: Record<string, unknown>) =>
        runGuard(guardTaskUpdate, requestOf(person, { params: { id: taskId }, body: { ...current, ...change } }));

      expect((await run(world.people.member, {})).passed).toBe(true);
      expect((await run(world.people.member, { end: "2031-06-02T00:00:00.000Z" })).body?.body).toMatchObject({ field: "dates" });
      expect((await run(world.people.member, { start: "2031-05-01T00:00:00.000Z" })).body?.body).toMatchObject({ field: "dates" });
      expect((await run(world.people.member, { priority_id: world.priorities.high })).body?.body).toMatchObject({ field: "priority" });
      expect((await run(world.people.member, { assignees: [] })).body?.body).toMatchObject({ field: "assignees" });
      expect((await run(world.people.member, { labels: [{ name: "x" }] })).body?.body).toMatchObject({ field: "labels" });
      expect((await run(world.people.lead, { end: "2031-06-02T00:00:00.000Z", assignees: [], priority_id: world.priorities.high })).passed).toBe(true);
    });

    it("creation: a Member keeps the defaults; a lead keeps what they sent", async () => {
      const body = () => ({
        project_id: world.projectId,
        name: "New",
        priority_id: world.priorities.high,
        phase_id: world.phases.build,
        status_id: world.statuses.todo,
        start_date: "2031-01-01",
        end_date: "2031-01-02",
        assignees: [world.people.member.teamMemberId],
        labels: ["a"],
      });
      const memberRequest = requestOf(world.people.member, { body: body() });
      expect((await runGuard(guardTaskCreation(), memberRequest)).passed).toBe(true);
      expect(memberRequest.body).toMatchObject({
        start_date: null,
        end_date: null,
        assignees: [],
        labels: [],
        // Priority and phase come from the group the task is created in.
        priority_id: world.priorities.high,
        phase_id: world.phases.build,
      });

      const leadRequest = requestOf(world.people.lead, { body: body() });
      expect((await runGuard(guardTaskCreation(), leadRequest)).passed).toBe(true);
      expect(leadRequest.body).toMatchObject({ end_date: "2031-01-02", assignees: [world.people.member.teamMemberId] });
    });

    it("duplicate: a Member's copy never takes dates, assignees or labels", async () => {
      const options = { dates: true, assignees: true, labels: true, subtasks: true };
      const memberRequest = requestOf(world.people.member, { body: { project_id: world.projectId, options: { ...options } } });
      await runGuard(guardTaskDuplicate, memberRequest);
      expect(memberRequest.body.options).toEqual({ dates: false, assignees: false, labels: false, subtasks: true });

      const leadRequest = requestOf(world.people.lead, { body: { project_id: world.projectId, options: { ...options } } });
      await runGuard(guardTaskDuplicate, leadRequest);
      expect(leadRequest.body.options).toEqual(options);
    });
  });

  describe("B. approval before Done", () => {
    const changeStatus = async (person: IPerson, taskId: string, statusId: string) => {
      const { socket, emit } = socketFor(person);
      await on_task_status_change(io, socket, JSON.stringify({ task_id: taskId, status_id: statusId }));
      return { emit, row: await taskRow(taskId) };
    };

    it.each(["member", "lead", "manager", "admin", "owner"] as RoleKey[])(
      "%s cannot move an unapproved task to Done (socket)",
      async role => {
        const taskId = await addTask("Unapproved", { assignees: [world.people.member] });
        const { emit, row } = await changeStatus(world.people[role], taskId, world.statuses.done);
        expect(row.status_id).toBe(world.statuses.todo);
        expect(rejections(emit)[0]).toMatchObject({ code: TASK_RESTRICTION_CODES.APPROVAL_REQUIRED, field: "status" });
        expect(rejections(emit)[0].message).toBe("Needs Team Lead or Head approval");
        const revert = emit.mock.calls.find(call => call[0] === SocketEvents.TASK_STATUS_CHANGE.toString());
        expect(revert?.[1]).toMatchObject({ id: taskId, status_id: world.statuses.todo, done_blocked: "approval" });
      }
    );

    it.each(["team_lead_approved", "head_approved"])("anyone can complete a task that is %s", async approval => {
      const taskId = await addTask("Approved", { assignees: [world.people.member], approval });
      const { emit, row } = await changeStatus(world.people.member, taskId, world.statuses.done);
      expect(row.status_id).toBe(world.statuses.done);
      expect(rejections(emit)).toHaveLength(0);
    });

    it.each(["none", "pending", "rejected"])("approval state %s does not open the gate", async approval => {
      const taskId = await addTask("Not approved", { approval });
      expect(await getDoneBlocker(taskId, world.statuses.done)).toMatchObject({ reason: "approval" });
    });

    it("statuses that are not done are never gated, and a done task may move between done statuses", async () => {
      const taskId = await addTask("Free moves");
      expect((await changeStatus(world.people.member, taskId, world.statuses.doing)).row.status_id).toBe(world.statuses.doing);

      const done = await addTask("Already done", { statusId: world.statuses.done });
      expect(await getDoneBlocker(done, world.statuses.done2)).toBeNull();
    });

    it("HTTP and bulk status changes are refused the same way", async () => {
      const unapproved = await addTask("Bulk unapproved");
      const approved = await addTask("Bulk approved", { approval: "head_approved" });
      const bulk = denyBlockedCompletion(bulkTaskIds, req => req.body?.status_id as string);
      const denied = await runGuard(
        bulk,
        requestOf(world.people.admin, { body: { tasks: [{ id: unapproved }, { id: approved }], status_id: world.statuses.done } })
      );
      expect(denied.status).toBe(403);
      expect(denied.body?.body).toMatchObject({ code: TASK_RESTRICTION_CODES.APPROVAL_REQUIRED, task_ids: [unapproved] });

      const allowed = await runGuard(
        bulk,
        requestOf(world.people.member, { body: { tasks: [{ id: approved }], status_id: world.statuses.done } })
      );
      expect(allowed.passed).toBe(true);
      const notDone = await runGuard(
        bulk,
        requestOf(world.people.member, { body: { tasks: [{ id: unapproved }], status_id: world.statuses.doing } })
      );
      expect(notDone.passed).toBe(true);

      const single = denyBlockedCompletion(paramTaskId("task_id"), req => req.params?.status_id);
      expect((await runGuard(single, requestOf(world.people.owner, { params: { task_id: unapproved, status_id: world.statuses.done } }))).status).toBe(403);
      const group = await runGuard(
        guardTaskGroupChange,
        requestOf(world.people.manager, { params: { id: unapproved }, body: { group_type: "status", group_value: world.statuses.done } })
      );
      expect(group.status).toBe(403);
      const update = await runGuard(
        guardTaskUpdate,
        requestOf(world.people.admin, { params: { id: unapproved }, body: { status_id: world.statuses.done } })
      );
      expect(update.body?.body).toMatchObject({ code: TASK_RESTRICTION_CODES.APPROVAL_REQUIRED });
    });

    it("board drag into a Done column is refused until approved", async () => {
      const taskId = await addTask("Board drag");
      const drag = async (person: IPerson) => {
        const { socket, emit } = socketFor(person);
        await on_task_sort_order_change(io, socket, {
          project_id: world.projectId,
          group_by: "status",
          from_group: world.statuses.todo,
          to_group: world.statuses.done,
          from_index: 0,
          to_index: 0,
          to_last_index: true,
          team_id: world.teamId,
          task: { id: taskId, project_id: world.projectId, status: world.statuses.todo, priority: world.priorities.low },
          task_updates: [{ task_id: taskId, sort_order: 1, status_id: world.statuses.done }],
        });
        return emit;
      };
      const emit = await drag(world.people.admin);
      expect((await taskRow(taskId)).status_id).toBe(world.statuses.todo);
      expect(rejections(emit)[0]).toMatchObject({ code: TASK_RESTRICTION_CODES.APPROVAL_REQUIRED });

      await q("UPDATE tasks SET approval_state = 'team_lead_approved' WHERE id = $1", [taskId]);
      expect(rejections(await drag(world.people.member))).toHaveLength(0);
      expect((await taskRow(taskId)).status_id).toBe(world.statuses.done);
    });

    it("nobody creates a parent task directly in a Done status; subtasks are not gated by approval", async () => {
      const inDone = await runGuard(
        guardTaskCreation(),
        requestOf(world.people.admin, { body: { project_id: world.projectId, status_id: world.statuses.done, name: "x" } })
      );
      expect(inDone.status).toBe(403);
      expect(inDone.body?.body).toMatchObject({ code: TASK_RESTRICTION_CODES.APPROVAL_REQUIRED });

      const parent = await addTask("Parent of sub");
      const subtask = await addTask("Subtask", { parentId: parent });
      expect(await getDoneBlocker(subtask, world.statuses.done)).toBeNull();
      const { row } = await changeStatus(world.people.member, subtask, world.statuses.done);
      expect(row.status_id).toBe(world.statuses.done);
    });

    it("the gate is off when the setting is off", async () => {
      await setOrgSettings({ approval: false });
      const taskId = await addTask("No gate");
      const { emit, row } = await changeStatus(world.people.member, taskId, world.statuses.done);
      expect(row.status_id).toBe(world.statuses.done);
      expect(rejections(emit)).toHaveLength(0);
    });

    it("system writes are exempt: the database itself does not enforce the gate", async () => {
      // Template apply, TeamLogger, GitHub automation and recurring tasks write through SQL like this.
      const taskId = await addTask("System write");
      await q("SELECT handle_on_task_status_change($1, $2, $3)", [world.ownerUserId, taskId, world.statuses.done]);
      expect((await taskRow(taskId)).status_id).toBe(world.statuses.done);
      const direct = await addTask("System write 2");
      await q("UPDATE tasks SET status_id = $2, start_date = NOW(), priority_id = $3 WHERE id = $1", [
        direct,
        world.statuses.done,
        world.priorities.high,
      ]);
      expect((await taskRow(direct)).status_id).toBe(world.statuses.done);
    });
  });

  describe("B2. all subtasks done before the parent", () => {
    it("blocked while subtasks are open, with the count, before the approval is even looked at", async () => {
      const parent = await addTask("Parent", { approval: "head_approved" });
      await addTask("Sub done", { parentId: parent, statusId: world.statuses.done });
      await addTask("Sub open 1", { parentId: parent });
      await addTask("Sub open 2", { parentId: parent, statusId: world.statuses.doing });

      const blocker = await getDoneBlocker(parent, world.statuses.done);
      expect(blocker).toMatchObject({ reason: "subtasks", openSubtasks: 2, totalSubtasks: 3 });

      const { socket, emit } = socketFor(world.people.admin);
      await on_task_status_change(io, socket, JSON.stringify({ task_id: parent, status_id: world.statuses.done }));
      expect((await taskRow(parent)).status_id).toBe(world.statuses.todo);
      expect(rejections(emit)[0]).toMatchObject({
        code: TASK_RESTRICTION_CODES.SUBTASKS_OPEN,
        open_subtasks: 2,
        total_subtasks: 3,
        message: "Finish all subtasks first (2 of 3 still open)",
      });

      // Unapproved parent with open subtasks: the subtasks are reported first.
      const unapproved = await addTask("Parent unapproved");
      await addTask("Sub open", { parentId: unapproved });
      expect(await getDoneBlocker(unapproved, world.statuses.done)).toMatchObject({ reason: "subtasks", openSubtasks: 1 });
    });

    it("allowed when every subtask is done (then the approval decides)", async () => {
      const parent = await addTask("Parent all done", { approval: "team_lead_approved" });
      await addTask("Sub a", { parentId: parent, statusId: world.statuses.done });
      await addTask("Sub b", { parentId: parent, statusId: world.statuses.done2 });
      expect(await getDoneBlocker(parent, world.statuses.done)).toBeNull();

      const { socket } = socketFor(world.people.member);
      await on_task_status_change(io, socket, JSON.stringify({ task_id: parent, status_id: world.statuses.done }));
      expect((await taskRow(parent)).status_id).toBe(world.statuses.done);

      const unapproved = await addTask("Parent all done, unapproved");
      await addTask("Sub c", { parentId: unapproved, statusId: world.statuses.done });
      expect(await getDoneBlocker(unapproved, world.statuses.done)).toMatchObject({ reason: "approval" });
    });

    it("nested subtasks count, at every level", async () => {
      const parent = await addTask("Parent nested", { approval: "head_approved" });
      const child = await addTask("Child", { parentId: parent, statusId: world.statuses.done });
      const grandchild = await addTask("Grandchild", { parentId: child });
      expect(await getDoneBlocker(parent, world.statuses.done)).toMatchObject({ reason: "subtasks", openSubtasks: 1, totalSubtasks: 2 });
      // The child is a parent too: it cannot be completed over its own open subtask either.
      await q("UPDATE tasks SET status_id = $2 WHERE id = $1", [child, world.statuses.todo]);
      expect(await getDoneBlocker(child, world.statuses.done)).toMatchObject({ reason: "subtasks", openSubtasks: 1, totalSubtasks: 1 });

      await q("UPDATE tasks SET status_id = $2 WHERE id = ANY ($1::UUID[])", [[child, grandchild], world.statuses.done]);
      expect(await getDoneBlocker(parent, world.statuses.done)).toBeNull();
    });

    it("archived and trashed subtasks are ignored", async () => {
      const parent = await addTask("Parent archived subs", { approval: "head_approved" });
      await addTask("Archived open", { parentId: parent, archived: true });
      const trashed = await addTask("Trashed open", { parentId: parent });
      await q("UPDATE tasks SET deleted_at = NOW() WHERE id = $1", [trashed]);
      await addTask("Done", { parentId: parent, statusId: world.statuses.done });
      expect(await getDoneBlocker(parent, world.statuses.done)).toBeNull();
    });

    it("bulk: subtasks completed in the same request count as done", async () => {
      const parent = await addTask("Bulk parent", { approval: "head_approved" });
      const sub = await addTask("Bulk sub", { parentId: parent });
      expect(await getDoneBlockers([parent], world.statuses.done)).toHaveLength(1);
      expect(await getDoneBlockers([parent, sub], world.statuses.done)).toHaveLength(0);

      const denied = await runGuard(
        denyBlockedCompletion(bulkTaskIds, req => req.body?.status_id as string),
        requestOf(world.people.admin, { body: { tasks: [{ id: parent }], status_id: world.statuses.done } })
      );
      expect(denied.status).toBe(403);
      expect(denied.body?.body).toMatchObject({ code: TASK_RESTRICTION_CODES.SUBTASKS_OPEN, open_subtasks: 1, total_subtasks: 1 });
      expect(denied.body?.message).toBe("Finish all subtasks first (1 of 1 still open)");
    });

    it("reopening a subtask of a done parent is allowed and leaves the parent done", async () => {
      const parent = await addTask("Done parent", { approval: "head_approved", statusId: world.statuses.done });
      const sub = await addTask("Done sub", { parentId: parent, statusId: world.statuses.done });
      const { socket, emit } = socketFor(world.people.member);
      await on_task_status_change(io, socket, JSON.stringify({ task_id: sub, status_id: world.statuses.doing, parent_task: parent }));
      expect((await taskRow(sub)).status_id).toBe(world.statuses.doing);
      expect((await taskRow(parent)).status_id).toBe(world.statuses.done);
      expect(rejections(emit)).toHaveLength(0);
    });

    it("off when the setting is off", async () => {
      await setOrgSettings({ subtasks: false });
      const parent = await addTask("Setting off parent", { approval: "head_approved" });
      await addTask("Open sub", { parentId: parent });
      expect(await getDoneBlocker(parent, world.statuses.done)).toBeNull();
    });
  });

  describe("C. who may approve", () => {
    const rightsOf = async (role: RoleKey, taskId: string) => {
      const rights = await getTaskApprovalRights(world.people[role].userId, taskId);
      return { teamLead: rights.canTeamLeadApprove, head: rights.canHeadApprove };
    };

    it("the chain above the assignee, Project Managers, Admins and Owners; never a plain Member", async () => {
      const taskId = await addTask("Approve me", { assignees: [world.people.member] });
      expect(await rightsOf("member", taskId)).toEqual({ teamLead: false, head: false }); // own task
      expect(await rightsOf("member2", taskId)).toEqual({ teamLead: false, head: false }); // plain Member
      expect(await rightsOf("phaseOnly", taskId)).toEqual({ teamLead: false, head: false });
      expect(await rightsOf("guest", taskId)).toEqual({ teamLead: false, head: false });
      expect(await rightsOf("otherLead", taskId)).toEqual({ teamLead: true, head: false }); // any Team Lead may approve, not only the chain
      expect(await rightsOf("lead", taskId)).toEqual({ teamLead: true, head: false }); // direct Team Lead
      expect(await rightsOf("head", taskId)).toEqual({ teamLead: true, head: true }); // the lead above the Team Lead
      expect(await rightsOf("manager", taskId)).toEqual({ teamLead: true, head: true });
      expect(await rightsOf("admin", taskId)).toEqual({ teamLead: true, head: true });
      expect(await rightsOf("owner", taskId)).toEqual({ teamLead: true, head: true });
    });

    it("the direct lead is the Head when nobody is above them and their title says Head", async () => {
      const taskId = await addTask("Lead's own task", { assignees: [world.people.lead] });
      // The Head is the direct lead of the Team Lead, has nobody above and the job title "Head of Interior".
      expect(await rightsOf("head", taskId)).toEqual({ teamLead: true, head: true });
      // A Team Lead may approve a task assigned to them (Team Lead approval only).
      expect(await rightsOf("lead", taskId)).toEqual({ teamLead: true, head: false });

      // Without a Head title the top-of-chain lead only gives the Team Lead approval.
      const report = await addPerson("Rita Report", world.roles.Member, world.people.otherLead.teamMemberId);
      world.projectMembers[report.teamMemberId] = await addProjectMember(report);
      const other = await addTask("Other team task", { assignees: [report] });
      expect(await rightsOf("otherLead", other)).toEqual({ teamLead: true, head: false });
    });

    it("the Team Lead assigned to the task's phase may give the Team Lead approval", async () => {
      const inDesign = await addTask("Design task", { assignees: [world.people.member], phaseId: world.phases.design });
      expect(await rightsOf("otherLead", inDesign)).toEqual({ teamLead: true, head: false });
      // A phase assignee who is a plain Member gets nothing.
      const inBuild = await addTask("Build task", { assignees: [world.people.member], phaseId: world.phases.build });
      expect(await rightsOf("phaseOnly", inBuild)).toEqual({ teamLead: false, head: false });
    });

    it("an unassigned task: any Team Lead or Head gives the Team Lead approval, managers give both", async () => {
      const taskId = await addTask("Unassigned");
      expect(await rightsOf("lead", taskId)).toEqual({ teamLead: true, head: false });
      expect(await rightsOf("head", taskId)).toEqual({ teamLead: true, head: false });
      expect(await rightsOf("member", taskId)).toEqual({ teamLead: false, head: false });
      expect(await rightsOf("manager", taskId)).toEqual({ teamLead: true, head: true });
    });

    it("a Project Manager, Admin or Team Lead may approve a task they are assigned to; a plain Member may not", async () => {
      const mine = await addTask("PM's own", { assignees: [world.people.manager] });
      expect(await rightsOf("manager", mine)).toEqual({ teamLead: true, head: true });
      const shared = await addTask("Lead and report", { assignees: [world.people.member, world.people.lead] });
      expect(await rightsOf("lead", shared)).toEqual({ teamLead: true, head: false });
      expect(await rightsOf("member", shared)).toEqual({ teamLead: false, head: false });
      expect(await rightsOf("head", shared)).toEqual({ teamLead: true, head: true });
    });

    it("setTaskApproval enforces it and records who approved", async () => {
      const taskId = await addTask("Set approval", { assignees: [world.people.member] });
      const attempt = (role: RoleKey, state: string) =>
        setTaskApproval({ userId: world.people[role].userId, taskId, state });

      expect((await attempt("member", "team_lead_approved")).error).toBe(TASK_RESTRICTION_CODES.APPROVAL_FORBIDDEN);
      expect((await attempt("member", "pending")).error).toBe(TASK_RESTRICTION_CODES.APPROVAL_FORBIDDEN);
      expect((await attempt("member2", "head_approved")).error).toBe(TASK_RESTRICTION_CODES.APPROVAL_FORBIDDEN);
      expect((await attempt("lead", "head_approved")).error).toBe(TASK_RESTRICTION_CODES.APPROVAL_FORBIDDEN);
      expect((await taskRow(taskId)).approval_state).toBe("none");

      const approved = await attempt("lead", "team_lead_approved");
      expect(approved.error).toBeUndefined();
      expect(approved.approval).toMatchObject({ approval_state: "team_lead_approved", approved_by: world.people.lead.userId });
      expect(await taskRow(taskId)).toMatchObject({ approval_state: "team_lead_approved", approved_by: world.people.lead.userId });

      expect((await attempt("head", "head_approved")).approval?.approval_state).toBe("head_approved");
      // A Team Lead cannot take a Head approval away; the Head can.
      expect((await attempt("lead", "rejected")).error).toBe(TASK_RESTRICTION_CODES.APPROVAL_FORBIDDEN);
      expect((await attempt("head", "rejected")).approval).toMatchObject({ approval_state: "rejected", approved_by: null });
      expect((await attempt("lead", "bogus")).error).toBe("INVALID_APPROVAL_STATE");

      const view = await getTaskApproval(world.people.lead.userId, taskId);
      expect(view).toMatchObject({ approval_state: "rejected", can_team_lead_approve: true, can_head_approve: false });
    });

    it("a subtask has its own approval, set by the same rules as a parent task", async () => {
      const parent = await addTask("Parent", { assignees: [world.people.member] });
      const subtask = await addTask("Sub", { parentId: parent, assignees: [world.people.member] });
      expect(await rightsOf("admin", subtask)).toEqual({ teamLead: true, head: true });
      expect((await setTaskApproval({ userId: world.people.admin.userId, taskId: subtask, state: "head_approved" })).error).toBeUndefined();
      expect((await setTaskApproval({ userId: world.people.member.userId, taskId: subtask, state: "none" })).error).toBe(
        "APPROVAL_FORBIDDEN"
      );
    });

    it("revoking the approval of a done task does not reopen it", async () => {
      const taskId = await addTask("Done then revoked", {
        assignees: [world.people.member],
        approval: "team_lead_approved",
        statusId: world.statuses.done,
      });
      const result = await setTaskApproval({ userId: world.people.lead.userId, taskId, state: "rejected" });
      expect(result.approval?.approval_state).toBe("rejected");
      expect((await taskRow(taskId)).status_id).toBe(world.statuses.done);
    });
  });

  describe("Approve and mark done", () => {
    it("an authorised approver approves and completes in one step", async () => {
      const taskId = await addTask("One step", { assignees: [world.people.member] });
      const result = await setTaskApproval({ userId: world.people.lead.userId, taskId, markDone: true });
      expect(result).toMatchObject({ completed: true, status_id: world.statuses.done });
      expect(await taskRow(taskId)).toMatchObject({ status_id: world.statuses.done, approval_state: "team_lead_approved" });

      // A Head gives the Head approval; a chosen done status is respected.
      const second = await addTask("One step head", { assignees: [world.people.member] });
      const headResult = await setTaskApproval({
        userId: world.people.head.userId,
        taskId: second,
        markDone: true,
        statusId: world.statuses.done2,
      });
      expect(headResult).toMatchObject({ completed: true, status_id: world.statuses.done2 });
      expect((await taskRow(second)).approval_state).toBe("head_approved");
    });

    it("is refused for someone who cannot approve, and nothing changes", async () => {
      const taskId = await addTask("Not yours", { assignees: [world.people.member] });
      for (const role of ["member", "member2", "otherLead"] as RoleKey[]) {
        const result = await setTaskApproval({ userId: world.people[role].userId, taskId, markDone: true });
        expect(result.error).toBe(TASK_RESTRICTION_CODES.APPROVAL_FORBIDDEN);
      }
      expect(await taskRow(taskId)).toMatchObject({ status_id: world.statuses.todo, approval_state: "none" });
    });

    it("open subtasks stop it before anything is approved", async () => {
      const parent = await addTask("One step parent", { assignees: [world.people.member] });
      await addTask("Open", { parentId: parent });
      await addTask("Done", { parentId: parent, statusId: world.statuses.done });
      const result = await setTaskApproval({ userId: world.people.admin.userId, taskId: parent, markDone: true });
      expect(result).toMatchObject({ error: TASK_RESTRICTION_CODES.SUBTASKS_OPEN, open_subtasks: 1, total_subtasks: 2 });
      expect(await taskRow(parent)).toMatchObject({ status_id: world.statuses.todo, approval_state: "none" });

      const view = await getTaskApproval(world.people.member.userId, parent);
      expect(view).toMatchObject({ open_subtasks: 1, total_subtasks: 2, subtasks_must_be_done: true, approval_required: true });
    });

    it("rejects a status that is not a done status of the project", async () => {
      const taskId = await addTask("Wrong status", { assignees: [world.people.member] });
      const result = await setTaskApproval({
        userId: world.people.lead.userId,
        taskId,
        markDone: true,
        statusId: world.statuses.doing,
      });
      expect(result.error).toBe("INVALID_DONE_STATUS");
      expect((await taskRow(taskId)).approval_state).toBe("none");
    });
  });

  describe("restricted per task", () => {
    it("resolves the project from the task", async () => {
      const taskId = await addTask("Per task");
      expect(await isMemberFieldEditRestrictedForTask(world.people.member.userId, taskId)).toBe(true);
      expect(await isMemberFieldEditRestrictedForTask(world.people.lead.userId, taskId)).toBe(false);
      expect(await isMemberFieldEditRestrictedForTask(world.people.lead.userId, randomUUID())).toBe(true);
    });
  });
});
