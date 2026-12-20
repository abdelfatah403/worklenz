import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options: { defaultValue: string; total?: number }) =>
      options.defaultValue.replace('{{total}}', String(options.total)),
  }),
}));
vi.mock('@/api/teams/teams.api.service', () => ({ teamsApiService: {} }));

import { showChatNotification } from '@/components/navbar/notifications/notifications-drawer/notification/push-notification-template';
import { getChatKey, isNewChatAlert } from '../chat-alerts';

const inbox = '/worklenz/home/inbox';

describe('chat notifications', () => {
  it('belong to their chat, except mentions and anything else', () => {
    expect(getChatKey({ url: `${inbox}?chat=c1&comment=m1` })).toBe('chat:c1');
    expect(getChatKey({ url: `${inbox}?project=p1&comment=m1`, notification_type_key: 'PROJECT_COMMENT_ADDED' })).toBe('project:p1');
    expect(getChatKey({ url: `${inbox}?project=p1&comment=m1`, notification_type_key: 'PROJECT_COMMENT_MENTION' })).toBeNull();
    expect(getChatKey({ url: '/worklenz/projects/p1' })).toBeNull();
    expect(getChatKey({})).toBeNull();
  });

  it('count a message that arrives twice once', () => {
    expect(isNewChatAlert(`${inbox}?chat=c1&comment=m1`)).toBe(true);
    expect(isNewChatAlert(`${inbox}?chat=c1&comment=m1`)).toBe(false);
    expect(isNewChatAlert(`${inbox}?chat=c1&comment=m2`)).toBe(true);
  });

  it('share one pop-up per chat, which counts up and starts again once closed', async () => {
    const send = (chat: string, message: string) => {
      let isNew = false;
      act(() => {
        isNew = showChatNotification(chat, { id: '', team: 'T', team_id: '', message });
      });
      return isNew;
    };
    expect(send('chat:a', 'first')).toBe(true);
    for (let i = 2; i <= 10; i++) expect(send('chat:a', `message ${i}`)).toBe(false);
    expect(send('chat:b', 'other chat')).toBe(true);

    expect(await screen.findByText('New messages: 10')).toBeInTheDocument();
    expect(screen.getByText('message 10')).toBeInTheDocument();
    expect(screen.queryByText('first')).toBeNull();
    expect(document.querySelectorAll('.ant-notification-notice')).toHaveLength(2);

    const popup = screen.getByText('message 10').closest('.ant-notification-notice') as HTMLElement;
    fireEvent.click(popup.querySelector('.ant-notification-notice-close') as HTMLElement);
    await waitFor(() => expect(send('chat:a', 'again')).toBe(true));
  });
});
