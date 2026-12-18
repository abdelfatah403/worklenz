import { randomUUID } from "crypto";
import { PoolClient } from "pg";
import db from "../../config/db";
import { IO } from "../../shared/io";
import { log_error } from "../../shared/utils";
import LiveKitService, { ALL_PUBLISH_SOURCES, PublishSource } from "./livekit.service";

export type JoinRequestStatus = "pending" | "approved" | "rejected";

export interface IMeetingSummary {
  id: string;
  team_id: string;
  admin_user_id: string;
  admin_name: string;
  admin_email: string | null;
  admin_avatar_url: string | null;
  title: string;
  description: string | null;
  livekit_room_name: string;
  duration_minutes: number;
  created_at: string;
  expires_at: string;
  is_admin: boolean;
  my_join_status: JoinRequestStatus | "none";
  approved_count: number;
  pending_count: number;
  /** Nobody new can ask to join. */
  locked: boolean;
  /** The host's note to people waiting to be let in. */
  waiting_note: string | null;
  /** Teammates walk straight in instead of knocking. */
  team_auto_admit: boolean;
  /** Off: only the host can let people talk. */
  allow_unmute: boolean;
  /** Off: only the host can share a screen. */
  allow_screen_share: boolean;
  /** Off: only the host's chat messages are shown. */
  allow_chat: boolean;
}

/** The host's switches in the room's settings window. */
export interface IRoomSettings {
  team_auto_admit: boolean;
  allow_unmute: boolean;
  allow_screen_share: boolean;
  allow_chat: boolean;
}

export const ROOM_SETTING_KEYS: (keyof IRoomSettings)[] = [
  "team_auto_admit",
  "allow_unmute",
  "allow_screen_share",
  "allow_chat",
];

/** Rooms can be stretched with "+30 min" up to this long in total. */
export const MAX_ROOM_HOURS = 12;
export const EXTEND_STEPS = [15, 30, 60];

/** What a non-host may publish under the host's settings. */
export function publishSourcesFor(settings: Pick<IRoomSettings, "allow_unmute" | "allow_screen_share">): PublishSource[] {
  return ALL_PUBLISH_SOURCES.filter(source => {
    if (source === "microphone") return settings.allow_unmute;
    if (source === "screen_share" || source === "screen_share_audio") return settings.allow_screen_share;
    return true;
  });
}

export interface IMeetingJoinRequestItem {
  id: string;
  meeting_id: string;
  user_id: string;
  user_name: string;
  user_email: string | null;
  avatar_url: string | null;
  status: JoinRequestStatus;
  requested_at: string;
  responded_at: string | null;
}

export interface IMeetingDetail extends IMeetingSummary {
  join_requests: IMeetingJoinRequestItem[];
}

export interface ICreateMeetingInput {
  teamId: string;
  adminUserId: string;
  title: string;
  description?: string | null;
  durationMinutes: number;
}

export interface IRespondJoinRequestInput {
  meetingId: string;
  requestId: string;
  teamId: string;
  adminUserId: string;
  action: "approve" | "reject";
}

export interface ITokenUserInfo {
  id: string;
  clientInstanceId?: string | null;
  name?: string;
  email?: string;
  avatar_url?: string | null;
}

export interface IMeetingTokenResult {
  token: string;
  wsUrl: string;
  roomName: string;
  isAdmin: boolean;
  expiresAt: string;
  meetingTitle: string;
}

export class MeetingServiceError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

const MIN_DURATION_MINUTES = 5;
const MAX_DURATION_MINUTES = 720;
const MAX_CLEANUP_BATCH = 100;

export default class MeetingsService {
  public static async emitToTeamMembers(
    teamId: string,
    event: string,
    payload: unknown
  ): Promise<void> {
    try {
      const result = await db.query(
        `SELECT DISTINCT user_id
         FROM team_members
         WHERE team_id = $1::UUID
           AND active = TRUE
           AND user_id IS NOT NULL`,
        [teamId]
      );
      for (const row of result.rows) {
        if (row.user_id) {
          IO.emitToRoom(`user:${row.user_id}`, event, payload);
        }
      }
    } catch (error) {
      log_error(error);
    }
  }

  public static async emitToMeetingParticipants(
    meetingId: string,
    teamId: string,
    event: string,
    payload: unknown
  ): Promise<void> {
    try {
      const result = await db.query(
        `SELECT DISTINCT user_id FROM (
           SELECT user_id FROM team_members WHERE team_id = $1::UUID AND active = TRUE AND user_id IS NOT NULL
           UNION
           SELECT user_id FROM meeting_join_requests WHERE meeting_id = $2::UUID
         ) combined`,
        [teamId, meetingId]
      );
      for (const row of result.rows) {
        if (row.user_id) {
          IO.emitToRoom(`user:${row.user_id}`, event, payload);
        }
      }
    } catch (error) {
      log_error(error);
    }
  }

  public static async cleanupExpiredMeetings(externalClient?: PoolClient): Promise<number> {
    const runner = externalClient ?? db;
    const expiredResult = await runner.query(
      `SELECT id, team_id, admin_user_id, title, livekit_room_name
       FROM meeting_rooms
       WHERE expires_at <= NOW()
       ORDER BY expires_at ASC
       LIMIT $1`,
      [MAX_CLEANUP_BATCH]
    );

    if (!expiredResult.rowCount) {
      return 0;
    }

    let deletedCount = 0;
    for (const row of expiredResult.rows) {
      await LiveKitService.deleteRoom(row.livekit_room_name);

      await this.emitToMeetingParticipants(row.id, row.team_id, "meetings:expired", {
        meetingId: row.id,
        teamId: row.team_id,
        title: row.title,
      });

      const delResult = await runner.query(
        `DELETE FROM meeting_rooms WHERE id = $1::UUID RETURNING id`,
        [row.id]
      );

      if (delResult.rowCount && delResult.rowCount > 0) {
        deletedCount += 1;
      }
    }

    return deletedCount;
  }

  public static async listMeetings(teamId: string, userId: string): Promise<IMeetingSummary[]> {
    // Opportunistically purge any rooms in this workspace whose duration just elapsed
    const hasExpired = await db.query(
      `SELECT 1 FROM meeting_rooms WHERE team_id = $1::UUID AND expires_at <= NOW() LIMIT 1`,
      [teamId]
    );
    if (hasExpired.rowCount && hasExpired.rowCount > 0) {
      await this.cleanupExpiredMeetings();
    }

    const result = await db.query(
      `SELECT
         mr.id,
         mr.team_id,
         mr.admin_user_id,
         COALESCE(admin_u.name, admin_u.email::TEXT, 'Admin') AS admin_name,
         admin_u.email::TEXT AS admin_email,
         admin_u.avatar_url AS admin_avatar_url,
         mr.title,
         mr.description,
         mr.livekit_room_name,
         mr.duration_minutes,
         mr.created_at,
         mr.expires_at,
         mr.locked,
         mr.waiting_note,
         mr.team_auto_admit,
         mr.allow_unmute,
         mr.allow_screen_share,
         mr.allow_chat,
         (mr.admin_user_id = $2::UUID) AS is_admin,
         CASE
           WHEN mr.admin_user_id = $2::UUID THEN 'approved'
           ELSE COALESCE(my_req.status, 'none')
         END AS my_join_status,
         (
           SELECT COUNT(*)::INT
           FROM meeting_join_requests r_app
           WHERE r_app.meeting_id = mr.id AND r_app.status = 'approved'
             AND r_app.user_id <> mr.admin_user_id
         ) AS approved_count,
         CASE
           WHEN mr.admin_user_id = $2::UUID THEN (
             SELECT COUNT(*)::INT
             FROM meeting_join_requests r_pend
             WHERE r_pend.meeting_id = mr.id AND r_pend.status = 'pending'
           )
           ELSE 0
         END AS pending_count
       FROM meeting_rooms mr
       JOIN users admin_u ON admin_u.id = mr.admin_user_id
       LEFT JOIN meeting_join_requests my_req
         ON my_req.meeting_id = mr.id AND my_req.user_id = $2::UUID
       WHERE (mr.team_id = $1::UUID OR my_req.user_id = $2::UUID)
         AND mr.expires_at > NOW()
       ORDER BY mr.created_at DESC`,
      [teamId, userId]
    );

    return result.rows as IMeetingSummary[];
  }

  public static async getMeetingDetail(
    meetingId: string,
    teamId: string,
    userId: string
  ): Promise<IMeetingDetail> {
    const result = await db.query(
      `SELECT
         mr.id,
         mr.team_id,
         mr.admin_user_id,
         COALESCE(admin_u.name, admin_u.email::TEXT, 'Admin') AS admin_name,
         admin_u.email::TEXT AS admin_email,
         admin_u.avatar_url AS admin_avatar_url,
         mr.title,
         mr.description,
         mr.livekit_room_name,
         mr.duration_minutes,
         mr.created_at,
         mr.expires_at,
         mr.locked,
         mr.waiting_note,
         mr.team_auto_admit,
         mr.allow_unmute,
         mr.allow_screen_share,
         mr.allow_chat,
         (mr.admin_user_id = $2::UUID) AS is_admin,
         CASE
           WHEN mr.admin_user_id = $2::UUID THEN 'approved'
           ELSE COALESCE(my_req.status, 'none')
         END AS my_join_status,
         (
           SELECT COUNT(*)::INT
           FROM meeting_join_requests r_app
           WHERE r_app.meeting_id = mr.id AND r_app.status = 'approved'
             AND r_app.user_id <> mr.admin_user_id
         ) AS approved_count,
         CASE
           WHEN mr.admin_user_id = $2::UUID THEN (
             SELECT COUNT(*)::INT
             FROM meeting_join_requests r_pend
             WHERE r_pend.meeting_id = mr.id AND r_pend.status = 'pending'
           )
           ELSE 0
         END AS pending_count
       FROM meeting_rooms mr
       JOIN users admin_u ON admin_u.id = mr.admin_user_id
       LEFT JOIN meeting_join_requests my_req
         ON my_req.meeting_id = mr.id AND my_req.user_id = $2::UUID
       WHERE mr.id = $1::UUID`,
      [meetingId, userId]
    );

    const meeting = result.rows[0] as IMeetingSummary | undefined;
    if (!meeting) {
      throw new MeetingServiceError(404, "MEETING_NOT_FOUND", "Meeting room not found or has ended");
    }

    if (new Date(meeting.expires_at).getTime() <= Date.now()) {
      await this.cleanupExpiredMeetings();
      throw new MeetingServiceError(410, "MEETING_EXPIRED", "Meeting duration has ended and the room was removed");
    }

    let joinRequests: IMeetingJoinRequestItem[] = [];
    if (meeting.is_admin) {
      joinRequests = await this.listJoinRequests(meetingId, teamId, userId);
    }

    return {
      ...meeting,
      join_requests: joinRequests,
    };
  }

  public static async listJoinRequests(
    meetingId: string,
    _teamId: string,
    adminUserId: string
  ): Promise<IMeetingJoinRequestItem[]> {
    const roomCheck = await db.query(
      `SELECT id, admin_user_id, expires_at
       FROM meeting_rooms
       WHERE id = $1::UUID`,
      [meetingId]
    );

    const room = roomCheck.rows[0];
    if (!room || new Date(room.expires_at).getTime() <= Date.now()) {
      throw new MeetingServiceError(404, "MEETING_NOT_FOUND", "Meeting room not found or has ended");
    }
    if (room.admin_user_id !== adminUserId) {
      throw new MeetingServiceError(403, "FORBIDDEN", "Only the room admin can view join requests");
    }

    const requestsResult = await db.query(
      `SELECT
         mjr.id,
         mjr.meeting_id,
         mjr.user_id,
         COALESCE(u.name, u.email::TEXT, 'Member') AS user_name,
         u.email::TEXT AS user_email,
         u.avatar_url,
         mjr.status,
         mjr.requested_at,
         mjr.responded_at
       FROM meeting_join_requests mjr
       JOIN users u ON u.id = mjr.user_id
       WHERE mjr.meeting_id = $1::UUID
         AND mjr.user_id <> $2::UUID
       ORDER BY
         CASE mjr.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,
         mjr.requested_at ASC`,
      [meetingId, adminUserId]
    );

    return requestsResult.rows as IMeetingJoinRequestItem[];
  }

  public static async createMeeting(input: ICreateMeetingInput): Promise<IMeetingDetail> {
    const trimmedTitle = input.title.trim();
    if (!trimmedTitle || trimmedTitle.length > 120) {
      throw new MeetingServiceError(
        400,
        "INVALID_TITLE",
        "Meeting title is required and must be at most 120 characters"
      );
    }

    const durationMinutes = Math.round(Number(input.durationMinutes));
    if (
      !Number.isFinite(durationMinutes) ||
      durationMinutes < MIN_DURATION_MINUTES ||
      durationMinutes > MAX_DURATION_MINUTES
    ) {
      throw new MeetingServiceError(
        400,
        "INVALID_DURATION",
        `Duration must be between ${MIN_DURATION_MINUTES} and ${MAX_DURATION_MINUTES} minutes`
      );
    }

    const trimmedDescription = input.description?.trim() || null;
    if (trimmedDescription && trimmedDescription.length > 1000) {
      throw new MeetingServiceError(
        400,
        "INVALID_DESCRIPTION",
        "Description must be at most 1000 characters"
      );
    }

    const roomName = `wl-room-${randomUUID()}`;
    const client = await db.connect();
    let createdId = "";

    try {
      await client.query("BEGIN");

      const insertResult = await client.query(
        `INSERT INTO meeting_rooms (
           team_id,
           admin_user_id,
           title,
           description,
           livekit_room_name,
           duration_minutes,
           expires_at
         )
         VALUES (
           $1::UUID,
           $2::UUID,
           $3::TEXT,
           $4::TEXT,
           $5::TEXT,
           $6::INT,
           NOW() + make_interval(mins => $6::INT)
         )
         RETURNING id`,
        [
          input.teamId,
          input.adminUserId,
          trimmedTitle,
          trimmedDescription,
          roomName,
          durationMinutes,
        ]
      );

      createdId = insertResult.rows[0].id as string;

      await client.query(
        `INSERT INTO meeting_join_requests (
           meeting_id,
           user_id,
           status,
           responded_at,
           responded_by
         )
         VALUES ($1::UUID, $2::UUID, 'approved', NOW(), $2::UUID)
         ON CONFLICT (meeting_id, user_id) DO UPDATE
           SET status = 'approved', responded_at = NOW(), responded_by = $2::UUID`,
        [createdId, input.adminUserId]
      );

      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }

    void LiveKitService.ensureRoom(roomName, durationMinutes);

    const detail = await this.getMeetingDetail(createdId, input.teamId, input.adminUserId);
    void this.emitToTeamMembers(input.teamId, "meetings:created", {
      meetingId: createdId,
      teamId: input.teamId,
      title: detail.title,
      adminUserId: input.adminUserId,
    });

    return detail;
  }

  public static async requestToJoin(
    meetingId: string,
    _teamId: string,
    userId: string
  ): Promise<{ status: JoinRequestStatus; requestId?: string }> {
    const roomResult = await db.query(
      `SELECT id, team_id, admin_user_id, title, expires_at, locked, team_auto_admit
       FROM meeting_rooms
       WHERE id = $1::UUID`,
      [meetingId]
    );

    const meeting = roomResult.rows[0];
    if (!meeting) {
      throw new MeetingServiceError(404, "MEETING_NOT_FOUND", "Meeting room not found or has ended");
    }

    if (new Date(meeting.expires_at).getTime() <= Date.now()) {
      await this.cleanupExpiredMeetings();
      throw new MeetingServiceError(410, "MEETING_EXPIRED", "Meeting duration has ended and the room was removed");
    }

    if (meeting.admin_user_id === userId) {
      return { status: "approved" };
    }

    const existingResult = await db.query(
      `SELECT id, status
       FROM meeting_join_requests
       WHERE meeting_id = $1::UUID AND user_id = $2::UUID`,
      [meetingId, userId]
    );

    const existing = existingResult.rows[0];
    if (existing?.status === "approved") {
      return { status: "approved", requestId: existing.id };
    }

    // A locked room takes no new requests; people already let in can still come back.
    if (meeting.locked) {
      throw new MeetingServiceError(423, "ROOM_LOCKED", "The host has locked this room");
    }

    // "Let teammates in without knocking": an active member of the room's team is let straight in.
    if (meeting.team_auto_admit) {
      const memberResult = await db.query(
        `SELECT 1
         FROM team_members
         WHERE team_id = $1::UUID AND user_id = $2::UUID AND active IS TRUE
         LIMIT 1`,
        [meeting.team_id, userId]
      );
      if (memberResult.rows.length) {
        const admitted = await db.query(
          `INSERT INTO meeting_join_requests (meeting_id, user_id, status, requested_at, responded_at, responded_by)
           VALUES ($1::UUID, $2::UUID, 'approved', NOW(), NOW(), NULL)
           ON CONFLICT (meeting_id, user_id) DO UPDATE
             SET status = 'approved',
                 requested_at = NOW(),
                 responded_at = NOW(),
                 responded_by = NULL
           RETURNING id`,
          [meetingId, userId]
        );
        IO.emitToRoom(`user:${meeting.admin_user_id}`, "meetings:updated", { meetingId });
        return { status: "approved", requestId: admitted.rows[0]?.id };
      }
    }

    const upsertResult = await db.query(
      `INSERT INTO meeting_join_requests (meeting_id, user_id, status, requested_at, responded_at, responded_by)
       VALUES ($1::UUID, $2::UUID, 'pending', NOW(), NULL, NULL)
       ON CONFLICT (meeting_id, user_id) DO UPDATE
         SET status = 'pending',
             requested_at = NOW(),
             responded_at = NULL,
             responded_by = NULL
       RETURNING id, status, requested_at`,
      [meetingId, userId]
    );

    const reqRow = upsertResult.rows[0];

    const userResult = await db.query(
      `SELECT COALESCE(name, email::TEXT, 'Member') AS user_name, email::TEXT AS user_email, avatar_url
       FROM users
       WHERE id = $1::UUID`,
      [userId]
    );
    const requester = userResult.rows[0];

    IO.emitToRoom(`user:${meeting.admin_user_id}`, "meetings:join-request", {
      meetingId,
      meetingTitle: meeting.title,
      request: {
        id: reqRow.id,
        meeting_id: meetingId,
        user_id: userId,
        user_name: requester?.user_name || "Member",
        user_email: requester?.user_email || null,
        avatar_url: requester?.avatar_url || null,
        status: "pending",
        requested_at: reqRow.requested_at,
        responded_at: null,
      },
    });

    IO.emitToRoom(`user:${meeting.admin_user_id}`, "meetings:updated", { meetingId });

    return { status: "pending", requestId: reqRow.id };
  }

  public static async cancelJoinRequest(
    meetingId: string,
    _teamId: string,
    userId: string
  ): Promise<void> {
    const roomResult = await db.query(
      `SELECT id, admin_user_id
       FROM meeting_rooms
       WHERE id = $1::UUID`,
      [meetingId]
    );
    const meeting = roomResult.rows[0];
    if (!meeting) return;

    await db.query(
      `DELETE FROM meeting_join_requests
       WHERE meeting_id = $1::UUID
         AND user_id = $2::UUID
         AND status = 'pending'`,
      [meetingId, userId]
    );

    IO.emitToRoom(`user:${meeting.admin_user_id}`, "meetings:updated", { meetingId });
  }

  public static async respondToJoinRequest(
    input: IRespondJoinRequestInput
  ): Promise<IMeetingJoinRequestItem> {
    const roomResult = await db.query(
      `SELECT id, team_id, admin_user_id, title, livekit_room_name, expires_at
       FROM meeting_rooms
       WHERE id = $1::UUID`,
      [input.meetingId]
    );

    const meeting = roomResult.rows[0];
    if (!meeting) {
      throw new MeetingServiceError(404, "MEETING_NOT_FOUND", "Meeting room not found or has ended");
    }

    if (new Date(meeting.expires_at).getTime() <= Date.now()) {
      await this.cleanupExpiredMeetings();
      throw new MeetingServiceError(410, "MEETING_EXPIRED", "Meeting duration has ended and the room was removed");
    }

    if (meeting.admin_user_id !== input.adminUserId) {
      throw new MeetingServiceError(403, "FORBIDDEN", "Only the room admin can approve or reject join requests");
    }

    const nextStatus: JoinRequestStatus = input.action === "approve" ? "approved" : "rejected";

    const updateResult = await db.query(
      `UPDATE meeting_join_requests mjr
       SET status = $3,
           responded_at = NOW(),
           responded_by = $4::UUID
       FROM users u
       WHERE mjr.id = $1::UUID
         AND mjr.meeting_id = $2::UUID
         AND u.id = mjr.user_id
       RETURNING
         mjr.id,
         mjr.meeting_id,
         mjr.user_id,
         COALESCE(u.name, u.email::TEXT, 'Member') AS user_name,
         u.email::TEXT AS user_email,
         u.avatar_url,
         mjr.status,
         mjr.requested_at,
         mjr.responded_at`,
      [input.requestId, input.meetingId, nextStatus, input.adminUserId]
    );

    const updated = updateResult.rows[0] as IMeetingJoinRequestItem | undefined;
    if (!updated) {
      throw new MeetingServiceError(404, "REQUEST_NOT_FOUND", "Join request not found");
    }

    if (nextStatus === "rejected") {
      void LiveKitService.removeParticipantsByUserId(meeting.livekit_room_name, updated.user_id);
    }

    IO.emitToRoom(`user:${updated.user_id}`, "meetings:join-response", {
      meetingId: input.meetingId,
      requestId: updated.id,
      status: nextStatus,
      meetingTitle: meeting.title,
    });

    void this.emitToTeamMembers(input.teamId, "meetings:updated", {
      meetingId: input.meetingId,
    });

    return updated;
  }

  private static async getRoomForAdminAction(
    meetingId: string,
    adminUserId: string,
    /** Lock and note only touch the database, so they work without LiveKit too. */
    requireLiveKit = true
  ): Promise<{ id: string; team_id: string; admin_user_id: string; title: string; livekit_room_name: string }> {
    const roomResult = await db.query(
      `SELECT id, team_id, admin_user_id, title, livekit_room_name, expires_at
       FROM meeting_rooms
       WHERE id = $1::UUID`,
      [meetingId]
    );

    const meeting = roomResult.rows[0];
    if (!meeting) {
      throw new MeetingServiceError(404, "MEETING_NOT_FOUND", "Meeting room not found or has ended");
    }

    if (new Date(meeting.expires_at).getTime() <= Date.now()) {
      await this.cleanupExpiredMeetings();
      throw new MeetingServiceError(410, "MEETING_EXPIRED", "Meeting duration has ended and the room was removed");
    }

    if (meeting.admin_user_id !== adminUserId) {
      throw new MeetingServiceError(403, "FORBIDDEN", "Only the room admin can manage participants");
    }

    if (requireLiveKit && !LiveKitService.isConfigured()) {
      throw new MeetingServiceError(503, "LIVEKIT_NOT_CONFIGURED", "LiveKit credentials are not configured");
    }

    return meeting;
  }

  /** Mutes the microphone of everyone in the room except the admin. */
  public static async muteAllParticipants(
    meetingId: string,
    adminUserId: string
  ): Promise<{ mutedCount: number }> {
    const meeting = await this.getRoomForAdminAction(meetingId, adminUserId);
    const mutedCount = await LiveKitService.muteAllParticipants(
      meeting.livekit_room_name,
      adminUserId
    );
    return { mutedCount };
  }

  /** Host: lock or unlock the room. Locking keeps waiting requests; the host can still let them in. */
  public static async setLocked(meetingId: string, adminUserId: string, locked: boolean): Promise<{ locked: boolean }> {
    const meeting = await this.getRoomForAdminAction(meetingId, adminUserId, false);
    await db.query(`UPDATE meeting_rooms SET locked = $2 WHERE id = $1::UUID`, [meetingId, locked]);
    void this.emitToMeetingParticipants(meetingId, meeting.team_id, "meetings:updated", { meetingId });
    return { locked };
  }

  /** Host: a short note shown to people waiting to be let in (empty clears it). */
  public static async setWaitingNote(
    meetingId: string,
    adminUserId: string,
    note: string | null
  ): Promise<{ waiting_note: string | null }> {
    const meeting = await this.getRoomForAdminAction(meetingId, adminUserId, false);
    const clean = note ? note.replace(/\s+/g, " ").trim().slice(0, 200) || null : null;
    await db.query(`UPDATE meeting_rooms SET waiting_note = $2 WHERE id = $1::UUID`, [meetingId, clean]);
    void this.emitToMeetingParticipants(meetingId, meeting.team_id, "meetings:updated", { meetingId });
    return { waiting_note: clean };
  }

  /**
   * Host: change the room's switches. Unmute and screen share are applied to everyone already in
   * the call right away (LiveKit stops what they lose the right to), and to new tokens.
   */
  public static async setRoomSettings(
    meetingId: string,
    adminUserId: string,
    patch: Partial<IRoomSettings>
  ): Promise<IRoomSettings> {
    const meeting = await this.getRoomForAdminAction(meetingId, adminUserId, false);
    const keys = ROOM_SETTING_KEYS.filter(key => typeof patch[key] === "boolean");
    if (!keys.length) {
      throw new MeetingServiceError(400, "NOTHING_TO_CHANGE", "No settings to change");
    }
    // Column names come from the fixed list above, never from the request.
    const sets = keys.map((key, i) => `${key} = $${i + 2}`).join(", ");
    const result = await db.query(
      `UPDATE meeting_rooms SET ${sets}
       WHERE id = $1::UUID
       RETURNING team_auto_admit, allow_unmute, allow_screen_share, allow_chat`,
      [meetingId, ...keys.map(key => patch[key])]
    );
    const settings = result.rows[0] as IRoomSettings;

    if ((keys.includes("allow_unmute") || keys.includes("allow_screen_share")) && LiveKitService.isConfigured()) {
      await LiveKitService.setPublishSources(meeting.livekit_room_name, publishSourcesFor(settings), {
        exceptUserId: adminUserId,
      }).catch(error => log_error(error));
    }

    void this.emitToMeetingParticipants(meetingId, meeting.team_id, "meetings:updated", { meetingId });
    return settings;
  }

  /**
   * Host: let one person talk (or stop them) while "people can unmute themselves" is off.
   * Lasts until they leave; rejoining follows the room's setting again.
   */
  public static async allowParticipantMic(input: {
    meetingId: string;
    adminUserId: string;
    targetUserId: string;
    allow: boolean;
  }): Promise<{ updated: number }> {
    const meeting = await this.getRoomForAdminAction(input.meetingId, input.adminUserId);
    const settingsResult = await db.query(
      `SELECT allow_unmute, allow_screen_share FROM meeting_rooms WHERE id = $1::UUID`,
      [input.meetingId]
    );
    const settings = settingsResult.rows[0] ?? { allow_unmute: true, allow_screen_share: true };
    const base = publishSourcesFor(settings).filter(source => source !== "microphone");
    const updated = await LiveKitService.setPublishSources(
      meeting.livekit_room_name,
      input.allow ? [...base, "microphone"] : base,
      { onlyUserId: input.targetUserId }
    );
    return { updated };
  }

  /** Host: give the room more time ("+30 min"), up to MAX_ROOM_HOURS in total. */
  public static async extendMeeting(
    meetingId: string,
    adminUserId: string,
    minutes: number
  ): Promise<{ expires_at: string; duration_minutes: number }> {
    if (!EXTEND_STEPS.includes(minutes)) {
      throw new MeetingServiceError(400, "INVALID_EXTENSION", "Rooms can be extended by 15, 30 or 60 minutes");
    }
    const meeting = await this.getRoomForAdminAction(meetingId, adminUserId, false);
    const result = await db.query(
      `UPDATE meeting_rooms
       SET expires_at = expires_at + make_interval(mins => $2::INT),
           duration_minutes = duration_minutes + $2::INT
       WHERE id = $1::UUID
         AND expires_at + make_interval(mins => $2::INT) <= created_at + make_interval(hours => $3::INT)
       RETURNING expires_at, duration_minutes`,
      [meetingId, minutes, MAX_ROOM_HOURS]
    );
    if (!result.rows[0]) {
      throw new MeetingServiceError(
        409,
        "EXTEND_LIMIT",
        `Rooms can last at most ${MAX_ROOM_HOURS} hours`
      );
    }
    void this.emitToMeetingParticipants(meetingId, meeting.team_id, "meetings:updated", { meetingId });
    return result.rows[0];
  }

  /** The room admin turns off one person's microphone, camera or screen share. */
  public static async muteParticipant(input: {
    meetingId: string;
    adminUserId: string;
    targetUserId: string;
    source: "microphone" | "camera" | "screen";
  }): Promise<{ mutedCount: number }> {
    const meeting = await this.getRoomForAdminAction(input.meetingId, input.adminUserId);
    const mutedCount = await LiveKitService.muteParticipantSource(
      meeting.livekit_room_name,
      input.targetUserId,
      input.source
    );
    return { mutedCount };
  }

  /**
   * Removes a participant from the live room. Their join request is also marked as rejected
   * so they cannot simply fetch a new token and walk back in; they have to ask the admin again.
   */
  public static async removeParticipant(input: {
    meetingId: string;
    teamId: string;
    adminUserId: string;
    targetUserId: string;
  }): Promise<{ removed: boolean }> {
    if (input.targetUserId === input.adminUserId) {
      throw new MeetingServiceError(400, "CANNOT_REMOVE_SELF", "The room admin cannot remove themselves");
    }

    const meeting = await this.getRoomForAdminAction(input.meetingId, input.adminUserId);

    await db.query(
      `UPDATE meeting_join_requests
       SET status = 'rejected',
           responded_at = NOW(),
           responded_by = $3::UUID
       WHERE meeting_id = $1::UUID AND user_id = $2::UUID`,
      [input.meetingId, input.targetUserId, input.adminUserId]
    );

    // Tell the removed user why they were disconnected before the connection is dropped.
    IO.emitToRoom(`user:${input.targetUserId}`, "meetings:participant-removed", {
      meetingId: input.meetingId,
      meetingTitle: meeting.title,
    });

    await LiveKitService.removeParticipantsByUserId(meeting.livekit_room_name, input.targetUserId);

    void this.emitToTeamMembers(input.teamId, "meetings:updated", {
      meetingId: input.meetingId,
    });

    return { removed: true };
  }

  public static async getMeetingToken(
    meetingId: string,
    _teamId: string,
    user: ITokenUserInfo
  ): Promise<IMeetingTokenResult> {
    const roomResult = await db.query(
      `SELECT id, team_id, admin_user_id, title, livekit_room_name, expires_at, allow_unmute, allow_screen_share
       FROM meeting_rooms
       WHERE id = $1::UUID`,
      [meetingId]
    );

    const meeting = roomResult.rows[0];
    if (!meeting) {
      throw new MeetingServiceError(404, "MEETING_NOT_FOUND", "Meeting room not found or has ended");
    }

    const expiresAtMs = new Date(meeting.expires_at).getTime();
    const remainingMs = expiresAtMs - Date.now();
    if (remainingMs <= 0) {
      await this.cleanupExpiredMeetings();
      throw new MeetingServiceError(410, "MEETING_EXPIRED", "Meeting duration has ended and the room was removed");
    }

    const isAdmin = meeting.admin_user_id === user.id;

    if (!isAdmin) {
      const reqCheck = await db.query(
        `SELECT status
         FROM meeting_join_requests
         WHERE meeting_id = $1::UUID AND user_id = $2::UUID`,
        [meetingId, user.id]
      );
      const joinStatus = reqCheck.rows[0]?.status as JoinRequestStatus | undefined;
      if (joinStatus !== "approved") {
        throw new MeetingServiceError(
          403,
          joinStatus === "pending" ? "APPROVAL_PENDING" : "APPROVAL_REQUIRED",
          joinStatus === "pending"
            ? "Waiting for the room admin to approve your join request"
            : "Room admin approval is required before joining this meeting"
        );
      }
    }

    if (!LiveKitService.isConfigured()) {
      throw new MeetingServiceError(
        503,
        "LIVEKIT_NOT_CONFIGURED",
        "LiveKit credentials (LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET) are not configured in .env"
      );
    }

    const userProfileResult = await db.query(
      `SELECT name, email::TEXT AS email, avatar_url FROM users WHERE id = $1::UUID`,
      [user.id]
    );
    const userProfile = userProfileResult.rows[0];

    const ttlSeconds = Math.max(10, Math.floor(remainingMs / 1000));
    const token = await LiveKitService.generateRoomToken({
      roomName: meeting.livekit_room_name,
      userId: user.id,
      clientInstanceId: user.clientInstanceId || null,
      userName: userProfile?.name || user.name || userProfile?.email || user.email || "Member",
      userEmail: userProfile?.email || user.email || null,
      avatarUrl: userProfile?.avatar_url || user.avatar_url || null,
      isAdmin,
      ttlSeconds,
      publishSources: isAdmin
        ? undefined
        : publishSourcesFor({
            allow_unmute: meeting.allow_unmute !== false,
            allow_screen_share: meeting.allow_screen_share !== false,
          }),
    });

    return {
      token,
      wsUrl: LiveKitService.getWsUrl(),
      roomName: meeting.livekit_room_name,
      isAdmin,
      expiresAt: meeting.expires_at,
      meetingTitle: meeting.title,
    };
  }

  public static async deleteMeeting(
    meetingId: string,
    _teamId: string,
    userId: string
  ): Promise<void> {
    const roomResult = await db.query(
      `SELECT id, team_id, admin_user_id, title, livekit_room_name
       FROM meeting_rooms
       WHERE id = $1::UUID`,
      [meetingId]
    );

    const meeting = roomResult.rows[0];
    if (!meeting) {
      throw new MeetingServiceError(404, "MEETING_NOT_FOUND", "Meeting room not found");
    }

    if (meeting.admin_user_id !== userId) {
      throw new MeetingServiceError(403, "FORBIDDEN", "Only the room admin can delete this meeting room");
    }

    await LiveKitService.deleteRoom(meeting.livekit_room_name);
    await this.emitToMeetingParticipants(meetingId, meeting.team_id, "meetings:deleted", {
      meetingId,
      teamId: meeting.team_id,
      title: meeting.title,
    });
    await db.query(`DELETE FROM meeting_rooms WHERE id = $1::UUID`, [meetingId]);
  }
}
