import { verifyNonGuestTaskAccessSocket } from "../authorization";
import {Server, Socket} from "socket.io";

import db from "../../config/db";
import {TASK_STATUS_COLOR_ALPHA, UNMAPPED} from "../../shared/constants";
import {SocketEvents} from "../events";
import {getLoggedInUserIdFromSocket, log_error, notifyProjectUpdates, emitToTaskVisibleProjectMembers} from "../util";
import {getColor} from "../../shared/utils";
import { getTaskPhaseDetails, logPhaseChange } from "../../services/activity-logs/activity-logs.service";
import {getAssignees, runAssignOrRemove} from "./on-quick-assign-or-remove";
import WorklenzControllerBase from "../../controllers/worklenz-controller-base";
import { isAssigneeScopeEditRestrictedForTask } from "../../shared/assignee-task-scope";
import { advanceBacklogIssuesToTodo } from "../../shared/software-sprint-utils";
import { RESTRICTED_TASK_FIELDS, rejectRestrictedFieldChangeSocket } from "../../shared/task-edit-restrictions";

async function autoAssignPhaseAssignee(
  io: Server,
  socket: Socket,
  taskId: string,
  phaseId: string,
  previousPhaseId: string | null
): Promise<void> {
  try {
    // Fetch project info and phase_assignees_enabled flag
    const projectCheckQ = `
      SELECT
        p.phase_assignees_enabled,
        t.project_id,
        p.team_id
      FROM tasks t
      JOIN projects p ON p.id = t.project_id
      WHERE t.id = $1;
    `;
    const projectResult = await db.query(projectCheckQ, [taskId]);
    if (projectResult.rows.length === 0 || !projectResult.rows[0].phase_assignees_enabled) {
      return; // feature off
    }

    const { project_id, team_id } = projectResult.rows[0];

    // Fetch new phase assignees first so we don't remove anyone who is also assigned to the new phase
    const newAssigneesQ = `
      SELECT DISTINCT
        pm.team_member_id AS team_member_id,
        tm.user_id        AS reporter_user_id
      FROM project_phases pp
      JOIN project_phase_assignees ppa ON ppa.phase_id = pp.id
      JOIN project_members pm
        ON pm.project_id = pp.project_id
       AND pm.team_member_id = ppa.team_member_id
      JOIN team_members tm ON tm.id = pm.team_member_id
      WHERE pp.id = $1
        AND pp.project_id = $2;
    `;
    const newAssigneesResult = await db.query(newAssigneesQ, [phaseId, project_id]);
    const newAssignees = newAssigneesResult.rows as Array<{
      team_member_id: string;
      reporter_user_id: string | null;
    }>;
    const newAssigneeIdSet = new Set(newAssignees.map(a => a.team_member_id));

    // Step 1: Remove previous phase's default assignees (except anyone also in the new phase)
    let changedAssignees = false;
    if (previousPhaseId) {
      const prevPhaseQ = `
        SELECT DISTINCT pm.team_member_id
        FROM project_phases pp
        JOIN project_phase_assignees ppa ON ppa.phase_id = pp.id
        JOIN project_members pm
          ON pm.project_id = pp.project_id
         AND pm.team_member_id = ppa.team_member_id
        WHERE pp.id = $1
          AND pp.project_id = $2;
      `;
      const prevPhaseResult = await db.query(prevPhaseQ, [previousPhaseId, project_id]);

      for (const row of prevPhaseResult.rows as Array<{ team_member_id: string }>) {
        const prevAssigneeId = row.team_member_id;
        if (!prevAssigneeId || newAssigneeIdSet.has(prevAssigneeId)) continue;

        const hasAssigneeRes = await db.query(
          `SELECT 1 FROM tasks_assignees WHERE task_id = $1 AND team_member_id = $2 LIMIT 1;`,
          [taskId, prevAssigneeId]
        );
        if (hasAssigneeRes.rows.length > 0) {
          await runAssignOrRemove(
            {
              task_id: taskId,
              team_member_id: prevAssigneeId,
              project_id,
            },
            false
          );
          changedAssignees = true;
          console.log(`[Phase Auto-Assign] Removed previous phase assignee ${prevAssigneeId} from task ${taskId}`);
        }
      }
    }

    // Step 2: Assign all of the new phase's default assignees
    for (const assignee of newAssignees) {
      if (!assignee.team_member_id) continue;
      await runAssignOrRemove(
        {
          team_member_id: assignee.team_member_id,
          project_id,
          task_id: taskId,
          reporter_id: assignee.reporter_user_id || getLoggedInUserIdFromSocket(socket),
        },
        true
      );
      changedAssignees = true;
      console.log(`[Phase Auto-Assign] Assigned new phase assignee ${assignee.team_member_id} to task ${taskId}`);
    }

    if (!changedAssignees) return;

    const primaryTeamMemberId = newAssignees[0]?.team_member_id || null;

    // Bump task updated_at
    await db.query(`UPDATE tasks SET updated_at = NOW() WHERE id = $1;`, [taskId]);

    // Fetch updated assignees for real-time board update
    const assignees = await getAssignees(taskId);
    const names = WorklenzControllerBase.createTagList(assignees);

    // Emit so every connected client updates the task card immediately
    socket.emit(SocketEvents.QUICK_ASSIGNEES_UPDATE.toString(), {
      id: taskId,
      parent_task: null,
      assignees,
      names,
      mode: 0, // assign
      team_member_id: primaryTeamMemberId,
    });

    // Also broadcast to other clients in the project room who can see this task
    await emitToTaskVisibleProjectMembers(
      socket,
      project_id,
      taskId,
      SocketEvents.QUICK_ASSIGNEES_UPDATE.toString(),
      {
        id: taskId,
        parent_task: null,
        assignees,
        names,
        mode: 0,
        team_member_id: primaryTeamMemberId,
      },
      { excludeSocketId: socket.id }
    );  } catch (err) {
    log_error("Error in autoAssignPhaseAssignee: " + err);
    // Non-fatal — don't propagate, the phase change itself already succeeded
  }
}

export async function on_task_phase_change(_io: Server, socket: Socket, body?: any) {
  try {
    if (!body?.task_id) return;
    if (!(await verifyNonGuestTaskAccessSocket(socket, body.task_id))) return;

    // Members cannot change dates, assignees, labels, phase or priority (task-edit-restrictions.ts).
    if (await rejectRestrictedFieldChangeSocket(socket, getLoggedInUserIdFromSocket(socket), body.task_id, RESTRICTED_TASK_FIELDS.PHASE)) return;

    if (await isAssigneeScopeEditRestrictedForTask(getLoggedInUserIdFromSocket(socket), body.task_id)) {
      return;
    }

    const q2 = `SELECT handle_on_task_phase_change($1, $2) AS res;`;

    const phaseId = !body.phase_id || (body.phase_id === UNMAPPED) ? null : body.phase_id;

    const task_data = await getTaskPhaseDetails(body.task_id);
    const previousPhaseId = task_data.phase_id || null; // Get phase before change

    const result = await db.query(q2, [body.task_id, phaseId]);
    const [d] = result.rows;
    const changeResponse = d.res;

    // Bump task updated_at so "Updated X ago" reflects the phase change
    await db.query(`UPDATE tasks SET updated_at = NOW() WHERE id = $1;`, [body.task_id]);

    if (phaseId) {
      try {
        await advanceBacklogIssuesToTodo([body.task_id]);
      } catch (advanceError) {
        log_error(advanceError);
      }
    }

    changeResponse.color_code = changeResponse.color_code
      ? changeResponse.color_code : getColor(changeResponse.name) + TASK_STATUS_COLOR_ALPHA;

    // Get phase name if not in changeResponse
    let phaseName: string | null = changeResponse.name || null;
    if (phaseId && !phaseName) {
      const phaseQuery = await db.query(
        `SELECT name FROM project_phases WHERE id = $1`,
        [phaseId]
      );
      if (phaseQuery.rows.length > 0) {
        phaseName = phaseQuery.rows[0].name;
      }
    }

    // Emit TASK_PHASE_CHANGE event for the parent task
    socket.emit(SocketEvents.TASK_PHASE_CHANGE.toString(), {
      id: body.phase_id,
      task_id: body.task_id,
      parent_task: body.parent_task,
      color_code: changeResponse.color_code,
      status_id: body.status_id,
      name: phaseName
    });

    // Emit TASK_PHASE_CHANGE for cascaded subtasks (bounded — large trees must not fan out unbounded emits)
    // cascaded_subtasks is an array of {task_id, phase_id, phase_name, phase_color}
    const MAX_CASCADED_PHASE_SOCKET_EMITS = 100;
    const cascadedSubtasks = Array.isArray(changeResponse.cascaded_subtasks)
      ? changeResponse.cascaded_subtasks
      : [];
    const cascadedToEmit = cascadedSubtasks.slice(0, MAX_CASCADED_PHASE_SOCKET_EMITS);
    for (const cascadedTask of cascadedToEmit) {
      socket.emit(SocketEvents.TASK_PHASE_CHANGE.toString(), {
        id: cascadedTask.phase_id,
        task_id: cascadedTask.task_id,
        parent_task: body.task_id,
        color_code: cascadedTask.phase_color || getColor(cascadedTask.phase_name) + TASK_STATUS_COLOR_ALPHA,
        status_id: body.status_id,
        name: cascadedTask.phase_name,
        is_cascaded: true
      });
    }
    if (cascadedSubtasks.length > MAX_CASCADED_PHASE_SOCKET_EMITS) {
      socket.emit(SocketEvents.TASK_PHASE_CHANGE.toString(), {
        id: body.phase_id,
        task_id: body.task_id,
        parent_task: body.parent_task,
        color_code: changeResponse.color_code,
        status_id: body.status_id,
        name: phaseName,
        is_cascaded: true,
        cascade_truncated: true,
        cascaded_count: cascadedSubtasks.length
      });
    }

    // Auto-assign the phase default assignee if feature is enabled
    // Pass both new phaseId and previous phase ID for removal logic
    if (phaseId) {
      await autoAssignPhaseAssignee(_io, socket, body.task_id, phaseId, previousPhaseId);
    }

    logPhaseChange({
      task_id: body.task_id,
      socket,
      new_value: phaseId ? phaseId : null,
      old_value: previousPhaseId
    });

    void notifyProjectUpdates(socket, body.task_id);
  } catch (error) {
    log_error(error);
  }
}
