/**
 * Home > Your week and Next up: both are about the caller's own work, so both must be limited to
 * tasks they are assigned to, and the week must be the one asked for, in the caller's time zone.
 */
jest.unmock("../shared/home-task-query-builder");
jest.unmock("../shared/validation-helpers");
jest.unmock("../shared/home-preferences");
jest.unmock("../shared/home-pins");
jest.unmock("../shared/team-permissions");

jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn(), pool: { connect: jest.fn() } },
}));

jest.mock("../shared/io", () => ({ __esModule: true, IO: {} }));

jest.mock("../shared/assignee-task-scope", () => ({
  __esModule: true,
  buildMultiProjectAssigneeScopeClause: jest.fn().mockReturnValue(""),
  isAssigneeScopeSessionExempt: jest.fn().mockReturnValue(true),
}));

import db from "../config/db";
import HomePageController from "../controllers/home-page-controller";
import { createMockRequest, createMockResponse } from "./utils/express-mock";
import { createQueryResult } from "./utils/db-mock";

const mockedQuery = db.query as jest.Mock;
const user = { id: "user-1", team_id: "team-1", role_name: "Member" };
const ASSIGNEE_ONLY = /team_member_id = \(SELECT id FROM team_members WHERE user_id = \$2 AND team_id = \$1/;

/** The shared mock has no `set`, which these endpoints use for their cache header. */
const mockResponse = () => Object.assign(createMockResponse(), { set: jest.fn() });

const weekFor = async (query: Record<string, string>) => {
  mockedQuery.mockReset();
  mockedQuery.mockResolvedValue(createQueryResult([]));
  await HomePageController.getWeek(createMockRequest({ user, query }), mockResponse());
  const [sql, params] = mockedQuery.mock.calls[0];
  return { sql: sql as string, params: params as string[] };
};

describe("Home week board", () => {
  const setNow = (iso: string) => jest.spyOn(Date, "now").mockReturnValue(Date.parse(iso));
  beforeEach(() => {
    setNow("2026-12-16T12:00:00Z");
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("covers Sunday to Saturday of the current week by default", async () => {
    const { sql, params } = await weekFor({ time_zone: "UTC" });
    expect(params).toEqual(["team-1", "user-1", "UTC", "2026-12-13", "2026-12-19"]);
    expect(sql).toMatch(ASSIGNEE_ONLY);
  });

  it("moves by whole weeks and ignores an offset that is not a number", async () => {
    expect((await weekFor({ time_zone: "UTC", offset: "1" })).params.slice(3)).toEqual(["2026-12-20", "2026-12-26"]);
    expect((await weekFor({ time_zone: "UTC", offset: "-1" })).params.slice(3)).toEqual(["2026-12-06", "2026-12-12"]);
    expect((await weekFor({ time_zone: "UTC", offset: "x" })).params.slice(3)).toEqual(["2026-12-13", "2026-12-19"]);
  });

  it("takes the week from the caller's own time zone", async () => {
    setNow("2026-12-19T20:00:00Z");
    expect((await weekFor({ time_zone: "Pacific/Auckland" })).params.slice(3)).toEqual(["2026-12-20", "2026-12-26"]);
    expect((await weekFor({ time_zone: "UTC" })).params.slice(3)).toEqual(["2026-12-13", "2026-12-19"]);
  });
});

describe("My Tasks overview", () => {
  const overviewFor = async (query: Record<string, string>) => {
    mockedQuery.mockReset();
    mockedQuery.mockResolvedValue(createQueryResult([{ today: "2026-12-16", counts: {}, due: [] }]));
    await HomePageController.getMyTasksOverview(createMockRequest({ user, query }), mockResponse());
    const [sql, params] = mockedQuery.mock.calls[0];
    return { days: (sql as string).split("JSON_AGG(due)")[1], params: params as unknown[], sql: sql as string };
  };

  it("counts the caller's own tasks by day unless another tab is asked for", async () => {
    expect((await overviewFor({ time_zone: "UTC" })).days).toMatch(ASSIGNEE_ONLY);
    expect((await overviewFor({ time_zone: "UTC", view: "nonsense" })).days).toMatch(ASSIGNEE_ONLY);
    expect((await overviewFor({ time_zone: "UTC", view: "assigned_by_me" })).days).toContain("assigned_by = $2");
    expect((await overviewFor({ time_zone: "UTC", view: "unassigned" })).days).toContain("t.reporter_id = $2");
  });

  it("applies the list's filters to every tab's count and to the days", async () => {
    const { sql, params } = await overviewFor({ time_zone: "UTC", status: "To Do" });
    expect(params).toEqual(["team-1", "user-1", "UTC", ["to do"]]);
    expect(sql.match(/LOWER\(ts\.name\) = ANY\(\$4\)/g)).toHaveLength(5);
  });
});

describe("My Tasks: All", () => {
  it("includes the tasks the caller added without people, which are in no other tab but Unassigned", async () => {
    mockedQuery.mockReset();
    mockedQuery.mockResolvedValue(createQueryResult([{ today: "2026-12-16", counts: {}, due: [] }]));
    await HomePageController.getMyTasksOverview(createMockRequest({ user, query: { view: "all", time_zone: "UTC" } }), mockResponse());
    const days = (mockedQuery.mock.calls[0][0] as string).split("JSON_AGG(due)")[1];
    expect(days).toMatch(/t\.reporter_id = \$2 AND NOT EXISTS\(SELECT 1 FROM tasks_assignees WHERE task_id = t\.id\)/);
  });
});

describe("Home next up", () => {
  it("only looks at the caller's own open tasks and answers null when there are none", async () => {
    mockedQuery.mockReset();
    mockedQuery.mockResolvedValue(createQueryResult([]));
    const res = mockResponse();
    await HomePageController.getNextUp(createMockRequest({ user, query: { time_zone: "UTC" } }), res);
    expect(mockedQuery.mock.calls[0][0]).toMatch(ASSIGNEE_ONLY);
    expect(res.send).toHaveBeenCalledWith(expect.objectContaining({ done: true, body: null }));
  });
});
