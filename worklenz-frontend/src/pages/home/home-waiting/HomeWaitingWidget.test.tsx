import dayjs from 'dayjs';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IHomeWaitingTask } from '@/types/home/home-page.types';
import HomeWaitingWidget from './HomeWaitingWidget';

const mocks = vi.hoisted(() => ({ tasks: [] as unknown[], nudge: vi.fn() }));

vi.mock('@/api/home-page/home-page.api.service', () => ({
  useGetHomeWaitingQuery: () => ({ data: { body: mocks.tasks }, isError: false, refetch: () => {} }),
  useNudgeHomeTaskMutation: () => [mocks.nudge, { isLoading: false }],
}));
vi.mock('../home-widgets/useOpenHomeTask', () => ({ useOpenHomeTask: () => () => {} }));
vi.mock('react-router-dom', () => ({ useNavigate: () => () => {} }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options: { defaultValue?: string } & Record<string, unknown> = {}) =>
      (options.defaultValue ?? key).replace(/{{(\w+)}}/g, (_, name) => String(options[name])),
  }),
}));

const inDays = (days: number) => dayjs().add(days, 'day').format('YYYY-MM-DD');

const show = (fields: Partial<IHomeWaitingTask>) => {
  mocks.tasks = [
    {
      id: 'task-1',
      name: 'Send the photos',
      project_id: 'project-1',
      project_name: 'Website',
      project_color: null,
      day: inDays(-3),
      people: [{ team_member_id: 'member-1', user_id: 'user-1', name: 'Omar', avatar_url: null }],
      blocks_task_name: null,
      is_nudged: false,
      ...fields,
    },
  ];
  render(<HomeWaitingWidget />);
};

const nudgeButton = () => screen.queryByRole('button', { name: 'Remind Omar about Send the photos' });

describe('HomeWaitingWidget', () => {
  beforeEach(() => {
    mocks.nudge.mockReset().mockReturnValue({ unwrap: () => Promise.resolve() });
  });

  it('reminds the person about a late task', async () => {
    show({});
    expect(screen.getByText('3 days late')).toBeInTheDocument();
    await userEvent.click(nudgeButton() as HTMLElement);
    expect(mocks.nudge).toHaveBeenCalledWith('task-1');
  });

  it('has nothing to chase while there is time, unless the task holds up one of yours', () => {
    show({ day: inDays(5) });
    expect(nudgeButton()).toBeNull();
    expect(screen.getByText('On track')).toBeInTheDocument();
  });

  it('can chase a task that blocks yours at any time', () => {
    show({ day: inDays(5), blocks_task_name: 'Build the page' });
    expect(nudgeButton()).toBeInTheDocument();
    expect(screen.getByText(/blocks your Build the page/)).toBeInTheDocument();
  });

  it('says so when today’s reminder is already sent', () => {
    show({ is_nudged: true });
    expect(nudgeButton()).toBeNull();
    expect(screen.getByText('Reminded')).toBeInTheDocument();
  });

  it('offers no reminder to someone who never joined', () => {
    show({ people: [{ team_member_id: 'member-1', user_id: null, name: 'Omar', avatar_url: null }] });
    expect(nudgeButton()).toBeNull();
  });
});
