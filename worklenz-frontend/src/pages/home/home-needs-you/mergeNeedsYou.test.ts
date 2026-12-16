import { describe, expect, it, vi } from 'vitest';
import type { IHomeUnreadComment } from '@/types/home/home-page.types';
import type { IInboxProjectConversation } from '@/types/home/inbox.types';
import type { ITeamChat } from '@/types/home/team-chat.types';
import { mergeNeedsYou } from './useNeedsYou';

vi.mock('@/app/store', () => ({ store: { getState: () => ({}), dispatch() {}, subscribe() {} } }));

const comment = (fields: Partial<IHomeUnreadComment>): IHomeUnreadComment => ({
  id: 'comment-1',
  task_id: 'task-1',
  task_name: 'Fix &amp; ship',
  project_id: 'project-1',
  is_mention: false,
  unread_count: 1,
  author_team_member_id: 'member-1',
  author_name: 'Omar',
  author_avatar_url: null,
  excerpt: 'Done?',
  created_at: '2026-12-16T08:00:00Z',
  ...fields,
});

const project = (fields: Partial<IInboxProjectConversation>) =>
  ({
    id: 'project-1',
    name: 'Website',
    author_name: 'Lina',
    last_preview: 'New files are up',
    last_at: '2026-12-16T09:00:00Z',
    unread_count: 2,
    ...fields,
  }) as IInboxProjectConversation;

const chat = (fields: Partial<ITeamChat>) =>
  ({
    id: 'chat-1',
    type: 'direct',
    name: null,
    author_id: 'user-2',
    author_name: 'Sara',
    last_preview: 'Lunch?',
    last_at: '2026-12-16T10:00:00Z',
    created_at: '2026-12-01T10:00:00Z',
    unread_count: 1,
    members: [{ user_id: 'user-2', avatar_url: 'sara.png' }],
    ...fields,
  }) as ITeamChat;

describe('mergeNeedsYou', () => {
  it('makes one list of everything unread, the newest first', () => {
    const items = mergeNeedsYou([comment({})], [project({})], [chat({})], new Set());
    expect(items.map(item => [item.kind, item.authorName, item.place])).toEqual([
      ['chat', 'Sara', null],
      ['project', 'Lina', 'Website'],
      ['comment', 'Omar', 'Fix & ship'],
    ]);
  });

  it('leaves out chats that are read or archived', () => {
    const read = chat({ id: 'chat-2', unread_count: 0 });
    expect(mergeNeedsYou([], [project({})], [chat({}), read], new Set(['project-1', 'chat-1']))).toEqual([]);
  });

  it('tells a mention from a comment, and a group from a personal chat', () => {
    const [group, mention] = mergeNeedsYou(
      [comment({ is_mention: true })],
      [],
      [chat({ type: 'group', name: 'Design' })],
      new Set()
    );
    expect(mention.kind).toBe('mention');
    expect(group).toMatchObject({ place: 'Design', avatarUrl: 'sara.png' });
  });
});
