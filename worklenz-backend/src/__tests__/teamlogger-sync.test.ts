import db from "../config/db";
import { runTeamLoggerSync } from "../services/teamlogger/teamlogger-sync.service";
import { ITeamLoggerTask } from "../services/teamlogger/teamlogger-client";

interface IFakeTask {
  id: string;
  name: string;
  archived: boolean;
  status_id: string;
  parent_task_id: string | null;
  done: boolean;
  emails: string;
}

interface IFakeLink {
  task_id: string;
  project_id: string;
  tl_task_id: string;
  tl_project_id: string;
  last_name: string | null;
  last_done: boolean;
  last_assignees: string;
  last_tl_status: string | null;
}

const mockState: { tasks: IFakeTask[]; links: IFakeLink[]; tlTasks: ITeamLoggerTask[]; statusChanges: string[][] } = {
  tasks: [],
  links: [],
  tlTasks: [],
  statusChanges: [],
};

const mockClient = {
  listUsers: jest.fn(async () => [{ email: "a@voom.cc", status: "ACTIVE" }]),
  listProjects: jest.fn(async () => [{ project_id: "tlp-1", project_name: "Nasel 24" }]),
  getProjectTasks: jest.fn(async () => mockState.tlTasks),
  createProject: jest.fn(async () => "tlp-new"),
  createTask: jest.fn(async () => "tlt-new"),
  reassignTask: jest.fn(async () => undefined),
  renameTask: jest.fn(async () => undefined),
  setTaskExternalId: jest.fn(async () => undefined),
  completeTask: jest.fn(async () => undefined),
  reactivateTask: jest.fn(async () => undefined),
  cancelTask: jest.fn(async () => undefined),
};

jest.mock("../services/teamlogger/teamlogger-client", () => {
  const actual = jest.requireActual("../services/teamlogger/teamlogger-client");
  return { ...actual, TeamLoggerClient: jest.fn(() => mockClient) };
});
jest.mock("../services/activity-logs/activity-logs.service", () => ({ insertToActivityLogs: jest.fn() }));
jest.mock("../controllers/tasks-controller-v2", () => ({
  __esModule: true,
  default: { getTaskCompleteRatio: jest.fn(async () => ({ ratio: 100, total_completed: 1, total_tasks: 1 })) },
}));
jest.mock("../shared/io", () => ({ IO: { getInstance: () => null } }));

const fakeQuery = async (sql: string, params: unknown[] = []) => {
  if (sql.includes("pg_try_advisory_lock")) return { rows: [{ acquired: true }] };
  if (sql.includes("pg_advisory_unlock")) return { rows: [] };
  if (sql.includes("FROM teamlogger_project_aliases")) return { rows: [] };
  if (sql.includes("SELECT tl_project_id FROM teamlogger_project_links")) return { rows: [] };
  if (sql.includes("FROM projects p")) {
    return { rows: [{ id: "p-1", name: "Nasel", owner_id: "owner-1", tl_project_id: "tlp-1", open_tasks: 1 }] };
  }
  if (sql.includes("GROUP BY t.id")) return { rows: mockState.tasks };
  if (sql.includes("SELECT * FROM teamlogger_task_links")) return { rows: mockState.links };
  if (sql.includes("DELETE FROM teamlogger_task_links")) {
    mockState.links = mockState.links.filter((l) => l.task_id !== params[0]);
    return { rows: [] };
  }
  if (sql.includes("INSERT INTO teamlogger_task_links")) {
    const [task_id, project_id, tl_task_id, tl_project_id, last_name, last_done, last_assignees, last_tl_status] = params as [
      string, string, string, string, string, boolean, string, string,
    ];
    mockState.links = mockState.links.filter((l) => l.task_id !== task_id);
    mockState.links.push({ task_id, project_id, tl_task_id, tl_project_id, last_name, last_done, last_assignees, last_tl_status });
    return { rows: [] };
  }
  if (sql.includes("handle_on_task_status_change")) {
    mockState.statusChanges.push(params as string[]);
    return { rows: [{ res: { status_category: { is_done: true }, color_code: "#000000" } }] };
  }
  if (sql.includes("SELECT s.id FROM task_statuses")) return { rows: [{ id: "done-status" }] };
  if (sql.includes("SELECT name FROM task_statuses")) return { rows: [{ name: "Done" }] };
  return { rows: [] };
};

jest.mock("../config/db", () => ({
  __esModule: true,
  default: {
    query: jest.fn(),
    pool: { connect: jest.fn() },
  },
}));

const task = (overrides: Partial<IFakeTask> = {}): IFakeTask => ({
  id: "t-1",
  name: "Render tower",
  archived: false,
  status_id: "todo-status",
  parent_task_id: null,
  done: false,
  emails: "a@voom.cc",
  ...overrides,
});

const link = (overrides: Partial<IFakeLink> = {}): IFakeLink => ({
  task_id: "t-1",
  project_id: "p-1",
  tl_task_id: "tlt-1",
  tl_project_id: "tlp-1",
  last_name: "Render tower",
  last_done: false,
  last_assignees: "a@voom.cc",
  last_tl_status: "ACTIVE",
  ...overrides,
});

const tlTask = (status: string): ITeamLoggerTask => ({
  task_id: "tlt-1",
  task_name: "Render tower",
  assignees: ["a@voom.cc"],
  external_id: "t-1",
  task_status: status,
});

describe("TeamLogger task sync", () => {
  beforeAll(() => {
    process.env.TEAMLOGGER_SYNC_ENABLED = "true";
    process.env.TEAMLOGGER_API_KEY = "test";
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockState.tasks = [];
    mockState.links = [];
    mockState.tlTasks = [];
    mockState.statusChanges = [];
    (db.query as jest.Mock).mockImplementation(fakeQuery);
    (db.pool.connect as jest.Mock).mockResolvedValue({ query: jest.fn(fakeQuery), release: jest.fn() });
  });

  it("creates a TeamLogger task for a new open Worklenz task, with its id as the external id", async () => {
    mockState.tasks = [task()];
    const summary = await runTeamLoggerSync();
    expect(mockClient.createTask).toHaveBeenCalledWith("tlp-1", "Render tower", "t-1", "a@voom.cc");
    expect(summary?.tasks_created).toBe(1);
    expect(mockState.links[0]).toMatchObject({ task_id: "t-1", tl_task_id: "tlt-new", last_done: false });
  });

  it("completes the TeamLogger task when the task is closed in Worklenz", async () => {
    mockState.tasks = [task({ done: true })];
    mockState.links = [link()];
    mockState.tlTasks = [tlTask("ACTIVE")];
    await runTeamLoggerSync();
    expect(mockClient.completeTask).toHaveBeenCalledWith("tlp-1", "tlt-1");
    expect(mockState.links[0].last_done).toBe(true);
  });

  it("closes the Worklenz task when the task is completed in TeamLogger", async () => {
    mockState.tasks = [task()];
    mockState.links = [link()];
    mockState.tlTasks = [tlTask("COMPLETED")];
    const summary = await runTeamLoggerSync();
    expect(mockState.statusChanges).toEqual([["owner-1", "t-1", "done-status"]]);
    expect(summary?.closed_in_worklenz).toBe(1);
    expect(mockClient.reactivateTask).not.toHaveBeenCalled();
    expect(mockState.links[0]).toMatchObject({ last_done: true, last_tl_status: "COMPLETED" });
  });

  it("keeps the task closed when one side reopens it and the other closes it at the same time", async () => {
    mockState.tasks = [task({ done: false })];
    mockState.links = [link({ last_done: true, last_tl_status: "ACTIVE" })];
    mockState.tlTasks = [tlTask("COMPLETED")];
    await runTeamLoggerSync();
    expect(mockClient.reactivateTask).not.toHaveBeenCalled();
    expect(mockState.statusChanges).toHaveLength(1);
  });

  it("reactivates the TeamLogger task when the task is reopened in Worklenz", async () => {
    mockState.tasks = [task({ done: false })];
    mockState.links = [link({ last_done: true, last_tl_status: "COMPLETED" })];
    mockState.tlTasks = [tlTask("COMPLETED")];
    await runTeamLoggerSync();
    expect(mockClient.reactivateTask).toHaveBeenCalledWith("tlp-1", "tlt-1");
  });

  it("cancels the TeamLogger task when the Worklenz task is archived or deleted", async () => {
    mockState.tasks = [task({ archived: true })];
    mockState.links = [link()];
    mockState.tlTasks = [tlTask("ACTIVE")];
    await runTeamLoggerSync();
    expect(mockClient.cancelTask).toHaveBeenCalledTimes(1);
    expect(mockState.links).toHaveLength(0);

    jest.clearAllMocks();
    mockState.tasks = [];
    mockState.links = [link()];
    await runTeamLoggerSync();
    expect(mockClient.cancelTask).toHaveBeenCalledWith("tlp-1", "tlt-1");
    expect(mockState.links).toHaveLength(0);
  });

  it("does nothing when both sides are unchanged", async () => {
    mockState.tasks = [task()];
    mockState.links = [link()];
    mockState.tlTasks = [tlTask("ACTIVE")];
    const summary = await runTeamLoggerSync();
    expect(mockClient.completeTask).not.toHaveBeenCalled();
    expect(mockClient.reactivateTask).not.toHaveBeenCalled();
    expect(mockClient.renameTask).not.toHaveBeenCalled();
    expect(mockClient.reassignTask).not.toHaveBeenCalled();
    expect(mockState.statusChanges).toHaveLength(0);
    expect(summary?.errors).toEqual([]);
  });
});
