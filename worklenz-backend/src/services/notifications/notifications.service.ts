import db from "../../config/db";
import { IO } from "../../shared/io";
import { htmlToPlainText, log_error, sanitizePlainText } from "../../shared/utils";
import { SocketEvents } from "../../socket.io/events";
import { ICreateNotificationRequest, IReceiver } from "./interfaces";
import WorklenzNotification from "./notification";
import { sendInvitationEmail } from "../../shared/email-templates";
import { IPassportSession } from "../../interfaces/passport-session";
import { NotificationTypes } from "./notification-types";
import { WebPushService } from "./web-push.service";
import { isWantedInApp } from "./notification-preferences";

export class NotificationsService {
  public static TYPE_POP = 1;
  public static TYPE_EMAIL = 2;

  private static isAllowPopup(type: number) {
    return type & this.TYPE_POP;
  }

  private static isAllowEmail(type: number) {
    return type & this.TYPE_EMAIL;
  }

  private static isAllowBoth(type: number) {
    return this.isAllowPopup(type) && this.isAllowEmail(type);
  }

  public static async createTaskUpdate(
    type: string,
    reporterId: string,
    taskId: string,
    userId: string,
    teamId: string,
  ) {
    if (!userId || !taskId) return;
    try {
      const q =
        "SELECT notify_task_assignment_update($1, $2, $3, $4, $5) AS receiver;";
      const result = await db.query(q, [
        type,
        reporterId,
        taskId,
        userId,
        teamId,
      ]);
      const [data] = result.rows;
      const receiver = data.receiver || {};

      if (receiver?.receiver_socket_id && reporterId !== userId) {
        NotificationsService.sendNotification({
          ...receiver,
          receiver_user_id: userId,
        });
      }
    } catch (error) {
      log_error(error);
    }
  }

  /**
   * Send a "phase_task_assigned" in-app notification to the next phase's assignee.
   * Message: "A task has been assigned to you in [Phase Name]: [Task Name]"
   *
   * - Creates an in-app bell notification immediately
   * - Queues a task_updates row so the email cron job sends an email within ~10 min
   * - Pushes real-time socket NOTIFICATIONS_UPDATE so the bell updates instantly
   */
  public static async sendPhaseTaskAssignedNotification(params: {
    reporterUserId: string;
    assigneeUserId: string;
    taskId: string;
    taskName: string;
    phaseName: string;
    projectId: string;
    teamId: string;
  }): Promise<void> {
    const { reporterUserId, assigneeUserId, taskId, taskName, phaseName, projectId, teamId } = params;
    if (!assigneeUserId || !taskId || reporterUserId === assigneeUserId) return;
    try {
      const safePhaseName = sanitizePlainText(phaseName);
      const safeTaskName = sanitizePlainText(taskName);
      const message = `A task has been assigned to you in <b>${safePhaseName}</b>: <b>${safeTaskName}</b>`;

      const messageKey = "notifications.phaseTaskAssigned";
      const messageParams = { phase: safePhaseName, task: safeTaskName };

      // 1. In-app bell notification
      await db.query(`SELECT create_notification($1, $2, $3, $4, $5, $6, $7, $8) AS res;`,
        [assigneeUserId, teamId, taskId, projectId, message, messageKey, JSON.stringify(messageParams), "PHASE_TASK_ASSIGNED"]);

      // 2. Email queue (cron picks up within 10 min via get_task_updates)
      await db.query(
        `INSERT INTO task_updates (type, reporter_id, task_id, user_id, team_id, project_id)
         VALUES ($1, $2, $3, $4, $5, $6);`,
        [NotificationTypes.PHASE_TASK_ASSIGNED, reporterUserId, taskId, assigneeUserId, teamId, projectId]
      );

      // 3. Real-time socket push
      const socketResult = await db.query(`SELECT socket_id FROM users WHERE id = $1;`, [assigneeUserId]);
      const receiverSocketId = socketResult.rows[0]?.socket_id;
      if (receiverSocketId) {
        const projectResult = await db.query(
          `SELECT p.name AS project_name, p.color_code FROM projects p WHERE p.id = $1;`, [projectId]);
        const projectRow = projectResult.rows[0];
        const teamResult = await db.query(`SELECT name FROM teams WHERE id = $1;`, [teamId]);
        const teamName = teamResult.rows[0]?.name || "";
        NotificationsService.sendNotification({
          receiver_socket_id: receiverSocketId,
          receiver_user_id: assigneeUserId,
          team: teamName,
          team_id: teamId,
          message,
          message_key: messageKey,
          message_params: messageParams,
          notification_type_key: "PHASE_TASK_ASSIGNED",
          project: projectRow?.project_name,
          project_color: projectRow?.color_code,
          project_id: projectId,
          task_id: taskId,
        });
      }
    } catch (error) {
      log_error(error);
    }
  }

  /** Shows a notification live, unless its receiver switched that kind off. */
  public static sendNotification(receiver: IReceiver): void {
    if (!receiver.receiver_user_id || !receiver.team_id || !(receiver.kind || receiver.notification_type_key)) {
      this.deliver(receiver);
      return;
    }
    void isWantedInApp(receiver.receiver_user_id, receiver.team_id, receiver.notification_type_key, receiver.kind)
      .then(isWanted => isWanted && this.deliver(receiver))
      .catch(log_error);
  }

  private static deliver(receiver: IReceiver): void {
    const documentId = receiver.message_params?.documentId;
    const url =
      receiver.url ??
      (receiver.project_id
        ? receiver.notification_type_key === "PROJECT_DOCUMENT_MENTION" &&
          typeof documentId === "string" &&
          documentId
          ? `/worklenz/projects/${receiver.project_id}?tab=docs&doc=${encodeURIComponent(documentId)}`
          : `/worklenz/projects/${receiver.project_id}`
        : null);
    const notification = new WorklenzNotification(
      receiver.team,
      receiver.team_id,
      receiver.message,
      url,
    );

    if (receiver.message_key) {
      notification.setTranslation(
        receiver.message_key,
        receiver.message_params,
        receiver.notification_type_key
      );
    }

    if (receiver.project) {
      notification.setProject(receiver.project);
    }

    if (receiver.project_color) {
      notification.setColor(receiver.project_color);
    }

    if (receiver.task_id) {
      const params: Record<string, string> = {
        task: receiver.task_id,
        from: "notification",
      };
      if (receiver.comment_id) {
        params.comment = receiver.comment_id;
      }
      notification.setParams(params);
      notification.setTaskId(receiver.task_id);
    }


    if (receiver.project_id) {
      notification.setProjectId(receiver.project_id);
    }

    // Every connected device of the receiver (each socket joins `user:<id>` on connect):
    // a browser tab and the phone app can be online together, and users.socket_id only
    // remembers the last one that connected.
    if (receiver.receiver_user_id) {
      IO.emitToRoom(`user:${receiver.receiver_user_id}`, SocketEvents.NOTIFICATIONS_UPDATE, notification);
    } else {
      IO.emit(
        SocketEvents.NOTIFICATIONS_UPDATE,
        receiver.receiver_socket_id,
        notification,
      );
    }

    this.sendWebPush(receiver, url);
  }

  /**
   * Mirrors a real-time notification to Web Push so it still arrives when no tab
   * is open. Fire-and-forget: Socket.IO remains the primary path and a push
   * failure must never break the caller.
   */
  private static sendWebPush(receiver: IReceiver, url: string | null): void {
    if (!receiver.receiver_user_id) return;

    const team = receiver.team ? sanitizePlainText(receiver.team) : "";
    const body = htmlToPlainText(receiver.message).slice(0, 300);
    const tagSource = receiver.tag || receiver.task_id || receiver.project_id || "";
    const tag = receiver.notification_type_key
      ? [receiver.notification_type_key, tagSource].filter(Boolean).join(":")
      : undefined;

    void WebPushService.sendToUser(receiver.receiver_user_id, receiver.team_id, {
      title: team ? `${team} | Worklenz` : "Worklenz",
      body: body || "Worklenz",
      url,
      tag,
    });
  }

  public static async sendNotificationToUser(
    userId: string,
    actorUserId: string | null,
    team: string,
    teamId: string,
    message: string,
  ): Promise<void> {
    if (!userId || userId === actorUserId) return;

    try {
      const result = await db.query(
        "SELECT socket_id FROM users WHERE id = $1 AND ($2::uuid IS NULL OR id != $2);",
        [userId, actorUserId],
      );
      const receiverSocketId = result.rows[0]?.socket_id;

      // Send even without a live socket: that is exactly when Web Push matters.
      this.sendNotification({
        receiver_socket_id: receiverSocketId ?? "",
        receiver_user_id: userId,
        message,
        team,
        team_id: teamId,
      });
    } catch (error) {
      log_error(error);
    }
  }

  public static async sendInvitation(
    userId: string,
    userName: string,
    teamName: string,
    teamId: string,
    teamMemberId: string,
    invitedUserId?: string,
  ) {
    // Sanitize user and team names to prevent XSS attacks in invitation notifications
    const safeName = sanitizePlainText(userName);
    const safeTeamName = sanitizePlainText(teamName);
    const message = `<b>${safeName}</b> has invited you to work with <b>${safeTeamName}</b>.`;
    const payload = { message, team: teamName, team_id: teamId };

    // Create a notification entry in the database if the invited user exists
    if (invitedUserId) {
      try {
        const q = "SELECT create_notification($1, $2, $3, $4, $5) AS res;";
        await db.query(q, [invitedUserId, teamId, null, null, message]);

        // The invitee is not connected yet (no socket), so Web Push is the only
        // channel that can reach them before they next open Worklenz.
        void WebPushService.sendToUser(invitedUserId, teamId, {
          title: `${safeTeamName} | Worklenz`,
          body: htmlToPlainText(message),
          url: "/",
          tag: "TEAM_INVITATION",
        });
      } catch (error) {
        log_error(error);
      }
    }

    IO.emitByTeamMemberId(
      teamMemberId,
      userId || null,
      SocketEvents.INVITATIONS_UPDATE,
      payload,
    );
  }

  public static async createNotification(request: ICreateNotificationRequest) {
    try {
      // `url` is only written when the caller supplies one (Client Portal notifications), so every
      // existing notification keeps working on a database that has not run the url migration yet.
      const urlColumn = request.url ? ", url" : "";
      const urlValue = request.url ? ", $10" : "";
      const q = `
        INSERT INTO user_notifications (
          message, user_id, team_id, task_id, project_id, comment_id,
          message_key, message_params, notification_type_key${urlColumn}
        )
        VALUES ($5, $1, $2, $3, $4, $6, $7, $8, $9${urlValue})
        RETURNING (SELECT name FROM teams WHERE id = $2) AS team,
                  (SELECT name FROM projects WHERE id = $4) AS project,
                  (SELECT color_code FROM projects WHERE id = $4) AS project_color;
      `;
      const result = await db.query(q, [
        request.userId,
        request.teamId,
        request.taskId,
        request.projectId,
        request.message,
        request.commentId ?? null,
        request.messageKey ?? null,
        request.messageParams ? JSON.stringify(request.messageParams) : null,
        request.notificationTypeKey ?? null,
        ...(request.url ? [request.url] : []),
      ]);
      const [response] = result.rows;

      // Always dispatch: with no live socket the notification still reaches the
      // user through Web Push (the bell row is already stored above).
      this.sendNotification({
        receiver_socket_id: request.socketId ?? "",
        receiver_user_id: request.userId,
        project: response?.project,
        message: request.message,
        message_key: request.messageKey,
        message_params: request.messageParams,
        notification_type_key: request.notificationTypeKey,
        project_color: response?.project_color,
        project_id: request.projectId as string,
        team: response?.team,
        team_id: request.teamId,
        task_id: request.taskId ?? undefined,
        comment_id: request.commentId ?? undefined,
        url: request.url,
      });

    } catch (error) {
      log_error(error);
    }
  }

  /**
   * A new message in a project's chat. Until the user has read the last notification about that chat,
   * it is updated with the number of messages instead of adding one for each. It keeps its link, which
   * opens the first message they missed.
   */
  public static async createProjectChatNotification(request: ICreateNotificationRequest & { projectName: string }) {
    try {
      const result = await db.query(
        `WITH latest AS (
           SELECT id
           FROM user_notifications
           WHERE user_id = $1 AND project_id = $2 AND notification_type_key = $3 AND read IS FALSE
             AND notification_allowed(user_id, team_id, 'chatProject', 'app')
           ORDER BY created_at DESC
           LIMIT 1)
         UPDATE user_notifications un
         SET message = $4 || COALESCE((un.message_params ->> 'total')::INT, 1) + 1,
             message_key = 'notifications.projectChatMessages',
             message_params = JSONB_BUILD_OBJECT('user', $5::TEXT, 'project', $6::TEXT,
                                                 'total', COALESCE((un.message_params ->> 'total')::INT, 1) + 1),
             created_at = NOW(),
             updated_at = NOW()
         FROM latest
         WHERE un.id = latest.id
         RETURNING (SELECT name FROM teams WHERE id = un.team_id) AS team,
                   (SELECT color_code FROM projects WHERE id = un.project_id) AS project_color`,
        [
          request.userId, request.projectId, request.notificationTypeKey,
          `New messages in <b>${request.projectName}</b>: `,
          request.messageParams?.user ?? "", request.projectName,
        ]
      );
      if (!result.rows[0]) return this.createNotification(request);

      this.sendNotification({
        receiver_socket_id: request.socketId ?? "",
        receiver_user_id: request.userId,
        project: request.projectName,
        message: request.message,
        message_key: request.messageKey,
        message_params: request.messageParams,
        notification_type_key: request.notificationTypeKey,
        project_color: result.rows[0].project_color,
        project_id: request.projectId as string,
        team: result.rows[0].team,
        team_id: request.teamId,
        url: request.url,
      });
    } catch (error) {
      log_error(error);
    }
  }

  public static sendTeamMembersInvitations(
    members: any[],
    user: IPassportSession,
    projectId?: string,
  ) {
    for (const member of members) {
      void sendInvitationEmail(
        !member.is_new,
        user,
        !member.is_new ? member.name : member.team_member_id,
        member.email,
        member.team_member_user_id,
        member.name || member.email?.split("@")[0],
        projectId,
      ).catch(log_error);

      if (member.team_member_id) {
        NotificationsService.sendInvitation(
          user.id as string,
          user.name as string,
          user.team_name as string,
          user.team_id as string,
          member.team_member_id,
          member.team_member_user_id, // Pass the invited user's ID
        );
      }

      member.id = member.team_member_id;
    }
  }
}
