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
