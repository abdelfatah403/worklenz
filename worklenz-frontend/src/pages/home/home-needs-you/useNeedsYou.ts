import homePageApi from '@/api/home-page/home-page.api.service';
import { projectCommentsApiService } from '@/api/projects/comments/project-comments.api.service';
import { getChatThreadApi } from '@/api/team-chats/chat-thread-api';
import { teamChatsApiService } from '@/api/team-chats/team-chats.api.service';
import taskCommentsApiService from '@/api/tasks/task-comments.api.service';
import { fetchUnreadCount } from '@/features/navbar/notificationSlice';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { SocketEvents } from '@/shared/socket-events';
import type { IServerResponse } from '@/types/common.types';
import type { IHomeUnreadComment } from '@/types/home/home-page.types';
import type { IInboxProjectConversation } from '@/types/home/inbox.types';
import type { ITeamChat } from '@/types/home/team-chat.types';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { rowsOf, useRefetchOnMessages } from '../home-inbox/hooks/useInboxUnread';

/** Something teammates wrote that the user hasn't read: comments on a task, or messages in a chat. */
export interface INeedsYouItem {
  kind: 'mention' | 'comment' | 'project' | 'chat';
  /** The task, project or chat it is in. */
  id: string;
  authorName: string;
  avatarUrl?: string | null;
  text: string;
  at: string;
  /** The name of the task, project or group it is in; null in a personal chat. */
  place: string | null;
  /** Task comments only. */
  projectId?: string;
  authorTeamMemberId?: string | null;
}

const fromComment = (row: IHomeUnreadComment): INeedsYouItem => ({
  kind: row.is_mention ? 'mention' : 'comment',
  id: row.task_id,
  authorName: row.author_name,
  avatarUrl: row.author_avatar_url,
  text: row.excerpt,
  at: row.created_at,
  place: decodeHtmlEntities(row.task_name),
  projectId: row.project_id,
  authorTeamMemberId: row.author_team_member_id,
});

const fromProjectChat = (row: IInboxProjectConversation): INeedsYouItem => ({
  kind: 'project',
  id: row.id,
  authorName: row.author_name ?? '',
  text: row.last_preview ?? '',
  at: row.last_at ?? '',
  place: decodeHtmlEntities(row.name),
});

const fromTeamChat = (chat: ITeamChat): INeedsYouItem => ({
  kind: 'chat',
  id: chat.id,
  authorName: chat.author_name ?? '',
  avatarUrl: chat.members.find(member => member.user_id === chat.author_id)?.avatar_url,
  text: chat.last_preview ?? '',
  at: chat.last_at ?? chat.created_at,
  place: chat.type === 'group' ? chat.name : null,
});

/** One list out of all of them, the newest first. Archived chats stay out, as they do of the Inbox count. */
export const mergeNeedsYou = (
  comments: IHomeUnreadComment[],
  projects: IInboxProjectConversation[],
  chats: ITeamChat[],
  archivedIds: ReadonlySet<string>
): INeedsYouItem[] => {
  const isWaiting = (row: { id: string; unread_count: number }) => row.unread_count > 0 && !archivedIds.has(row.id);
  return [
    ...comments.map(fromComment),
    ...projects.filter(isWaiting).map(fromProjectChat),
    ...chats.filter(isWaiting).map(fromTeamChat),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
};

const api = homePageApi.injectEndpoints({
  endpoints: builder => ({
    getNeedsYou: builder.query<INeedsYouItem[], void>({
      queryFn: async (_arg, _api, _options, fetchWithBase) => {
        const [comments, projects, chats, flags] = await Promise.all([
          fetchWithBase('/home/needs-you'),
          rowsOf(projectCommentsApiService.getInboxConversations()),
          rowsOf(teamChatsApiService.getChats()),
          rowsOf(teamChatsApiService.getFlags()),
        ]);
        if (comments.error) return { error: comments.error };
        const rows = (comments.data as IServerResponse<IHomeUnreadComment[]>).body ?? [];
        const archivedIds = new Set(flags.filter(flag => flag.is_archived).map(flag => flag.key));
        return { data: mergeNeedsYou(rows, projects, chats, archivedIds) };
      },
    }),
    markCommentsRead: builder.mutation<IServerResponse<null>, string>({
      query: taskId => ({ url: `/home/needs-you/${taskId}/read`, method: 'PUT' }),
    }),
  }),
});

const isComment = (item: INeedsYouItem) => item.kind === 'mention' || item.kind === 'comment';
const chatApiOf = (item: INeedsYouItem) => getChatThreadApi(item.kind === 'project' ? 'project' : 'chat');

const sendReply = (item: INeedsYouItem, text: string): Promise<IServerResponse<unknown>> => {
  if (!isComment(item)) {
    return chatApiOf(item).createProjectComment({ project_id: item.id, content: text, mentions: [] });
  }
  // A comment on the same task. It starts with an @mention of the author, so they are told about it.
  const author = item.authorTeamMemberId && { team_member_id: item.authorTeamMemberId, name: item.authorName };
  return taskCommentsApiService.create({
    task_id: item.id,
    content: author ? `@${author.name} ${text}` : text,
    mentions: author ? [author] : [],
    attachments: [],
  });
};

/** The unread list, kept live, and what can be done about an item on it. */
export const useNeedsYou = () => {
  const dispatch = useAppDispatch();
  const { data, isError, refetch } = api.useGetNeedsYouQuery(undefined, { refetchOnMountOrArgChange: true });
  const [markCommentsRead] = api.useMarkCommentsReadMutation();
  useRefetchOnMessages(refetch, SocketEvents.NOTIFICATIONS_UPDATE.toString());

  /** Takes the item off the list at once; it comes back if the server didn't get it. */
  const markRead = async (item: INeedsYouItem) => {
    dispatch(
      api.util.updateQueryData('getNeedsYou', undefined, items =>
        items.filter(other => other.id !== item.id || other.kind !== item.kind)
      )
    );
    try {
      if (isComment(item)) {
        await markCommentsRead(item.id).unwrap();
        dispatch(fetchUnreadCount());
      } else {
        await chatApiOf(item).markConversationRead(item.id);
      }
    } catch {
      refetch();
    }
  };

  const reply = async (item: INeedsYouItem, text: string) => {
    const response = await sendReply(item, text);
    if (!response.done) throw new Error(response.message ?? undefined);
    if (isComment(item)) {
      // Lets an open task drawer for this task show the new comment.
      document.dispatchEvent(new CustomEvent('task-comment-create', { detail: { taskId: item.id } }));
    }
    await markRead(item);
  };

  return { items: data, isError, refetch, markRead, reply };
};
