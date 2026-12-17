import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";

import db from "../config/db";
import { ServerResponse } from "../models/server-response";
import WorklenzControllerBase from "./worklenz-controller-base";
import HandleExceptions from "../decorators/handle-exceptions";
import { isTaskCreationRestrictedForTask } from "../shared/task-creation-restriction";

export default class TaskdependenciesController extends WorklenzControllerBase {
  @HandleExceptions({
    raisedExceptions: {
      "DEPENDENCY_EXISTS": `Task dependency already exists.`,
      "SELF_DEPENDENCY": `A task cannot depend on itself.`,
      "CIRCULAR_DEPENDENCY": `This dependency would create a circular relationship.`
    }
  })
  public static async saveTaskDependency(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const {task_id, related_task_id, dependency_type } = req.body;

    // Enforce restrict_task_creation: restricted users cannot modify tasks.
    if (await isTaskCreationRestrictedForTask(req.user?.id, task_id)) {
      return res.status(403).send(
        new ServerResponse(false, null, "Task creation is restricted. Please contact admin for access.")
      );
    }

    const q = `SELECT insert_task_dependency($1, $2, $3);`;
    const result = await db.query(q, [task_id, related_task_id, dependency_type]);
    // Bump task updated_at so "Updated X ago" reflects the new dependency
    await db.query(`UPDATE tasks SET updated_at = NOW() WHERE id = $1;`, [task_id]);
    return res.status(200).send(new ServerResponse(true, result.rows));
  }

  @HandleExceptions()
  public static async getTaskDependencies(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { id } = req.params;

    const q = `SELECT 
                    td.id,
                    t2.name AS task_name,
                    td.dependency_type,
                    CONCAT(p.key, '-', t2.task_no) AS task_key,
                    t2.id AS related_task_id,
                    t2.end_date,
                    (SELECT JSON_BUILD_OBJECT('is_done', stsc.is_done, 'is_doing', stsc.is_doing)
                       FROM task_statuses ts
                            INNER JOIN sys_task_status_categories stsc ON stsc.id = ts.category_id
                      WHERE ts.id = t2.status_id) AS status_category,
                    (SELECT ts.name FROM task_statuses ts WHERE ts.id = t2.status_id) AS status_name,
                    (SELECT tmiv.name
                       FROM tasks_assignees ta
                            INNER JOIN team_member_info_view tmiv ON tmiv.team_member_id = ta.team_member_id
                      WHERE ta.task_id = t2.id
                      ORDER BY ta.created_at
                      LIMIT 1) AS assignee_name
                FROM 
                    task_dependencies td
                LEFT JOIN 
                    tasks t ON td.task_id = t.id
                LEFT JOIN 
                    tasks t2 ON td.related_task_id = t2.id
                LEFT JOIN 
                    projects p ON t.project_id = p.id
                WHERE 
                    td.task_id = $1;`;
    const result = await db.query(q, [id]);

    return res.status(200).send(new ServerResponse(true, result.rows));
  }

  public static async deleteById(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const {id} = req.params;

    // Enforce restrict_task_creation: restricted users cannot modify tasks.
    const owning = await db.query(`SELECT task_id FROM task_dependencies WHERE id = $1;`, [id]);
    if (await isTaskCreationRestrictedForTask(req.user?.id, owning.rows[0]?.task_id)) {
      return res.status(403).send(
        new ServerResponse(false, null, "Task creation is restricted. Please contact admin for access.")
      );
    }

    const q = `DELETE FROM task_dependencies WHERE id = $1 RETURNING task_id;`;
    const result = await db.query(q, [id]);
    const [data] = result.rows;
    if (data) {
    // Bump task updated_at so "Updated X ago" reflects the removed dependency
    if (data.task_id) await db.query(`UPDATE tasks SET updated_at = NOW() WHERE id = $1;`, [data.task_id]);
    }
    return res.status(200).send(new ServerResponse(true, result.rows));
  }
}