import { getUsersWanting } from "../notifications/notification-preferences";
import { PoolClient } from "pg";

import db from "../../config/db";
import { getBaseUrl } from "../../cron_jobs/helpers";
import { sendEmail } from "../../shared/email";
import { log_error } from "../../shared/utils";
import { NotificationsService } from "../notifications/notifications.service";
import MeetingsService, { IMeetingDetail, MeetingServiceError } from "./meetings.service";
import {
  cleanScheduleInput,
  currentOccurrence,
  formatWhen,
  IScheduleInput,
  isUuid,
  occurrencesBetween,
  ScheduleRepeat,
} from "./scheduled-meeting-rules";

export type InviteResponse = "pending" | "going" | "not_going";

export interface IScheduledMeeting {
  id: string;
  team_id: string;
  title: string;
  description: string | null;
  /** The next (or current) time it happens. */
  starts_at: string;
  duration_minutes: number;
  repeat: ScheduleRepeat | null;
  time_zone: string;
  reminder_minutes: number;
  skip_knock: boolean;
  is_host: boolean;
  my_response: InviteResponse | null;
  host: { user_id: string; name: string; avatar_url: string | null };
  invitees: { user_id: string; name: string; avatar_url: string | null; response: InviteResponse }[];
  project: { id: string; name: string; color_code: string | null } | null;
  task: { id: string; name: string; project_id: string } | null;
  /** The live room when the host has started it and it hasn't ended. */
  room_id: string | null;
  /** Every time it happens in the asked range (calendar). */
  occurrences?: string[];
}

const MEETINGS_URL = "/worklenz/home/meetings?tab=scheduled";

const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** One row with its host, invitees, project, task and live room. $1 = viewer. */
const SELECT_MEETING = `
  SELECT sm.id, sm.team_id, sm.title, sm.description, sm.starts_at, sm.duration_minutes, sm.repeat, sm.time_zone,
         sm.reminder_minutes, sm.skip_knock, sm.host_user_id, sm.room_id,
         (sm.host_user_id = $1::UUID) AS is_host,
         (SELECT i.response FROM scheduled_meeting_invitees i WHERE i.meeting_id = sm.id AND i.user_id = $1::UUID) AS my_response,
         JSON_BUILD_OBJECT('user_id', hu.id, 'name', COALESCE(hu.name, hu.email::TEXT), 'avatar_url', hu.avatar_url) AS host,
         COALESCE((SELECT JSON_AGG(JSON_BUILD_OBJECT('user_id', u.id, 'name', COALESCE(u.name, u.email::TEXT),
                                                     'avatar_url', u.avatar_url, 'response', i.response) ORDER BY u.name)
                   FROM scheduled_meeting_invitees i JOIN users u ON u.id = i.user_id
                   WHERE i.meeting_id = sm.id), '[]'::JSON) AS invitees,
         (SELECT JSON_BUILD_OBJECT('id', p.id, 'name', p.name, 'color_code', p.color_code)
            FROM projects p WHERE p.id = sm.project_id AND p.team_id = sm.team_id) AS project,
         (SELECT JSON_BUILD_OBJECT('id', t.id, 'name', t.name, 'project_id', t.project_id)
            FROM tasks t JOIN projects tp ON tp.id = t.project_id
           WHERE t.id = sm.task_id AND tp.team_id = sm.team_id) AS task,
         (SELECT mr.id FROM meeting_rooms mr WHERE mr.id = sm.room_id AND mr.expires_at > NOW()) AS live_room_id
  FROM scheduled_meetings sm
         JOIN users hu ON hu.id = sm.host_user_id`;

interface IRow {
  id: string;
  team_id: string;
  title: string;
  description: string | null;
  starts_at: Date;
  duration_minutes: number;
  repeat: ScheduleRepeat | null;
  time_zone: string;
  reminder_minutes: number;
  skip_knock: boolean;
  host_user_id: string;
  is_host: boolean;
  my_response: InviteResponse | null;
  host: IScheduledMeeting["host"];
  invitees: IScheduledMeeting["invitees"];
  project: IScheduledMeeting["project"];
  task: IScheduledMeeting["task"];
  live_room_id: string | null;
}

const toMeeting = (row: IRow, now: Date, range?: { from: Date; to: Date }): IScheduledMeeting => {
  const at = currentOccurrence(new Date(row.starts_at), row.duration_minutes, row.repeat, row.time_zone, now);
  return {
    id: row.id,
    team_id: row.team_id,
    title: row.title,
    description: row.description,
    starts_at: at.toISOString(),
    duration_minutes: row.duration_minutes,
    repeat: row.repeat,
    time_zone: row.time_zone,
    reminder_minutes: row.reminder_minutes,
    skip_knock: row.skip_knock,
    is_host: row.is_host,
    my_response: row.is_host ? null : row.my_response,
    host: row.host,
    invitees: row.invitees || [],
    project: row.project,
    task: row.task,
    room_id: row.live_room_id,
    ...(range
      ? {
          occurrences: occurrencesBetween(new Date(row.starts_at), row.repeat, row.time_zone, range.from, range.to).map(d =>
            d.toISOString()
          ),
        }
      : {}),
  };
};

export default class ScheduledMeetingsService {
  /**
   * Meetings the user hosts or is invited to in their team. Without a range: everything still to
   * come (and anything on now). With a range: those happening in it, each with its times (calendar).
   */
  public static async list(teamId: string, userId: string, range?: { from: Date; to: Date }): Promise<IScheduledMeeting[]> {
    const now = new Date();
    const result = await db.query(
      `${SELECT_MEETING}
       WHERE sm.team_id = $2::UUID
         AND sm.cancelled_at IS NULL
         AND (sm.host_user_id = $1::UUID
              OR EXISTS (SELECT 1 FROM scheduled_meeting_invitees i WHERE i.meeting_id = sm.id AND i.user_id = $1::UUID))
         AND (sm.repeat IS NOT NULL OR sm.starts_at + (sm.duration_minutes * INTERVAL '1 minute') > $3::TIMESTAMPTZ)
       ORDER BY sm.starts_at
       LIMIT 500`,
      [userId, teamId, (range?.from ?? new Date(now.getTime() - 60 * 60000)).toISOString()]
    );
    const meetings = (result.rows as IRow[]).map(row => toMeeting(row, now, range));
    if (range) return meetings.filter(m => (m.occurrences?.length ?? 0) > 0);
    return meetings
      .filter(m => new Date(m.starts_at).getTime() + m.duration_minutes * 60000 > now.getTime() || m.room_id)
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  }

  private static async read(id: string, userId: string): Promise<IScheduledMeeting | null> {
    const result = await db.query(`${SELECT_MEETING} WHERE sm.id = $2::UUID AND sm.cancelled_at IS NULL`, [userId, id]);
    const row = result.rows[0] as IRow | undefined;
    return row ? toMeeting(row, new Date()) : null;
  }

  /** Only active members of the team can be invited; the host isn't an invitee. */
  private static async teamUserIds(teamId: string, userIds: string[], hostId: string): Promise<string[]> {
    const wanted = userIds.filter(id => id !== hostId);
    if (!wanted.length) return [];
    const result = await db.query(
      `SELECT DISTINCT user_id FROM team_members WHERE team_id = $1::UUID AND active IS TRUE AND user_id = ANY($2::UUID[])`,
      [teamId, wanted]
    );
    return result.rows.map((r: { user_id: string }) => r.user_id);
  }

  /** A project or task outside the team is dropped, not linked. */
  private static async checkLinks(teamId: string, input: IScheduleInput) {
    if (input.projectId) {
      const p = await db.query(`SELECT 1 FROM projects WHERE id = $1::UUID AND team_id = $2::UUID`, [input.projectId, teamId]);
      if (!p.rowCount) input.projectId = null;
    }
    if (input.taskId) {
      const t = await db.query(
        `SELECT t.project_id FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.id = $1::UUID AND p.team_id = $2::UUID`,
        [input.taskId, teamId]
      );
      if (!t.rowCount) input.taskId = null;
      else if (!input.projectId) input.projectId = t.rows[0].project_id;
    }
  }

  public static async create(teamId: string, hostId: string, body: Record<string, unknown>): Promise<IScheduledMeeting> {
    const input = cleanScheduleInput(body);
    if (!input.repeat && input.startsAt.getTime() + input.durationMinutes * 60000 < Date.now()) {
      throw new MeetingServiceError(400, "IN_THE_PAST", "That time has already passed");
    }
    await this.checkLinks(teamId, input);
    const invitees = await this.teamUserIds(teamId, input.inviteeUserIds, hostId);

    const client = await db.pool.connect();
    let id: string;
    try {
      await client.query("BEGIN");
      const inserted = await client.query(
        `INSERT INTO scheduled_meetings (team_id, host_user_id, title, description, starts_at, duration_minutes, repeat,
                                         time_zone, reminder_minutes, skip_knock, project_id, task_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING id`,
        [teamId, hostId, input.title, input.description, input.startsAt.toISOString(), input.durationMinutes, input.repeat,
          input.timeZone, input.reminderMinutes, input.skipKnock, input.projectId, input.taskId]
      );
      id = inserted.rows[0].id;
      await this.insertInvitees(client, id, invitees);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }

    const meeting = (await this.read(id, hostId)) as IScheduledMeeting;
    void this.notify(meeting, invitees, "invited");
    return meeting;
  }

  private static async insertInvitees(client: PoolClient, meetingId: string, userIds: string[]) {
    if (!userIds.length) return;
    await client.query(
      `INSERT INTO scheduled_meeting_invitees (meeting_id, user_id)
       SELECT $1::UUID, UNNEST($2::UUID[])
       ON CONFLICT DO NOTHING`,
      [meetingId, userIds]
    );
  }

  private static async getForHost(id: string, userId: string) {
    if (!isUuid(id)) throw new MeetingServiceError(400, "INVALID_ID", "Invalid meeting");
    const result = await db.query(`SELECT * FROM scheduled_meetings WHERE id = $1::UUID AND cancelled_at IS NULL`, [id]);
    const row = result.rows[0];
    if (!row) throw new MeetingServiceError(404, "NOT_FOUND", "Meeting not found");
    if (row.host_user_id !== userId) throw new MeetingServiceError(403, "FORBIDDEN", "Only the host can change this meeting");
    return row;
  }

  public static async update(id: string, teamId: string, hostId: string, body: Record<string, unknown>): Promise<IScheduledMeeting> {
    const before = await this.getForHost(id, hostId);
    const input = cleanScheduleInput(body);
    await this.checkLinks(teamId, input);
    const invitees = await this.teamUserIds(teamId, input.inviteeUserIds, hostId);
    const moved =
      new Date(before.starts_at).getTime() !== input.startsAt.getTime() ||
      before.duration_minutes !== input.durationMinutes ||
      (before.repeat ?? null) !== input.repeat;

    const client = await db.pool.connect();
    let added: string[] = [];
    let stayed: string[] = [];
    try {
      await client.query("BEGIN");
      await client.query(
        `UPDATE scheduled_meetings
            SET title = $2, description = $3, starts_at = $4, duration_minutes = $5, repeat = $6, time_zone = $7,
                reminder_minutes = $8, skip_knock = $9, project_id = $10, task_id = $11, updated_at = NOW(),
                reminded_at = CASE WHEN $12 THEN NULL ELSE reminded_at END
          WHERE id = $1::UUID`,
        [id, input.title, input.description, input.startsAt.toISOString(), input.durationMinutes, input.repeat, input.timeZone,
          input.reminderMinutes, input.skipKnock, input.projectId, input.taskId, moved]
      );
      const old = await client.query(`SELECT user_id FROM scheduled_meeting_invitees WHERE meeting_id = $1::UUID`, [id]);
      const oldIds: string[] = old.rows.map((r: { user_id: string }) => r.user_id);
      added = invitees.filter(u => !oldIds.includes(u));
      stayed = invitees.filter(u => oldIds.includes(u));
      await client.query(`DELETE FROM scheduled_meeting_invitees WHERE meeting_id = $1::UUID AND NOT (user_id = ANY($2::UUID[]))`, [
        id,
        invitees,
      ]);
      await this.insertInvitees(client, id, added);
      // A new time asks everyone again.
      if (moved) await client.query(`UPDATE scheduled_meeting_invitees SET response = 'pending', responded_at = NULL WHERE meeting_id = $1::UUID`, [id]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }

    const meeting = (await this.read(id, hostId)) as IScheduledMeeting;
    void this.notify(meeting, added, "invited");
    if (moved) void this.notify(meeting, stayed, "moved");
    return meeting;
  }

  public static async cancel(id: string, hostId: string): Promise<void> {
    await this.getForHost(id, hostId);
    const meeting = await this.read(id, hostId);
    await db.query(`UPDATE scheduled_meetings SET cancelled_at = NOW(), updated_at = NOW() WHERE id = $1::UUID`, [id]);
    if (meeting) {
      void this.notify(meeting, meeting.invitees.map(i => i.user_id), "cancelled");
    }
  }

  public static async respond(id: string, userId: string, response: "going" | "not_going"): Promise<IScheduledMeeting> {
    if (!isUuid(id)) throw new MeetingServiceError(400, "INVALID_ID", "Invalid meeting");
    const updated = await db.query(
      `UPDATE scheduled_meeting_invitees i
          SET response = $3, responded_at = NOW()
         FROM scheduled_meetings sm
        WHERE i.meeting_id = $1::UUID AND i.user_id = $2::UUID AND sm.id = i.meeting_id AND sm.cancelled_at IS NULL
        RETURNING i.meeting_id`,
      [id, userId, response]
    );
    if (!updated.rowCount) throw new MeetingServiceError(404, "NOT_INVITED", "You are not invited to this meeting");
    return (await this.read(id, userId)) as IScheduledMeeting;
  }

  /**
   * The host opens the room. It lasts the meeting's length (at least until its planned end), and
   * invited people are let in without knocking when the meeting says so.
   */
  public static async start(id: string, teamId: string, hostId: string): Promise<IMeetingDetail> {
    const row = await this.getForHost(id, hostId);
    const live = row.room_id
      ? await db.query(`SELECT id FROM meeting_rooms WHERE id = $1::UUID AND expires_at > NOW()`, [row.room_id])
      : null;
    if (live?.rowCount) return MeetingsService.getMeetingDetail(row.room_id, teamId, hostId);

    const at = currentOccurrence(new Date(row.starts_at), row.duration_minutes, row.repeat, row.time_zone, new Date());
    const plannedEnd = at.getTime() + row.duration_minutes * 60000;
    const minutes = Math.min(720, Math.max(row.duration_minutes, Math.ceil((plannedEnd - Date.now()) / 60000)));
    const room = await MeetingsService.createMeeting({
      teamId,
      adminUserId: hostId,
      title: row.title,
      description: row.description,
      durationMinutes: minutes,
    });
    await db.query(`UPDATE scheduled_meetings SET room_id = $2, updated_at = NOW() WHERE id = $1::UUID`, [id, room.id]);

    const invitees = await db.query(
      `SELECT user_id FROM scheduled_meeting_invitees WHERE meeting_id = $1::UUID AND response <> 'not_going'`,
      [id]
    );
    const userIds: string[] = invitees.rows.map((r: { user_id: string }) => r.user_id);
    if (row.skip_knock && userIds.length) {
      await db.query(
        `INSERT INTO meeting_join_requests (meeting_id, user_id, status, requested_at, responded_at, responded_by)
         SELECT $1::UUID, UNNEST($2::UUID[]), 'approved', NOW(), NOW(), $3::UUID
         ON CONFLICT (meeting_id, user_id) DO UPDATE SET status = 'approved', responded_at = NOW(), responded_by = $3::UUID`,
        [room.id, userIds, hostId]
      );
    }
    const meeting = await this.read(id, hostId);
    if (meeting) void this.notify(meeting, userIds, "started", room.id);
    return room;
  }

  /** Bell (with socket and push) and, when they allow it, an email for each person. */
  public static async notify(
    meeting: IScheduledMeeting,
    userIds: string[],
    kind: "invited" | "moved" | "cancelled" | "started" | "reminder",
    roomId?: string
  ): Promise<void> {
    if (!userIds.length) return;
    try {
      const people = await db.query(
        `SELECT u.id, u.email,
                (SELECT ns.email_notifications_enabled FROM notification_settings ns
                  WHERE ns.user_id = u.id AND ns.team_id = $2::UUID) AS email_enabled
           FROM users u WHERE u.id = ANY($1::UUID[])`,
        [userIds, meeting.team_id]
      );
      const when = formatWhen(new Date(meeting.starts_at), meeting.time_zone);
      const host = meeting.host.name;
      const title = meeting.title;
      const url = kind === "started" && roomId ? `/worklenz/home/meetings/${roomId}` : MEETINGS_URL;
      const minutes = meeting.reminder_minutes;
      const texts: Record<typeof kind, string> = {
        invited: `<b>${escapeHtml(host)}</b> invited you to <b>${escapeHtml(title)}</b> · ${when}`,
        moved: `<b>${escapeHtml(title)}</b> moved to ${when}`,
        cancelled: `<b>${escapeHtml(host)}</b> cancelled <b>${escapeHtml(title)}</b>`,
        started: `<b>${escapeHtml(host)}</b> started <b>${escapeHtml(title)}</b>. Join now`,
        reminder: minutes ? `<b>${escapeHtml(title)}</b> starts in ${minutes >= 60 ? `${minutes / 60} h` : `${minutes} min`}` : `<b>${escapeHtml(title)}</b> is starting now`,
      };
      const keys: Record<typeof kind, string> = {
        invited: "notifications.meetingInvited",
        moved: "notifications.meetingMoved",
        cancelled: "notifications.meetingCancelled",
        started: "notifications.meetingStarted",
        reminder: minutes ? "notifications.meetingReminder" : "notifications.meetingStartingNow",
      };
      const subjects: Record<typeof kind, string> = {
        invited: `Invitation: ${title} · ${when}`,
        moved: `Moved: ${title} · ${when}`,
        cancelled: `Cancelled: ${title}`,
        started: `${title} has started`,
        reminder: `Reminder: ${title} · ${when}`,
      };
      const emailed = await getUsersWanting("meetings", "email", meeting.team_id, userIds);
      for (const person of people.rows as { id: string; email: string | null; email_enabled: boolean | null }[]) {
        await NotificationsService.createNotification({
          userId: person.id,
          teamId: meeting.team_id,
          message: texts[kind],
          messageKey: keys[kind],
          messageParams: { host, title, when, minutes },
          notificationTypeKey: `MEETING_${kind.toUpperCase()}`,
          taskId: null,
          projectId: null,
          url,
        });
        if (person.email_enabled && person.email && emailed.has(person.id)) {
          await sendEmail({
            to: [person.email],
            subject: subjects[kind],
            html: `<p style="font-size:15px">${texts[kind]}</p><p><a href="${getBaseUrl()}${url}">Open meetings</a></p>`,
          });
        }
      }
    } catch (error) {
      log_error(error);
    }
  }

  /** Reminders that are due now, and repeating meetings that have ended move on to their next time. */
  public static async runDueWork(now: Date = new Date()): Promise<{ reminded: number; advanced: number }> {
    let reminded = 0;
    let advanced = 0;

    // Repeating meetings whose current time is over (and not live) move on and can remind again.
    const repeating = await db.query(
      `SELECT id, starts_at, duration_minutes, repeat, time_zone FROM scheduled_meetings
        WHERE cancelled_at IS NULL AND repeat IS NOT NULL
          AND starts_at + (duration_minutes * INTERVAL '1 minute') <= $1::TIMESTAMPTZ
          AND (room_id IS NULL OR NOT EXISTS (SELECT 1 FROM meeting_rooms mr WHERE mr.id = room_id AND mr.expires_at > $1::TIMESTAMPTZ))
        LIMIT 200`,
      [now.toISOString()]
    );
    for (const row of repeating.rows) {
      const next = currentOccurrence(new Date(row.starts_at), row.duration_minutes, row.repeat, row.time_zone, now);
      await db.query(
        `UPDATE scheduled_meetings SET starts_at = $2, reminded_at = NULL, room_id = NULL, updated_at = NOW() WHERE id = $1::UUID`,
        [row.id, next.toISOString()]
      );
      await db.query(`UPDATE scheduled_meeting_invitees SET response = 'pending', responded_at = NULL WHERE meeting_id = $1::UUID AND response = 'not_going'`, [row.id]);
      advanced++;
    }

    // Reminders due; a reminder more than 10 minutes after the start is skipped (server was down).
    const due = await db.query(
      `UPDATE scheduled_meetings
          SET reminded_at = $1::TIMESTAMPTZ
        WHERE cancelled_at IS NULL AND reminded_at IS NULL
          AND starts_at - (reminder_minutes * INTERVAL '1 minute') <= $1::TIMESTAMPTZ
        RETURNING id, host_user_id, starts_at > $1::TIMESTAMPTZ - INTERVAL '10 minutes' AS in_time`,
      [now.toISOString()]
    );
    for (const row of due.rows as { id: string; host_user_id: string; in_time: boolean }[]) {
      if (!row.in_time) continue;
      const meeting = await this.read(row.id, row.host_user_id);
      if (!meeting || meeting.room_id) continue;
      const people = [row.host_user_id, ...meeting.invitees.filter(i => i.response !== "not_going").map(i => i.user_id)];
      await this.notify(meeting, people, "reminder");
      reminded++;
    }
    return { reminded, advanced };
  }
}
