/**
 * Migration 1794260100000_rename_in_progress_status_to_working_on_it ("In Progress" and "Doing") against a real, fully migrated
 * PostgreSQL database: rename, merge into an existing "Working on it", the other-category case, the
 * patched defaults of new projects and idempotency. Skipped unless TEST_STATUS_RENAME_DATABASE_URL points
 * at a DISPOSABLE database with every earlier migration applied (the migration is run by the test itself;
 * the test seeds its own team, with unique names, and leaves it behind).
 *
 *   TEST_STATUS_RENAME_DATABASE_URL=postgres://user@host:port/db npx jest status-rename-working-on-it.integration
 */

jest.mock("../config/db", () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Pool } = require("pg");
  const url = process.env.TEST_STATUS_RENAME_DATABASE_URL;
  const pool = url ? new Pool({ connectionString: url, max: 2 }) : { query: jest.fn(), connect: jest.fn(), end: jest.fn() };
  return {
    __esModule: true,
    default: {
      pool,
      query: (text: string, params?: unknown[]) => pool.query(text, params),
    },
  };
});

import { randomUUID } from "crypto";

import db from "../config/db";

// eslint-disable-next-line @typescript-eslint/no-var-requires
const migration = require("../../database/pg-migrations/1794260100000_rename_in_progress_status_to_working_on_it.js") as {
  up: (pgm: { sql: (statement: string) => void }) => Promise<void>;
  down: (pgm: { sql: (statement: string) => void }) => Promise<void>;
};

const integration = process.env.TEST_STATUS_RENAME_DATABASE_URL ? describe : describe.skip;

const suffix = randomUUID().slice(0, 8);
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> =>
  (await db.query(sql, params)).rows as T[];
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T> =>
  (await q<T>(sql, params))[0];

type Category = "is_todo" | "is_doing" | "is_done";

interface IStatusRow {
  id: string;
  name: string;
  sort_order: number;
  color_code: string | null;
  category: string;
}

let teamId: string;
let ownerId: string;
let projectCounter = 0;
let taskSort = 0;

/** Runs the migration the way node-pg-migrate does: collected SQL, one transaction. */
const runMigration = async () => {
  const statements: string[] = [];
  await migration.up({ sql: statement => statements.push(statement) });
  const client = await (db as unknown as { pool: { connect: () => Promise<{ query: (sql: string) => Promise<unknown>; release: () => void }> } }).pool.connect();
  try {
    await client.query("BEGIN");
    for (const statement of statements) await client.query(statement);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};

const addProject = async (label: string): Promise<string> => {
  const project = await one<{ id: string }>(
    `INSERT INTO projects (name, key, team_id, owner_id, status_id, priority_id)
     VALUES ($1, $2, $3, $4, (SELECT id FROM sys_project_statuses WHERE name = 'In Progress' LIMIT 1),
             (SELECT id FROM sys_project_priorities LIMIT 1))
     RETURNING id`,
    [`${label} ${suffix}`, `R${(++projectCounter).toString()}${suffix.slice(0, 3).toUpperCase()}`, teamId, ownerId]
  );
  await q("DELETE FROM task_statuses WHERE project_id = $1", [project.id]);
  return project.id;
};

const addStatus = async (projectId: string, name: string, category: Category, sort: number, color: string | null = null) =>
  (await one<{ id: string }>(
    `INSERT INTO task_statuses (name, project_id, team_id, category_id, sort_order, color_code)
     VALUES ($1, $2, $3, (SELECT id FROM sys_task_status_categories WHERE ${category} LIMIT 1), $4, $5) RETURNING id`,
    [name, projectId, teamId, sort, color]
  )).id;

const addTask = async (projectId: string, statusId: string, name: string, statusSortOrder: number, startDate: string | null = null) =>
  (await one<{ id: string }>(
    `INSERT INTO tasks (name, project_id, reporter_id, status_id, priority_id, sort_order, status_sort_order, start_date)
     VALUES ($1, $2, $3, $4, (SELECT id FROM task_priorities LIMIT 1), $5, $6, $7::TIMESTAMPTZ)
     RETURNING id`,
    [`${name} ${suffix}`, projectId, ownerId, statusId, ++taskSort, statusSortOrder, startDate]
  )).id;

const statusesOf = (projectId: string) =>
  q<IStatusRow>(
    `SELECT ts.id, ts.name, ts.sort_order, ts.color_code, stc.name AS category
     FROM task_statuses ts
              JOIN sys_task_status_categories stc ON stc.id = ts.category_id
     WHERE ts.project_id = $1
     ORDER BY ts.sort_order, ts.name`,
    [projectId]
  );

integration("task statuses In Progress / Doing -> Working on it (real database)", () => {
  beforeAll(async () => {
    const registered = await one<{ result: { id: string; team_id: string } }>("SELECT register_user($1::json) AS result", [
      JSON.stringify({
        name: "Rename Owner",
        email: `owner-rename-${suffix}@example.test`,
        password: "x",
        team_name: `Rename ${suffix}`,
        timezone: "UTC",
      }),
    ]);
    teamId = registered.result.team_id;
    ownerId = registered.result.id;
  });

  afterAll(async () => {
    await (db as unknown as { pool: { end: () => Promise<void> } }).pool.end();
  });

  it("renames every spelling and keeps id, category, colour and sort order", async () => {
    const spellings = ["In Progress", "In progress", "Inprogress", "  IN   PROGRESS ", "in-progress", "in_progress"];
    const projects: Array<{ projectId: string; statusId: string; taskId: string }> = [];
    for (const spelling of spellings) {
      const projectId = await addProject(`Rename ${spelling.trim()}`);
      await addStatus(projectId, "To do", "is_todo", 0);
      const statusId = await addStatus(projectId, spelling, "is_doing", 1, "#123456");
      await addStatus(projectId, "Done", "is_done", 2);
      projects.push({ projectId, statusId, taskId: await addTask(projectId, statusId, "task", 0) });
    }

    await runMigration();

    for (const { projectId, statusId, taskId } of projects) {
      const statuses = await statusesOf(projectId);
      expect(statuses.map(s => s.name)).toEqual(["To do", "Working on it", "Done"]);
      expect(statuses[1]).toMatchObject({ id: statusId, sort_order: 1, color_code: "#123456", category: "Doing" });
      const task = await one<{ status_id: string; start_date: Date | null }>("SELECT status_id, start_date FROM tasks WHERE id = $1", [taskId]);
      expect(task.status_id).toBe(statusId);
      expect(task.start_date).toBeNull();
    }
  });

  it("merges into an existing Working on it and repoints every reference", async () => {
    const projectId = await addProject("Merge");
    await addStatus(projectId, "To do", "is_todo", 0);
    const working = await addStatus(projectId, "Working on it", "is_doing", 1, "#abcdef");
    const inProgress = await addStatus(projectId, "In Progress", "is_doing", 2);
    await addStatus(projectId, "Done", "is_done", 3);

    const w1 = await addTask(projectId, working, "w1", 0);
    const w2 = await addTask(projectId, working, "w2", 1);
    const p1 = await addTask(projectId, inProgress, "p1", 0, "2026-01-05T00:00:00Z");
    const p2 = await addTask(projectId, inProgress, "p2", 1);
    const before = await one<{ updated_at: Date }>("SELECT updated_at FROM tasks WHERE id = $1", [p2]);

    await q(
      `INSERT INTO task_status_history (task_id, project_id, status_id, previous_status_id, exited_at)
       VALUES ($1, $2, $3, $4, NOW())`,
      [p1, projectId, inProgress, working]
    );
    await q(
      `INSERT INTO cfd_daily_snapshots (project_id, snapshot_date, status_id, issue_count)
       VALUES ($1, '2026-01-01', $2, 2), ($1, '2026-01-01', $3, 3), ($1, '2026-01-02', $3, 5)`,
      [projectId, working, inProgress]
    );
    const historyBefore = (await one<{ count: string }>("SELECT COUNT(*) AS count FROM task_status_history WHERE project_id = $1", [projectId])).count;

    await runMigration();

    const statuses = await statusesOf(projectId);
    expect(statuses.map(s => s.name)).toEqual(["To do", "Working on it", "Done"]);
    expect(statuses[1]).toMatchObject({ id: working, color_code: "#abcdef", sort_order: 1 });

    const tasks = await q<{ id: string; status_id: string; start_date: Date | null; updated_at: Date }>(
      "SELECT id, status_id, start_date, updated_at FROM tasks WHERE project_id = $1 ORDER BY status_sort_order",
      [projectId]
    );
    // Existing tasks first, moved tasks appended in their own order.
    expect(tasks.map(t => t.id)).toEqual([w1, w2, p1, p2]);
    expect(tasks.every(t => t.status_id === working)).toBe(true);
    // Nothing "happened" to the moved tasks: no automatic start date, no touched timestamp, no history entry.
    expect(tasks[3].start_date).toBeNull();
    expect(tasks[3].updated_at).toEqual(before.updated_at);
    expect(tasks[2].start_date).toEqual(new Date("2026-01-05T00:00:00Z"));
    expect((await one<{ count: string }>("SELECT COUNT(*) AS count FROM task_status_history WHERE project_id = $1", [projectId])).count)
      .toBe(historyBefore);

    const history = await one<{ status_id: string; previous_status_id: string }>(
      "SELECT status_id, previous_status_id FROM task_status_history WHERE task_id = $1 AND exited_at IS NOT NULL",
      [p1]
    );
    expect(history).toEqual({ status_id: working, previous_status_id: working });

    const snapshots = await q<{ day: string; issue_count: number }>(
      `SELECT TO_CHAR(snapshot_date, 'YYYY-MM-DD') AS day, issue_count FROM cfd_daily_snapshots
       WHERE project_id = $1 AND status_id = $2 ORDER BY snapshot_date`,
      [projectId, working]
    );
    expect(snapshots).toEqual([{ day: "2026-01-01", issue_count: 5 }, { day: "2026-01-02", issue_count: 5 }]);

    // The task triggers are back on after the migration.
    const disabled = await one<{ count: string }>(
      "SELECT COUNT(*) AS count FROM pg_trigger WHERE tgrelid = 'tasks'::REGCLASS AND NOT tgisinternal AND tgenabled = 'D'"
    );
    expect(disabled.count).toBe("0");
  });

  it("merges two spellings of the same project into one status", async () => {
    const projectId = await addProject("Two spellings");
    const first = await addStatus(projectId, "In Progress", "is_doing", 1);
    const second = await addStatus(projectId, "Inprogress", "is_doing", 2);
    const a = await addTask(projectId, first, "a", 0);
    const b = await addTask(projectId, second, "b", 0);

    await runMigration();

    const statuses = await statusesOf(projectId);
    expect(statuses.map(s => ({ id: s.id, name: s.name }))).toEqual([{ id: first, name: "Working on it" }]);
    const tasks = await q<{ id: string }>("SELECT id FROM tasks WHERE project_id = $1 AND status_id = $2 ORDER BY status_sort_order", [projectId, first]);
    expect(tasks.map(t => t.id)).toEqual([a, b]);
  });

  it("keeps In Progress when Working on it only exists in another category", async () => {
    const projectId = await addProject("Other category");
    await addStatus(projectId, "Working on it", "is_todo", 0);
    const inProgress = await addStatus(projectId, "In Progress", "is_doing", 1);

    await runMigration();

    const statuses = await statusesOf(projectId);
    expect(statuses.map(s => s.name)).toEqual(["Working on it", "In Progress"]);
    expect(statuses[1].id).toBe(inProgress);
  });

  it("renames Doing in every spelling and keeps id, category, colour and sort order", async () => {
    const projects: Array<{ projectId: string; statusId: string; taskId: string }> = [];
    for (const spelling of ["Doing", "doing", " DOING "]) {
      const projectId = await addProject(`Doing only ${spelling.trim()}`);
      await addStatus(projectId, "To do", "is_todo", 0);
      const statusId = await addStatus(projectId, spelling, "is_doing", 1, "#70a6f3");
      await addStatus(projectId, "Done", "is_done", 2);
      projects.push({ projectId, statusId, taskId: await addTask(projectId, statusId, "doing task", 0) });
    }

    await runMigration();

    for (const { projectId, statusId, taskId } of projects) {
      const statuses = await statusesOf(projectId);
      expect(statuses.map(s => s.name)).toEqual(["To do", "Working on it", "Done"]);
      expect(statuses[1]).toMatchObject({ id: statusId, sort_order: 1, color_code: "#70a6f3", category: "Doing" });
      const task = await one<{ status_id: string; start_date: Date | null }>("SELECT status_id, start_date FROM tasks WHERE id = $1", [taskId]);
      expect(task).toEqual({ status_id: statusId, start_date: null });
    }
  });

  it("merges a project that has both Doing and In Progress into one Working on it", async () => {
    const projectId = await addProject("Doing and In Progress");
    await addStatus(projectId, "To do", "is_todo", 0);
    const doing = await addStatus(projectId, "Doing", "is_doing", 1, "#111111");
    const inProgress = await addStatus(projectId, "In Progress", "is_doing", 2, "#222222");
    await addStatus(projectId, "Done", "is_done", 3);
    const d1 = await addTask(projectId, doing, "d1", 0);
    const p1 = await addTask(projectId, inProgress, "p1", 0);
    const p2 = await addTask(projectId, inProgress, "p2", 1);
    await q(
      `INSERT INTO cfd_daily_snapshots (project_id, snapshot_date, status_id, issue_count)
       VALUES ($1, '2026-02-01', $2, 1), ($1, '2026-02-01', $3, 2)`,
      [projectId, doing, inProgress]
    );

    await runMigration();

    const statuses = await statusesOf(projectId);
    expect(statuses.map(s => s.name)).toEqual(["To do", "Working on it", "Done"]);
    expect(statuses[1]).toMatchObject({ id: doing, color_code: "#111111", sort_order: 1 });
    const tasks = await q<{ id: string; status_id: string; start_date: Date | null }>(
      "SELECT id, status_id, start_date FROM tasks WHERE project_id = $1 ORDER BY status_sort_order",
      [projectId]
    );
    expect(tasks.map(t => t.id)).toEqual([d1, p1, p2]);
    expect(tasks.every(t => t.status_id === doing && t.start_date === null)).toBe(true);
    expect(await q("SELECT 1 FROM task_statuses WHERE id = $1", [inProgress])).toHaveLength(0);
    const snapshot = await one<{ issue_count: number }>(
      "SELECT issue_count FROM cfd_daily_snapshots WHERE project_id = $1 AND status_id = $2",
      [projectId, doing]
    );
    expect(snapshot.issue_count).toBe(3);
  });

  it("merges Doing into an existing Working on it of the same category", async () => {
    const projectId = await addProject("Doing and Working on it");
    const working = await addStatus(projectId, "Working on it", "is_doing", 1, "#abcdef");
    const doing = await addStatus(projectId, "Doing", "is_doing", 2);
    const w1 = await addTask(projectId, working, "w1", 0);
    const d1 = await addTask(projectId, doing, "d1", 0);
    await q(
      `INSERT INTO task_status_history (task_id, project_id, status_id, previous_status_id, exited_at)
       VALUES ($1, $2, $3, NULL, NOW())`,
      [d1, projectId, doing]
    );

    await runMigration();

    const statuses = await statusesOf(projectId);
    expect(statuses.map(s => ({ id: s.id, name: s.name }))).toEqual([{ id: working, name: "Working on it" }]);
    const tasks = await q<{ id: string }>("SELECT id FROM tasks WHERE project_id = $1 AND status_id = $2 ORDER BY status_sort_order", [projectId, working]);
    expect(tasks.map(t => t.id)).toEqual([w1, d1]);
    const history = await one<{ status_id: string }>("SELECT status_id FROM task_status_history WHERE task_id = $1", [d1]);
    expect(history.status_id).toBe(working);
  });

  it("keeps Doing when Working on it only exists in another category", async () => {
    const projectId = await addProject("Doing other category");
    await addStatus(projectId, "Working on it", "is_done", 0);
    const doing = await addStatus(projectId, "Doing", "is_doing", 1);

    await runMigration();

    const statuses = await statusesOf(projectId);
    expect(statuses.map(s => s.name)).toEqual(["Working on it", "Doing"]);
    expect(statuses[1].id).toBe(doing);
  });

  it("leaves other names, the project status, the category and phases alone", async () => {
    const projectId = await addProject("Untouched");
    await addStatus(projectId, "In Review", "is_doing", 1);
    await addStatus(projectId, "Progress report", "is_doing", 2);
    await addStatus(projectId, "Doing it later", "is_todo", 3);
    const phase = await one<{ id: string }>(
      "INSERT INTO project_phases (name, project_id, color_code) VALUES ('Doing', $1, '#a9a9a9') RETURNING id",
      [projectId]
    );

    await runMigration();

    expect((await statusesOf(projectId)).map(s => s.name)).toEqual(["In Review", "Progress report", "Doing it later"]);
    const projectStatus = await one<{ name: string }>(
      "SELECT sps.name FROM projects p JOIN sys_project_statuses sps ON sps.id = p.status_id WHERE p.id = $1",
      [projectId]
    );
    expect(projectStatus.name).toBe("In Progress");
    expect((await one<{ name: string }>("SELECT name FROM sys_task_status_categories WHERE is_doing LIMIT 1")).name).toBe("Doing");
    expect((await one<{ name: string }>("SELECT name FROM project_phases WHERE id = $1", [phase.id])).name).toBe("Doing");
  });

  it("creates Working on it as the default doing status of new projects", async () => {
    await runMigration();

    for (const projectType of ["general", "software"]) {
      const created = await one<{ project: { id: string } }>("SELECT create_project($1::json) AS project", [
        JSON.stringify({ name: `Default ${projectType} ${suffix}`, key: `D${projectType[0].toUpperCase()}${suffix.slice(0, 3)}`, team_id: teamId, user_id: ownerId, color_code: "#70a6f3", project_created_log: "created by @user",
          project_type: projectType,
          status_id: (await one<{ id: string }>("SELECT id FROM sys_project_statuses LIMIT 1")).id,
          health_id: (await one<{ id: string }>("SELECT id FROM sys_project_healths LIMIT 1")).id }),
      ]);
      const names = (await statusesOf(created.project.id)).map(s => s.name);
      expect(names).toContain("Working on it");
      expect(names).not.toContain("Doing");
      expect(names).not.toContain("In Progress");
      const doing = (await statusesOf(created.project.id)).find(s => s.name === "Working on it");
      expect(doing?.category).toBe("Doing");
    }

    const functions = await q<{ proname: string; prosrc: string }>(
      "SELECT proname, prosrc FROM pg_proc WHERE proname IN ('create_project', 'complete_account_setup', 'sys_insert_project_templates', 'get_mapped_status_id')"
    );
    expect(functions.length).toBeGreaterThanOrEqual(4);
    for (const fn of functions) {
      expect(fn.prosrc).not.toMatch(/VALUES \('(Doing|In Progress)', _project_id/);
      if (fn.proname === "get_mapped_status_id") expect(fn.prosrc).toContain("WHEN 'working on it' THEN");
      if (fn.proname === "sys_insert_project_templates") {
        expect(fn.prosrc).toContain("'Working on it', '39db59be-1dba-448b-87f4-3b955ea699d2'");
        // The category lookup is by the category's own name and must stay.
        expect(fn.prosrc).toContain("WHERE name = 'Doing'");
      }
    }
  });

  it("maps In Progress of one project to Working on it of another", async () => {
    const source = await addProject("Map source");
    const destination = await addProject("Map destination");
    const started = await addStatus(source, "Started", "is_done", 0);
    await addStatus(destination, "To do", "is_todo", 0);
    const working = await addStatus(destination, "Working on it", "is_doing", 1);

    await runMigration();

    // "Started" is in another category on purpose: only the synonym list can map it.
    const mapped = await one<{ id: string }>("SELECT get_mapped_status_id($1, $2, $3, NULL) AS id", [started, source, destination]);
    expect(mapped.id).toBe(working);
  });

  it("is idempotent and keeps the automatic start date working", async () => {
    const projectId = await addProject("Idempotent");
    const todo = await addStatus(projectId, "To do", "is_todo", 0);
    const inProgress = await addStatus(projectId, "In Progress", "is_doing", 1);
    const taskId = await addTask(projectId, todo, "auto start", 0);

    await runMigration();
    const definitions = await q<{ def: string }>(
      "SELECT PG_GET_FUNCTIONDEF(oid) AS def FROM pg_proc WHERE proname IN ('create_project', 'get_mapped_status_id') ORDER BY proname"
    );
    await runMigration();
    expect(await q<{ def: string }>(
      "SELECT PG_GET_FUNCTIONDEF(oid) AS def FROM pg_proc WHERE proname IN ('create_project', 'get_mapped_status_id') ORDER BY proname"
    )).toEqual(definitions);
    expect((await statusesOf(projectId)).map(s => s.name)).toEqual(["To do", "Working on it"]);

    // Moving a task into the renamed status still stamps today's start date (trigger of 1794260080000).
    await q("UPDATE tasks SET status_id = $2 WHERE id = $1", [taskId, inProgress]);
    const task = await one<{ start_date: Date | null }>("SELECT start_date FROM tasks WHERE id = $1", [taskId]);
    expect(task.start_date).not.toBeNull();

    await expect(migration.down({ sql: () => undefined })).resolves.toBeUndefined();
  });
});
