import { ITaskAttachment, ITaskAttachmentViewModel } from './task-attachment-view-model';

export interface ITaskCommentsCreateRequest {
  task_id?: string;
  content?: string;
  mentions?: any[];
  attachments?: ITaskAttachment[];
  /** The comment this one answers; the server hangs replies under the top-level comment. */
  reply_to_id?: string;
}

export interface ITaskAttachmentCreateRequest {
  task_id?: string;
  attachments?: ITaskAttachment[];
}

export interface ITaskComment {
  id?: string;
  content?: string;
  rawContent?: string;
  user_id?: string;
  team_member_id?: string;
  task_id?: string;
  created_at?: string;
  updated_at?: string;
  /** From the server: user_name and user_id (whose chat a click opens). */
  mentions?: { team_member_id?: string; name?: string; user_name?: string; user_id?: string }[];
}

export interface ITaskCommentViewModel extends ITaskComment {
  raw_content?: string;
  edit?: boolean;
  is_edited?: boolean;
  is_deleted?: boolean;
  member_name?: string;
  team_member_id?: string;
  avatar_url?: string;
  reactions?: ITaskCommentReaction;
  attachments?: ITaskAttachmentViewModel[];
  /** Set on replies: the top-level comment they belong under. */
  reply_to_id?: string | null;
}

export type ReactionType = 'like' | 'love' | 'celebrate' | 'support' | 'insightful' | 'curious';

export interface IReactionDetails {
  count: number;
  reacted_members: string[];
  reacted_member_ids: string[];
}

interface ITaskCommentReaction {
  [key: string]: IReactionDetails;
}
