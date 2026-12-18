export type JoinRequestStatus = 'pending' | 'approved' | 'rejected';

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
  my_join_status: JoinRequestStatus | 'none';
  approved_count: number;
  pending_count: number;
  /** Nobody new can ask to join. */
  locked?: boolean;
  /** The host's note to people waiting to be let in. */
  waiting_note?: string | null;
  /** Teammates walk straight in instead of knocking. */
  team_auto_admit?: boolean;
  /** Off: only the host can let people talk. */
  allow_unmute?: boolean;
  /** Off: only the host can share a screen. */
  allow_screen_share?: boolean;
  /** Off: only the host's chat messages are shown. */
  allow_chat?: boolean;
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

export interface IMeetingsListResponse {
  livekitConfigured: boolean;
  meetings: IMeetingSummary[];
}

export interface IMeetingDetailResponse {
  livekitConfigured: boolean;
  meeting: IMeetingDetail;
}

export interface ICreateMeetingRequest {
  title: string;
  description?: string;
  durationMinutes: number;
}

export interface IRespondJoinRequestPayload {
  meetingId: string;
  requestId: string;
  action: 'approve' | 'reject';
}

export interface IMeetingTokenResponse {
  token: string;
  wsUrl: string;
  roomName: string;
  isAdmin: boolean;
  expiresAt: string;
  meetingTitle: string;
}

export interface IMeetingJoinRequestSocketPayload {
  meetingId: string;
  meetingTitle: string;
  request: IMeetingJoinRequestItem;
}

export interface IMeetingParticipantRemovedSocketPayload {
  meetingId: string;
  meetingTitle: string;
}

export interface IMuteAllParticipantsResponse {
  mutedCount: number;
}

export interface IRemoveMeetingParticipantPayload {
  meetingId: string;
  userId: string;
}

export interface IMeetingJoinResponseSocketPayload {
  meetingId: string;
  requestId: string;
  status: JoinRequestStatus;
  meetingTitle: string;
}

export interface IMeetingLifecycleSocketPayload {
  meetingId: string;
  teamId?: string;
  title?: string;
}

export type ScheduleRepeat = 'daily' | 'weekdays' | 'weekly';
export type InviteResponse = 'pending' | 'going' | 'not_going';

/** A meeting planned for later (see the server's scheduled-meetings.service). */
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
  /** The live room once the host has started it. */
  room_id: string | null;
  /** Every time it happens in the asked range (calendar only). */
  occurrences?: string[];
}

export interface IScheduleMeetingRequest {
  title: string;
  description?: string | null;
  starts_at: string;
  duration_minutes: number;
  repeat: ScheduleRepeat | null;
  time_zone: string;
  reminder_minutes: number;
  skip_knock: boolean;
  invitee_user_ids: string[];
  project_id?: string | null;
  task_id?: string | null;
}

/** The host's switches in the room's settings window. */
export interface IRoomSettings {
  team_auto_admit: boolean;
  allow_unmute: boolean;
  allow_screen_share: boolean;
  allow_chat: boolean;
}
