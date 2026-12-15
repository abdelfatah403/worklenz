import { verifyNonGuestTaskAccessSocket } from "../authorization";
import {Server, Socket} from "socket.io";
import db from "../../config/db";
import WorklenzControllerBase from "../../controllers/worklenz-controller-base";
import {NotificationsService} from "../../services/notifications/notifications.service";
import {getColor} from "../../shared/utils";
import {SocketEvents} from "../events";

import {getLoggedInUserIdFromSocket, notifyProjectUpdates} from "../util";
import {logMemberAssignment} from "../../services/activity-logs/activity-logs.service";
import { ExternalNotificationsService } from "../../services/external-notifications.service";
import { log_error } from "../../shared/utils";
import { isTaskCreationRestrictedForTask } from "../../shared/task-creation-restriction";
import { isAssigneeScopeEditRestrictedForTask } from "../../shared/assignee-task-scope";
import { IO } from "../../shared/io";
import {
  isApprovedState,
  RESTRICTED_TASK_FIELDS,
  rejectAssigneesOutsideOwnTeamSocket,
  rejectRestrictedFieldChangeSocket,
} from "../../shared/task-edit-restrictions";

export interface ITaskAssignee {
  team_member_id?: string;
  project_member_id?: string;
  name?: string;
  avatar_url?: string;
  user_id?: string;
}

export async function getAssignees(taskId: string): Promise<ITaskAssignee[]> {
  const result1 = await db.query("SELECT get_task_assignees($1) AS assignees;", [taskId]);
  const [d] = result1.rows;
  const assignees = d.assignees || [];

  assignees.forEach((a: any) => a.color_code = getColor(a.name));

  return assignees;
}

export async function getTeamMembers(teamId: string) {
  const result = await db.query("SELECT get_team_members($1, NULL) AS members;", [teamId]);
  const [data] = result.rows;
  return data?.members || [];
}

export async function runAssignOrRemove(data: any, isAssignment = false) {
  const q = isAssignment
    ? "SELECT create_task_assignee($1, $2, $3, $4) AS data;"
    : `SELECT remove_task_assignee($1, $2, $3) AS data;`;

  const params = isAssignment
    ? [data.team_member_id, data.project_id, data.task_id, data.reporter_id]
    : [data.task_id, data.team_member_id, data.project_id];

  const result = await db.query(q, params);
  const [assignment] = result.rows;

  return assignment.data as {
    user_id: string;
    team_id: string;
    task_id?: string;
    project_member_id?: string;
    team_member_id?: string;
  } || null;
}

/**
 * A task assigned to a Team Lead or Head is approved by a database trigger (tasks_assignees). Tell the
 * open boards so the Approval column updates without a reload.
 */
async function emitApprovalSetByAssignment(taskId: string, projectId: string, assigneeUserId: string) {
  try {
    const result = await db.query(
      `SELECT t.approval_state, t.approved_by, u.name AS approved_by_name, t.approved_at
       FROM tasks t
       LEFT JOIN users u ON u.id = t.approved_by
       WHERE t.id = $1`,
      [taskId]
    );
    const row = result.rows[0];
    if (!row || row.approved_by !== assigneeUserId || !isApprovedState(row.approval_state)) return;

    IO.emitToProjectRoom(projectId, SocketEvents.TASK_APPROVAL_CHANGE, {
      task_id: taskId,
      project_id: projectId,
      approval_state: row.approval_state,
      approved_by: row.approved_by,
      approved_by_name: row.approved_by_name || null,
      approved_at: row.approved_at ? new Date(row.approved_at).toISOString() : null,
    });
  } catch (error) {
    log_error(error);
  }
}

export async function on_quick_assign_or_remove(_io: Server, socket: Socket, data?: string) {
  try {
    const body = JSON.parse(data as string);
    if (!(await verifyNonGuestTaskAccessSocket(socket, body.task_id))) return;
    const isAssign = body.mode == 0;
    const userId = getLoggedInUserIdFromSocket(socket);

    // Members cannot assign or unassign anyone, themselves included (task-edit-restrictions.ts).
    if (await rejectRestrictedFieldChangeSocket(socket, userId, body.task_id, RESTRICTED_TASK_FIELDS.ASSIGNEES)) return;
    // A Team Lead / Head only assigns themselves and their own team (task-edit-restrictions.ts, D).
    if (isAssign && await rejectAssigneesOutsideOwnTeamSocket(socket, userId, body.task_id, [body.team_member_id])) return;

    // Check restrict_task_creation before allowing assignment changes
    if (isAssign && await isTaskCreationRestrictedForTask(userId, body.task_id)) {
      socket.emit(SocketEvents.QUICK_ASSIGNEES_UPDATE.toString(), {
        error: true,
        message: "Task assignment is restricted to Admins, Team Leads, and Project Managers only."
      });
      return;
    }

    // TVR-13: parent-context viewers cannot change assignees on the parent
    if (await isAssigneeScopeEditRestrictedForTask(userId, body.task_id)) {
      socket.emit(SocketEvents.QUICK_ASSIGNEES_UPDATE.toString(), {
        error: true,
        message: "This task is read-only.",
      });
      return;
    }

    // Assignment context must come from the task, not the client payload.
    // Several callers span multiple projects and some omit `team_id`; trusting
    // their cached values can create/look up members in the wrong project.
    const taskContextResult = await db.query(
      `SELECT tasks.project_id, projects.team_id
       FROM tasks
       INNER JOIN projects ON projects.id = tasks.project_id
       WHERE tasks.id = $1`,
      [body.task_id]
    );
    const taskContext = taskContextResult.rows[0];

    if (!taskContext) {
      log_error('QUICK_ASSIGNEES_UPDATE called for an unknown task', body);
      socket.emit(SocketEvents.QUICK_ASSIGNEES_UPDATE.toString(), {
        error: true,
        message: 'Task assignment context could not be resolved',
      });
      return;
    }

    body.project_id = taskContext.project_id;
    body.team_id = taskContext.team_id;

    const assignment = await runAssignOrRemove(body, isAssign);
    if (isAssign && assignment?.user_id) {
      await emitApprovalSetByAssignment(body.task_id, body.project_id, assignment.user_id);
    }

    // Bump task updated_at so "Updated X ago" reflects the assignment change
    await db.query(`UPDATE tasks SET updated_at = NOW() WHERE id = $1;`, [body.task_id]);

    const assignees = await getAssignees(body.task_id);
    const members = await getTeamMembers(body.team_id);
    // for inline display
    const names = WorklenzControllerBase.createTagList(assignees);

    const type = isAssign ? "ASSIGN" : "UNASSIGN";

    logMemberAssignment({
      task_id: body.task_id,
      socket,
      new_value: body.team_member_id,
      old_value: null,
      assign_type: type
    });

    if (assignment && userId !== assignment.user_id) {
      NotificationsService.createTaskUpdate(
        type,
        userId as string,
        body.task_id,
        assignment.user_id,
        assignment.team_id
      );

    }
    notifyProjectUpdates(socket, body.task_id);

    const res = {
      id: body.task_id,
      parent_task: body.parent_task,
      members,
      assignees,
      names,
      assignee_names: names,
      mode: body.mode,
      team_member_id: body.team_member_id,
    };
    // Ack before external notifications: those make outbound Slack/Teams HTTP calls,
    // and the client keeps the card's avatars stale until this ack lands.
    socket.emit(SocketEvents.QUICK_ASSIGNEES_UPDATE.toString(), res);

    // Send external notifications (Slack, Teams) only for assignments
    if (isAssign) {
      try {
        const userQuery = `SELECT name FROM users WHERE id = $1`;
        const userResult = await db.query(userQuery, [userId]);
        const userName = userResult.rows[0]?.name || "Unknown User";
        
        const projectQuery = `SELECT project_id FROM tasks WHERE id = $1`;
        const projectResult = await db.query(projectQuery, [body.task_id]);
        const projectId = projectResult.rows[0]?.project_id;
        
        if (projectId) {
          await ExternalNotificationsService.sendExternalNotifications(
            projectId,
            body.task_id,
            "task_assigned",
            userName,
            undefined,
            userId
          );
        }
      } catch (notifError) {
        log_error("Error sending external notifications:", notifError);
        // Don't throw - continue even if notifications fail
      }
    }
    return;
  } catch (error) {
    log_error(error);
  }

  socket.emit(SocketEvents.QUICK_ASSIGNEES_UPDATE.toString(), null);
}

export async function assignMemberIfNot(taskId: string, userId: string, teamId: string, io: Server, socket: Socket) {
  try {
    const q = `
      SELECT
        team_member_id,
        (SELECT project_id FROM tasks WHERE id = $1) as project_id,
        (SELECT parent_task_id FROM tasks WHERE id = $1) as parent_task_id
      FROM team_member_info_view WHERE user_id = $2 AND team_id = $3
    `;

    const result = await db.query(q, [taskId, userId, teamId]);
    const [data] = result.rows;

    if (!data) {
      // User is not a member of this team - this is normal for admins or viewers
      // Silently return without logging as this is expected behavior
      return;
    }

    const body = {
      team_member_id: data.team_member_id,
      project_id: data.project_id,
      task_id: taskId,
      reporter_id: userId,
      mode: 0,
      parent_task: data.parent_task_id
    };

    await on_quick_assign_or_remove(io, socket, JSON.stringify(body));

  } catch (e) {
    log_error(e);
  }
}
