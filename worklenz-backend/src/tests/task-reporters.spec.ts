jest.mock("../config/db", () => ({ __esModule: true, default: { query: jest.fn() } }));
jest.mock("../shared/utils", () => ({
  getColor: () => "#000",
  log_error: jest.fn(),
  sanitizePlainText: (value: string) => value.replace(/</g, "&lt;"),
}));
jest.mock("../shared/email", () => ({ sendEmail: jest.fn(async () => null) }));
jest.mock("../cron_jobs/helpers", () => ({ getBaseUrl: () => "https://app.test" }));
jest.mock("../services/notifications/notifications.service", () => ({
  NotificationsService: { createNotification: jest.fn(async () => undefined) },
}));

import db from "../config/db";
import { NotificationsService } from "../services/notifications/notifications.service";
import {
  addTaskReporter,
  getReporterRecipients,
  notifyReporterAdded,
  notifyStatusChange,
  withStatusNotifications,
} from "../services/tasks/task-reporters.service";
import {
  ITaskAccessRow,
  taskCommentFromRow,
  taskEditFromRow,
  taskReadonlyFromRow,
  taskViewFromRow,
} from "../shared/assignee-task-scope";
import { sendEmail } from "../shared/email";

const query = db.query as jest.Mock;
const create = NotificationsService.createNotification as jest.Mock;
const email = sendEmail as jest.Mock;

const TASK = "11111111-1111-4111-8111-111111111111";
const ACTOR = "22222222-2222-4222-8222-222222222222";
const REPORTER = "33333333-3333-4333-8333-333333333333";
const ASSIGNEE = "44444444-4444-4444-8444-444444444444";
const HIDDEN = "55555555-5555-4555-8555-555555555555";
const TODO = "66666666-6666-4666-8666-666666666666";
const DOING = "77777777-7777-4777-8777-777777777777";

const accessRow = (patch: Partial<ITaskAccessRow> = {}): ITaskAccessRow => ({
  team_member_id: "tm",
  override_level: null,
  is_phase_only: false,
  in_assigned_phase: false,
  is_guest: false,
  is_privileged_role: false,
  is_project_manager: false,
  is_directly_assigned: false,
  is_task_granted: false,
  is_parent_of_visible_subtask: false,
  is_task_reporter: false,
  ...patch,
});

const person = (user_id: string, email_notifications_enabled = false) => ({
  user_id,
  team_id: "team",
  name: "Someone",
  email: "someone@example.test",
  socket_id: "",
  email_notifications_enabled,
});

/** A small fake database: reporters, assignees, the task's statuses and who can see it. */
interface IFakeDb {
  reporters?: ReturnType<typeof person>[];
  assignees?: ReturnType<typeof person>[];
  hidden?: string[];
  statuses?: string[];
}
const useDb = ({ reporters = [], assignees = [], hidden = [], statuses = [] }: IFakeDb) => {
  const statusReads = [...statuses];
  query.mockImplementation(async (sql: string, params: any[] = []) => {
    if (sql.includes("AS override_level")) {
      return { rows: (params[0] as string[]).map(id => ({ user_id: id, ...accessRow({ is_task_reporter: !hidden.includes(id) }) })) };
    }
    if (sql.includes("SELECT t.id, t.status_id")) return { rows: [{ id: TASK, status_id: statusReads.shift() }] };
    if (sql.includes("FROM task_reporters tr")) {
      return { rows: reporters.filter(row => !(params[1] as string[]).includes(row.user_id)) };
    }
    if (sql.includes("FROM tasks_assignees ta")) return { rows: assignees };
    if (sql.includes("FROM task_statuses")) return { rows: [{ id: TODO, name: "To do" }, { id: DOING, name: "Doing" }] };
    if (sql.includes("SELECT name FROM users")) return { rows: [{ name: "Sara" }] };
    if (sql.includes("project_name")) return { rows: [{ name: "Homepage", project_id: "p", project_name: "Website" }] };
    return { rows: [] };
  });
};

const toldUsers = () => create.mock.calls.map(([request]) => request.userId);
const flush = () => new Promise(resolve => setImmediate(resolve));

describe("what a reporter may do with the task", () => {
  it("sees it and comments on it, but cannot change it", () => {
    const row = accessRow({ is_task_reporter: true });
    expect(taskViewFromRow(row, false)).toBe("visible");
    expect(taskCommentFromRow(row, false)).toBe(true);
    expect(taskEditFromRow(row, false)).toBe(false);
    expect(taskReadonlyFromRow(row, false)).toBe(true);
  });

  it("keeps full rights when they are also assigned", () => {
    const row = accessRow({ is_task_reporter: true, is_directly_assigned: true });
    expect(taskEditFromRow(row, false)).toBe(true);
    expect(taskReadonlyFromRow(row, false)).toBe(false);
  });

  it("gives nothing to someone who is neither", () => {
    expect(taskViewFromRow(accessRow(), false)).toBe("hidden");
    expect(taskCommentFromRow(accessRow(), false)).toBe(false);
  });

  it("never beats an access override that hides the project or limits it to phases", () => {
    expect(taskViewFromRow(accessRow({ is_task_reporter: true, override_level: "none" }), false)).toBe("denied");
    expect(taskCommentFromRow(accessRow({ is_task_reporter: true, override_level: "none" }), false)).toBe(false);
    expect(taskViewFromRow(accessRow({ is_task_reporter: true, is_phase_only: true }), false)).toBe("hidden");
  });
});

describe("who hears about a task", () => {
  beforeEach(() => jest.clearAllMocks());

  it("tells a new reporter, with an email only when they have email on", async () => {
    useDb({ reporters: [person(REPORTER, true)] });
    await notifyReporterAdded(TASK, "tm", ACTOR);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0]).toMatchObject({
      userId: REPORTER,
      taskId: TASK,
      messageKey: "notifications.taskReporterAdded",
      messageParams: { user: "Sara", task: "Homepage" },
    });
    expect(email).toHaveBeenCalledTimes(1);

    jest.clearAllMocks();
    useDb({ reporters: [person(REPORTER)] });
    await notifyReporterAdded(TASK, "tm", ACTOR);
    expect(create).toHaveBeenCalledTimes(1);
    expect(email).not.toHaveBeenCalled();
  });

  it("does not tell someone who added themselves", async () => {
    useDb({ reporters: [person(ACTOR)] });
    await notifyReporterAdded(TASK, "tm", ACTOR);
    expect(create).not.toHaveBeenCalled();
  });

  it("leaves out people who may not open the task", async () => {
    useDb({ reporters: [person(REPORTER), person(HIDDEN)], hidden: [HIDDEN] });
    const people = await getReporterRecipients(TASK);
    expect(people.map(row => row.user_id)).toEqual([REPORTER]);
  });

  it("tells reporters the old and the new status, never the person who moved it", async () => {
    useDb({ reporters: [person(REPORTER), person(ACTOR)] });
    await notifyStatusChange({ taskId: TASK, oldStatusId: TODO, newStatusId: DOING, actorId: ACTOR });
    expect(toldUsers()).toEqual([REPORTER]);
    expect(create.mock.calls[0][0]).toMatchObject({
      messageKey: "notifications.taskStatusChanged",
      messageParams: { user: "Sara", task: "Homepage", from: "To do", to: "Doing" },
    });
  });

  it("says nothing when the status stayed the same", async () => {
    useDb({ reporters: [person(REPORTER)] });
    await notifyStatusChange({ taskId: TASK, oldStatusId: DOING, newStatusId: DOING, actorId: ACTOR });
    expect(create).not.toHaveBeenCalled();
  });

  it("leaves a reporter who is also an assignee to the assignee notification", async () => {
    useDb({ reporters: [person(REPORTER), person(ASSIGNEE)], assignees: [person(ASSIGNEE)] });
    await notifyStatusChange(
      { taskId: TASK, oldStatusId: TODO, newStatusId: DOING, actorId: ACTOR },
      { assignees: "skip" }
    );
    expect(toldUsers()).toEqual([REPORTER]);
  });

  it("tells assignees and reporters once each where nobody else tells the assignees", async () => {
    useDb({ reporters: [person(REPORTER), person(ASSIGNEE)], assignees: [person(ASSIGNEE), person(ACTOR)] });
    await notifyStatusChange(
      { taskId: TASK, oldStatusId: TODO, newStatusId: DOING, actorId: ACTOR },
      { assignees: "tell" }
    );
    expect(toldUsers().sort()).toEqual([REPORTER, ASSIGNEE].sort());
  });
});

describe("withStatusNotifications", () => {
  beforeEach(() => jest.clearAllMocks());

  it("tells reporters after a change that moved the task, and returns its result", async () => {
    useDb({ reporters: [person(REPORTER)], statuses: [TODO, DOING] });
    await expect(withStatusNotifications([TASK], ACTOR, async () => "result")).resolves.toBe("result");
    for (let i = 0; i < 10; i++) await flush();
    expect(toldUsers()).toEqual([REPORTER]);
  });

  it("stays quiet when nothing moved", async () => {
    useDb({ reporters: [person(REPORTER)], statuses: [TODO, TODO] });
    await withStatusNotifications([TASK], ACTOR, async () => null);
    for (let i = 0; i < 10; i++) await flush();
    expect(create).not.toHaveBeenCalled();
  });

  it("still runs the change when the reporters cannot be read", async () => {
    query.mockRejectedValue(new Error("db down"));
    await expect(withStatusNotifications([TASK], ACTOR, async () => 42)).resolves.toBe(42);
  });

  it("lets a failing change fail", async () => {
    useDb({ statuses: [TODO] });
    await expect(withStatusNotifications([TASK], ACTOR, async () => { throw new Error("no"); })).rejects.toThrow("no");
  });
});

describe("addTaskReporter", () => {
  beforeEach(() => jest.clearAllMocks());

  it("only takes members of the task's project", async () => {
    query.mockResolvedValue({ rows: [{ allowed: false, added: false }] });
    await expect(addTaskReporter(TASK, "tm", ACTOR)).resolves.toEqual({ allowed: false, added: false });
    expect(query.mock.calls[0][0]).toContain("JOIN project_members pm ON pm.project_id = t.project_id");
    expect(query).toHaveBeenCalledTimes(1);
  });
});
