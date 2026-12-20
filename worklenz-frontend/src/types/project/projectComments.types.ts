export interface IMentionMember {
  id?: string /*user id*/;
  name?: string;
  team_member_id?: string;
}

export interface IMentionMemberViewModel extends IMentionMember {
  role: import('react/jsx-runtime').JSX.Element;
  email?: string;
  avatar_url?: string;
  color_code?: string;
  user_id?: string;
}

export interface IMentionMemberSelectOption {
  key: string;
  value: string;
  label: string;
}

export interface IProjectCommentsCreateRequest {
  project_id?: string;
  project_name?: string;
  team_id?: string;
  team_name?: string;
  content?: string;
  mentions?: IMentionMember[];
  reply_to_id?: string;
  /** The sender closed the preview of the message's link. */
  hide_link_preview?: boolean;
  attachments?: { name: string; url: string; key: string; type?: string; size?: number }[];
}

/** Someone taking part in a project's chat: a project member, an Owner/Admin or a Team Lead of a member. */
export interface IProjectChatParticipant {
  /** User id. */
  id: string;
  team_member_id: string;
  name: string | null;
  email: string | null;
  avatar_url: string | null;
  role_name: string | null;
  is_project_member: boolean;
  is_managing_team_lead: boolean;
}
