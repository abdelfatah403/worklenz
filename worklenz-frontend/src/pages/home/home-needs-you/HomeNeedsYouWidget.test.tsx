import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomeNeedsYouWidget from './HomeNeedsYouWidget';
import type { INeedsYouItem } from './useNeedsYou';

const mocks = vi.hoisted(() => ({
  items: [] as unknown[],
  reply: vi.fn(),
  markRead: vi.fn(),
  openTask: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock('./useNeedsYou', () => ({
  useNeedsYou: () => ({
    items: mocks.items,
    isError: false,
    refetch: () => {},
    reply: mocks.reply,
    markRead: mocks.markRead,
  }),
}));
vi.mock('../home-widgets/useOpenHomeTask', () => ({ useOpenHomeTask: () => mocks.openTask }));
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.navigate }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options: { defaultValue?: string } & Record<string, unknown> = {}) =>
      (options.defaultValue ?? key).replace(/{{(\w+)}}/g, (_, name) => String(options[name])),
  }),
}));

const mention: INeedsYouItem = {
  kind: 'mention',
  id: 'task-1',
  authorName: 'Omar',
  text: 'Can you check this?',
  at: new Date().toISOString(),
  place: 'Fix login',
  projectId: 'project-1',
  authorTeamMemberId: 'member-1',
};
const chat: INeedsYouItem = { ...mention, kind: 'chat', id: 'chat-1', authorName: 'Sara', text: '', place: null };

describe('HomeNeedsYouWidget', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.items = [mention, chat];
    mocks.reply.mockResolvedValue(undefined);
  });

  it('answers the newest item right there with Enter, and keeps Shift+Enter for a new line', async () => {
    const user = userEvent.setup();
    render(<HomeNeedsYouWidget />);

    await user.type(screen.getByRole('textbox', { name: 'Reply to Omar' }), 'Yes{Shift>}{Enter}{/Shift}today{Enter}');
    expect(mocks.reply).toHaveBeenCalledTimes(1);
    expect(mocks.reply).toHaveBeenCalledWith(mention, 'Yes\ntoday');
  });

  it('never sends an empty reply', async () => {
    const user = userEvent.setup();
    render(<HomeNeedsYouWidget />);

    await user.type(screen.getByRole('textbox'), '   {Enter}');
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(mocks.reply).not.toHaveBeenCalled();
  });

  it('keeps the text when sending fails', async () => {
    mocks.reply.mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    render(<HomeNeedsYouWidget />);

    await user.type(screen.getByRole('textbox'), 'On it');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(screen.getByRole('textbox')).toBeEnabled());
    expect(screen.getByRole('textbox')).toHaveValue('On it');
  });

  it('moves the reply box to the item whose Reply is pressed', async () => {
    const user = userEvent.setup();
    render(<HomeNeedsYouWidget />);

    await user.click(screen.getByRole('button', { name: 'Reply to Sara' }));
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    expect(screen.getByRole('textbox', { name: 'Reply to Sara' })).toHaveFocus();
  });

  it('opens a comment in its task and marks it read; a chat opens in the Inbox', async () => {
    const user = userEvent.setup();
    render(<HomeNeedsYouWidget />);

    await user.click(screen.getByRole('button', { name: /Omar mentioned you in Fix login/ }));
    expect(mocks.openTask).toHaveBeenCalledWith('task-1', 'project-1');
    expect(mocks.markRead).toHaveBeenCalledWith(mention);

    await user.click(screen.getByRole('button', { name: /Sara sent you a message/ }));
    expect(mocks.navigate).toHaveBeenCalledWith('/worklenz/home/inbox?chat=chat-1');
    expect(mocks.markRead).toHaveBeenCalledTimes(1);
  });
});
