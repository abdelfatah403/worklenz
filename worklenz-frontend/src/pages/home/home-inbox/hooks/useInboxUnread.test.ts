import { configureStore } from '@reduxjs/toolkit';
import { describe, expect, it, vi } from 'vitest';
import homePageApi from '@/api/home-page/home-page.api.service';
import { projectCommentsApiService } from '@/api/projects/comments/project-comments.api.service';
import { teamChatsApiService } from '@/api/team-chats/team-chats.api.service';
import './useInboxUnread';

const answer = (body: unknown) => Promise.resolve({ done: true, body }) as never;

const loadUnread = async () => {
  const store = configureStore({
    reducer: { [homePageApi.reducerPath]: homePageApi.reducer },
    middleware: getDefault => getDefault().concat(homePageApi.middleware),
  });
  const { getInboxUnread } = homePageApi.endpoints as never as Record<
    string,
    { initiate: (withClients: boolean) => never }
  >;
  return ((await store.dispatch(getInboxUnread.initiate(false))) as { data?: number }).data;
};

describe('unread messages in the Inbox', () => {
  it('adds up project, personal and group chats without archived and muted ones', async () => {
    vi.spyOn(projectCommentsApiService, 'getInboxConversations').mockReturnValue(
      answer([
        { id: 'p1', unread_count: 2 },
        { id: 'p2', unread_count: 7 },
      ])
    );
    vi.spyOn(teamChatsApiService, 'getChats').mockReturnValue(
      answer([
        { id: 'c1', unread_count: 3 },
        { id: 'c2', unread_count: 4 },
      ])
    );
    vi.spyOn(teamChatsApiService, 'getFlags').mockReturnValue(
      answer([
        { key: 'p2', is_archived: true, is_favorite: false },
        { key: 'c2', is_archived: false, is_muted: true },
      ])
    );
    expect(await loadUnread()).toBe(5);
  });

  it('still counts the rest when one list fails', async () => {
    vi.spyOn(projectCommentsApiService, 'getInboxConversations').mockRejectedValue(new Error());
    vi.spyOn(teamChatsApiService, 'getChats').mockReturnValue(
      answer([{ id: 'c1', unread_count: 3 }])
    );
    vi.spyOn(teamChatsApiService, 'getFlags').mockReturnValue(answer([]));
    expect(await loadUnread()).toBe(3);
  });
});
