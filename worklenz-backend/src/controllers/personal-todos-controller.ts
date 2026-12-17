import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";

import db from "../config/db";
import { ServerResponse } from "../models/server-response";
import WorklenzControllerBase from "./worklenz-controller-base";
import HandleExceptions from "../decorators/handle-exceptions";
import {
  cleanTodoPatch,
  isColor,
  isDateOnly,
  isUuid,
  ITodoPatch,
  nextRepeatDate,
  shiftReminder,
  TODO_LIST_NAME_MAX,
  TodoRepeat,
} from "../services/personal-todos/personal-todo-rules";

/** Columns of one to-do as the Todo List page reads it. $2 is the team, for the linked task. */
const TODO_COLUMNS = `
  ptl.id, ptl.name, ptl.done, ptl.done_at, ptl.created_at, ptl.updated_at,
  ptl.due_date::TEXT AS due_date, ptl.remind_at, ptl.repeat, ptl.important, ptl.pinned,
  ptl.list_id, ptl.notes, ptl.steps, ptl.sort_order, ptl.task_id,
  (SELECT JSON_BUILD_OBJECT(
            'id', t.id, 'name', t.name, 'project_id', p.id, 'project_name', p.name,
            'project_color', p.color_code, 'key', p.key || '-' || t.task_no)
     FROM tasks t
            JOIN projects p ON p.id = t.project_id
    WHERE t.id = ptl.task_id
      AND p.team_id = $2
      AND t.archived IS FALSE) AS task`;

const LIST_COLUMNS = `id, name, color_code, sort_order`;

/** Only these columns are written from a cleaned patch (never from raw request keys). */
const WRITABLE: (keyof ITodoPatch)[] = [
  "name", "due_date", "remind_at", "repeat", "important", "pinned", "list_id", "notes", "steps", "task_id", "sort_order",
];

export default class PersonalTodosController extends WorklenzControllerBase {
  private static today(req: IWorkLenzRequest): string {
    const value = req.query?.today ?? req.body?.today;
    return isDateOnly(value) ? value : new Date().toISOString().slice(0, 10);
  }

  private static async listBelongsToUser(listId: string, userId: string): Promise<boolean> {
    const result = await db.query(`SELECT 1 FROM personal_todo_lists WHERE id = $1 AND user_id = $2;`, [listId, userId]);
    return !!result.rowCount;
  }

  private static async taskInTeam(taskId: string, teamId: string): Promise<boolean> {
    const result = await db.query(
      `SELECT 1 FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.id = $1 AND p.team_id = $2;`,
      [taskId, teamId]
    );
    return !!result.rowCount;
  }

  /** Drops a list or task the user can't use, so a stale id never links someone else's data. */
  private static async checkLinks(patch: ITodoPatch, userId: string, teamId: string | undefined) {
    if (patch.list_id && !(await this.listBelongsToUser(patch.list_id, userId))) delete patch.list_id;
    if (patch.task_id && (!teamId || !(await this.taskInTeam(patch.task_id, teamId)))) delete patch.task_id;
  }

  private static async readTodo(id: string, userId: string, teamId: string | undefined) {
    const result = await db.query(
      `SELECT ${TODO_COLUMNS} FROM personal_todo_list ptl WHERE ptl.id = $1 AND ptl.user_id = $3;`,
      [id, teamId ?? null, userId]
    );
    return result.rows[0] ?? null;
  }

  @HandleExceptions()
  public static async get(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const userId = req.user?.id as string;
    const teamId = req.user?.team_id ?? null;
    const today = this.today(req);

    const [todos, lists, dueTasks] = await Promise.all([
      db.query(
        `SELECT ${TODO_COLUMNS}
           FROM personal_todo_list ptl
          WHERE ptl.user_id = $1
            AND ptl.deleted_at IS NULL
            AND (ptl.done IS FALSE OR ptl.done_at >= CURRENT_TIMESTAMP - INTERVAL '35 days')
          ORDER BY ptl.done, ptl.sort_order, ptl.created_at DESC
          LIMIT 1500;`,
        [userId, teamId]
      ),
      db.query(`SELECT ${LIST_COLUMNS} FROM personal_todo_lists WHERE user_id = $1 ORDER BY sort_order, created_at;`, [userId]),
      teamId
        ? db.query(
          `SELECT COUNT(DISTINCT t.id)::INT AS count
             FROM tasks t
                    JOIN projects p ON p.id = t.project_id
                    JOIN tasks_assignees ta ON ta.task_id = t.id
                    JOIN team_members tm ON tm.id = ta.team_member_id
            WHERE tm.user_id = $2
              AND p.team_id = $1
              AND t.archived IS FALSE
              AND t.end_date::DATE = $3::DATE
              AND t.status_id IN (SELECT ts.id
                                    FROM task_statuses ts
                                           JOIN sys_task_status_categories c ON c.id = ts.category_id
                                   WHERE c.is_done IS FALSE)
              AND NOT EXISTS(SELECT 1 FROM archived_projects ap WHERE ap.project_id = p.id AND ap.user_id = $2);`,
          [teamId, userId, today]
        )
        : Promise.resolve({ rows: [{ count: 0 }] }),
    ]);

    return res.status(200).send(new ServerResponse(true, {
      todos: todos.rows,
      lists: lists.rows,
      due_tasks_today: dueTasks.rows[0]?.count ?? 0,
    }));
  }

  @HandleExceptions()
  public static async create(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const userId = req.user?.id as string;
    const teamId = req.user?.team_id;
    const patch = cleanTodoPatch(req.body);
    if (!patch.name) return res.status(200).send(new ServerResponse(false, null, "Name is required"));
    await this.checkLinks(patch, userId, teamId);

    const columns = WRITABLE.filter(key => patch[key] !== undefined);
    const values = columns.map(key => (key === "steps" ? JSON.stringify(patch.steps) : patch[key]));
    const placeholders = columns.map((key, i) => (key === "steps" ? `$${i + 3}::JSONB` : `$${i + 3}`));

    const result = await db.query(
      `INSERT INTO personal_todo_list (user_id, color_code, index${columns.map(c => `, ${c}`).join("")})
       VALUES ($1, $2, (SELECT COALESCE(MAX(index), 0) + 1 FROM personal_todo_list)${placeholders.map(p => `, ${p}`).join("")})
       RETURNING id;`,
      [userId, "#767676", ...values]
    );
    const todo = await this.readTodo(result.rows[0].id, userId, teamId);
    return res.status(200).send(new ServerResponse(true, todo));
  }

  /** Creates the next copy of a repeating to-do once (a second tick before undo does nothing). */
  public static async spawnRepeat(id: string, userId: string, today: string): Promise<string | null> {
    const source = await db.query(
      `SELECT id, name, due_date::TEXT AS due_date, remind_at, repeat, important, pinned, list_id, notes, steps, task_id, sort_order
         FROM personal_todo_list
        WHERE id = $1 AND user_id = $2 AND repeat IS NOT NULL AND deleted_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM personal_todo_list c WHERE c.repeat_from_id = $1 AND c.deleted_at IS NULL);`,
      [id, userId]
    );
    const row = source.rows[0];
    if (!row) return null;

    const nextDate = nextRepeatDate(row.repeat as TodoRepeat, row.due_date, today);
    const remindAt = shiftReminder(row.remind_at ? new Date(row.remind_at).toISOString() : null, row.due_date, nextDate);
    const steps = (Array.isArray(row.steps) ? row.steps : []).map((s: { id: string; name: string }) => ({ ...s, done: false }));

    const inserted = await db.query(
      `INSERT INTO personal_todo_list (user_id, color_code, index, name, due_date, remind_at, repeat, important, pinned,
                                       list_id, notes, steps, task_id, sort_order, repeat_from_id)
       VALUES ($1, '#767676', (SELECT COALESCE(MAX(index), 0) + 1 FROM personal_todo_list), $2, $3, $4, $5, $6, $7,
               $8, $9, $10::JSONB, $11, $12, $13)
       RETURNING id;`,
      [userId, row.name, nextDate, remindAt, row.repeat, row.important, row.pinned, row.list_id, row.notes,
        JSON.stringify(steps), row.task_id, row.sort_order, row.id]
    );
    return inserted.rows[0]?.id ?? null;
  }

  @HandleExceptions()
  public static async update(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const userId = req.user?.id as string;
    const teamId = req.user?.team_id;
    const id = req.params.id;
    if (!isUuid(id)) return res.status(400).send(new ServerResponse(false, null, "Invalid id"));

    const patch = cleanTodoPatch(req.body);
    await this.checkLinks(patch, userId, teamId);

    const sets: string[] = [];
    const values: unknown[] = [id, userId];
    for (const key of WRITABLE) {
      if (patch[key] === undefined) continue;
      values.push(key === "steps" ? JSON.stringify(patch.steps) : patch[key]);
      sets.push(`${key} = $${values.length}${key === "steps" ? "::JSONB" : ""}`);
    }
    if (patch.remind_at !== undefined) sets.push(`reminded_at = NULL`);
    if (patch.done !== undefined) {
      values.push(patch.done);
      sets.push(`done = $${values.length}`, `done_at = CASE WHEN $${values.length} THEN COALESCE(done_at, CURRENT_TIMESTAMP) END`);
    }
    if (!sets.length) return res.status(200).send(new ServerResponse(true, await this.readTodo(id, userId, teamId)));

    const updated = await db.query(
      `UPDATE personal_todo_list SET ${sets.join(", ")}, updated_at = CURRENT_TIMESTAMP
        WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL
        RETURNING id;`,
      values
    );
    if (!updated.rowCount) return res.status(404).send(new ServerResponse(false, null, "Not found"));

    let spawnedId: string | null = null;
    if (patch.done === true) {
      spawnedId = await this.spawnRepeat(id, userId, this.today(req));
    } else if (patch.done === false) {
      // Undo a tick on a repeating to-do: take back the copy it made, unless that copy was already used.
      await db.query(
        `UPDATE personal_todo_list SET deleted_at = CURRENT_TIMESTAMP
          WHERE repeat_from_id = $1 AND user_id = $2 AND done IS FALSE AND deleted_at IS NULL;`,
        [id, userId]
      );
    }

    const todo = await this.readTodo(id, userId, teamId);
    const spawned = spawnedId ? await this.readTodo(spawnedId, userId, teamId) : null;
    return res.status(200).send(new ServerResponse(true, { todo, spawned }));
  }

  @HandleExceptions()
  public static async remove(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    if (!isUuid(req.params.id)) return res.status(400).send(new ServerResponse(false, null, "Invalid id"));
    await db.query(
      `UPDATE personal_todo_list SET deleted_at = CURRENT_TIMESTAMP WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL;`,
      [req.params.id, req.user?.id]
    );
    return res.status(200).send(new ServerResponse(true, null));
  }

  @HandleExceptions()
  public static async restore(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    if (!isUuid(req.params.id)) return res.status(400).send(new ServerResponse(false, null, "Invalid id"));
    await db.query(
      `UPDATE personal_todo_list SET deleted_at = NULL WHERE id = $1 AND user_id = $2;`,
      [req.params.id, req.user?.id]
    );
    return res.status(200).send(new ServerResponse(true, await this.readTodo(req.params.id, req.user?.id as string, req.user?.team_id)));
  }

  /** Moves several to-dos to one day (Move all to today, leftovers from last week); reminders move with them. */
  @HandleExceptions()
  public static async move(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter(isUuid).slice(0, 500) : [];
    const dueDate = req.body?.due_date;
    if (!ids.length || !isDateOnly(dueDate)) return res.status(400).send(new ServerResponse(false, null, "Invalid request"));
    await db.query(
      `UPDATE personal_todo_list
          SET remind_at   = CASE
                              WHEN remind_at IS NULL THEN NULL
                              ELSE remind_at + (($3::DATE - COALESCE(due_date, remind_at::DATE)) * INTERVAL '1 day')
                            END,
              reminded_at = NULL,
              due_date    = $3::DATE,
              updated_at  = CURRENT_TIMESTAMP
        WHERE id = ANY($1::UUID[]) AND user_id = $2 AND deleted_at IS NULL AND done IS FALSE;`,
      [ids, req.user?.id, dueDate]
    );
    return res.status(200).send(new ServerResponse(true, null));
  }

  @HandleExceptions()
  public static async createList(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, TODO_LIST_NAME_MAX) : "";
    if (!name) return res.status(200).send(new ServerResponse(false, null, "Name is required"));
    const color = isColor(req.body?.color_code) ? req.body.color_code : "#1677ff";
    const result = await db.query(
      `INSERT INTO personal_todo_lists (user_id, name, color_code) VALUES ($1, $2, $3) RETURNING ${LIST_COLUMNS};`,
      [req.user?.id, name, color]
    );
    return res.status(200).send(new ServerResponse(true, result.rows[0]));
  }

  @HandleExceptions()
  public static async updateList(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    if (!isUuid(req.params.id)) return res.status(400).send(new ServerResponse(false, null, "Invalid id"));
    const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, TODO_LIST_NAME_MAX) : null;
    const color = isColor(req.body?.color_code) ? req.body.color_code : null;
    const result = await db.query(
      `UPDATE personal_todo_lists
          SET name = COALESCE(NULLIF($3, ''), name), color_code = COALESCE($4, color_code)
        WHERE id = $1 AND user_id = $2
        RETURNING ${LIST_COLUMNS};`,
      [req.params.id, req.user?.id, name, color]
    );
    return res.status(200).send(new ServerResponse(true, result.rows[0] ?? null));
  }

  @HandleExceptions()
  public static async deleteList(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    if (!isUuid(req.params.id)) return res.status(400).send(new ServerResponse(false, null, "Invalid id"));
    // Its to-dos stay; they just lose the list (ON DELETE SET NULL).
    await db.query(`DELETE FROM personal_todo_lists WHERE id = $1 AND user_id = $2;`, [req.params.id, req.user?.id]);
    return res.status(200).send(new ServerResponse(true, null));
  }
}
