import { IProjectUpdateCommentViewModel } from '@/types/project/project.types';

// Home > Inbox: personal and group chats (/api/v1/team-chats)

export type TeamChatType = 'direct' | 'group';

export interface ITeamChatPerson {
  id: string;
  name: string;
  avatar_url?: string | null;
  job_title?: string | null;
}

export interface ITeamChatMember {
  user_id: string;
  name: string;
  avatar_url?: string | null;
  job_title?: string | null;
  role: 'admin' | 'member';
  /** False once the person has been removed from the team. */
  is_active: boolean;
}

export interface ITeamChat {
  id: string;
  type: TeamChatType;
  /** Groups only: a personal chat is named after the other person. */
  name: string | null;
  /** Groups only. */
  image_url?: string | null;
  created_at: string;
  my_role: 'admin' | 'member';
  members: ITeamChatMember[];
  last_message_id?: string | null;
  last_at?: string | null;
  last_preview?: string;
  author_id?: string | null;
  author_name?: string | null;
  unread_count: number;
}

/** What the user did with a chat in their own inbox. `key` is a project, client or team chat id. */
export interface IInboxChatFlags {
  key: string;
  is_favorite: boolean;
  is_archived: boolean;
  /** Only notifies when the user is mentioned. */
  is_muted: boolean;
}

export interface IChatSearchResult {
  id: string;
  created_by?: string;
  avatar_url?: string | null;
  created_at?: string;
  text: string;
}

export interface ITeamChatMessagePayload {
  chat_id: string;
  message: IProjectUpdateCommentViewModel;
  preview: string;
}

/** Edited, deleted, reaction and pin events all name the message as `comment_id`. */
export interface ITeamChatMessageRefPayload {
  chat_id: string;
  comment_id: string;
}
