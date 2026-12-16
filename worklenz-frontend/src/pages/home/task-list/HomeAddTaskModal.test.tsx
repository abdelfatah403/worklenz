import dayjs from 'dayjs';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigProvider, theme } from 'antd';
import { SocketEvents } from '@/shared/socket-events';
import type { IProject } from '@/types/project/project.types';
import HomeAddTaskModal from './HomeAddTaskModal';

const mocks = vi.hoisted(() => {
  const handlers = new Map<string, (data: unknown) => void>();
  return {
    dispatch: vi.fn(),
    projects: { body: [] as IProject[] },
    state: {
      priorityReducer: {
        priorities: [
          { id: 'high', name: 'High', value: '2' },
          { id: 'medium', name: 'Medium', value: '1' },
        ],
      },
      teamMembersReducer: {
        teamMembers: {
          data: [
            { id: 'me', name: 'Sara Ali', email: 'sara@acme.test' },
            { id: 'omar', name: 'Omar Adel', email: 'omar@acme.test' },
          ],
        },
      },
    },
    handlers,
    socket: {
      emit: vi.fn(),
      once: vi.fn((event: string, handler: (data: unknown) => void) => handlers.set(event, handler)),
    },
    reply: (event: string, data: unknown) => handlers.get(event)?.(data),
  };
});

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));
vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => mocks.dispatch }));
vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (state: typeof mocks.state) => unknown) => selector(mocks.state),
}));
vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({ getCurrentSession: () => ({ id: 'user-1', team_id: 'team-1', team_member_id: 'me' }) }),
}));
vi.mock('@/socket/socketContext', () => ({ useSocket: () => ({ socket: mocks.socket }) }));
vi.mock('@/api/home-page/home-page.api.service', () => ({
  default: { util: { invalidateTags: () => ({ type: 'invalidate' }) } },
  useGetProjectsByTeamQuery: () => ({ data: mocks.projects }),
}));
vi.mock('@/features/taskAttributes/taskPrioritySlice', () => ({ fetchPriorities: vi.fn() }));
vi.mock('@/features/team-members/team-members.slice', () => ({ getTeamMembers: vi.fn() }));
vi.mock('@/features/projects/singleProject/members/projectMembersSlice', () => ({ toggleProjectMemberDrawer: vi.fn() }));
vi.mock('@/features/settings/member/memberSlice', () => ({
  toggleInviteMemberDrawer: vi.fn(),
  setInviteMemberPrefillEmail: vi.fn(),
}));
vi.mock('@/api/tasks/tasks.api.service', () => ({ tasksApiService: { getTaskListV3: vi.fn() } }));
vi.mock('@/components/common/invite-project-members/InviteProjectMembers', () => ({ default: () => null }));
vi.mock('@/components/projects/create-project-modal/create-project-modal', () => ({ CreateProjectModal: () => null }));

const projects = [
  { id: 'p1', name: 'Research &amp; Development' },
  { id: 'p2', name: 'Client &#x27;Portal&#x27;' },
];
const onClose = vi.fn();
const onTaskCreated = vi.fn();

const emitted = (event: keyof typeof SocketEvents) =>
  mocks.socket.emit.mock.calls.filter(([name]) => name === SocketEvents[event].toString()).map(([, body]) => JSON.parse(body as string));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.handlers.clear();
  mocks.projects = { body: projects };
});

describe.each(['light', 'dark'])('HomeAddTaskModal in %s theme', mode => {
  const modal = (defaultProjectId?: string, open = true) => (
    <ConfigProvider theme={{ algorithm: mode === 'dark' ? theme.darkAlgorithm : theme.defaultAlgorithm }}>
      <HomeAddTaskModal
        open={open}
        defaultDate={null}
        defaultProjectId={defaultProjectId}
        onClose={onClose}
        onTaskCreated={onTaskCreated}
      />
    </ConfigProvider>
  );
  const projectButton = () => screen.getByRole('button', { name: 'Project' });
  const nameBox = () => screen.getByRole('textbox', { name: 'Task Name' });

  it('starts on the supplied project, today and Medium, with nobody assigned', async () => {
    render(modal('p2'));
    expect(projectButton()).toHaveTextContent("Client 'Portal'");
    expect(screen.getByRole('button', { name: 'Deadline' })).toHaveTextContent('Today');
    expect(screen.getByRole('button', { name: 'Priority' })).toHaveTextContent('Medium');
    expect(screen.getByRole('button', { name: 'Assignees' })).toHaveTextContent('Assign');
    await waitFor(() => expect(nameBox()).toHaveFocus());
  });

  it('leaves the project to the user, and creates nothing until one is picked', async () => {
    const user = userEvent.setup();
    render(modal());
    expect(projectButton()).toHaveTextContent('Choose a project');
    await user.type(nameBox(), 'Logo{Enter}');
    expect(emitted('QUICK_TASK')).toEqual([]);
    expect(screen.getByRole('button', { name: /Create Task/ })).toBeDisabled();

    await user.click(projectButton());
    await user.click(await screen.findByRole('option', { name: /Client 'Portal'/ }));
    expect(projectButton()).toHaveTextContent("Client 'Portal'");
    expect(screen.getByRole('button', { name: /Create Task/ })).toBeEnabled();
  });

  it('keeps the supplied project when projects arrive late, and what was typed', async () => {
    mocks.projects = { body: [] };
    const { rerender } = render(modal('p2'));
    fireEvent.change(nameBox(), { target: { value: 'Keep my draft' } });
    mocks.projects = { body: projects };
    rerender(modal('p2'));
    await waitFor(() => expect(projectButton()).toHaveTextContent("Client 'Portal'"));
    expect(nameBox()).toHaveValue('Keep my draft');
  });

  it('keeps the chosen project and the draft when the projects refresh', () => {
    const { rerender } = render(modal('p2'));
    fireEvent.change(nameBox(), { target: { value: 'Keep my draft' } });
    mocks.projects = { body: [...projects].reverse() };
    rerender(modal('p2'));
    expect(projectButton()).toHaveTextContent("Client 'Portal'");
    expect(nameBox()).toHaveValue('Keep my draft');
  });
});

describe('creating a task', () => {
  const renderModal = () =>
    render(<HomeAddTaskModal open defaultDate={null} defaultProjectId="p1" onClose={onClose} onTaskCreated={onTaskCreated} />);

  it('creates it on Enter, unassigned, and closes', async () => {
    renderModal();
    await userEvent.type(screen.getByRole('textbox', { name: 'Task Name' }), 'Pricing page{Enter}');

    expect(emitted('QUICK_TASK')).toEqual([
      expect.objectContaining({
        name: 'Pricing page',
        project_id: 'p1',
        end_date: dayjs().format('YYYY-MM-DD'),
        priority_id: 'medium',
      }),
    ]);
    mocks.reply(SocketEvents.QUICK_TASK.toString(), { id: 't1', project_id: 'p1' });
    expect(emitted('QUICK_ASSIGNEES_UPDATE')).toEqual([]);
    expect(onTaskCreated).toHaveBeenCalledWith({ id: 't1', project_id: 'p1' });
    expect(onClose).toHaveBeenCalled();
  });

  it('can have no deadline and other people', async () => {
    const user = userEvent.setup();
    renderModal();
    await user.click(screen.getByRole('button', { name: 'Deadline' }));
    await user.click(await screen.findByRole('button', { name: /No deadline/ }));
    await user.click(screen.getByRole('button', { name: 'Assignees' }));
    await user.click(await screen.findByRole('checkbox', { name: /Omar Adel/ }));
    expect(screen.getByRole('button', { name: 'Assignees' })).toHaveTextContent('Omar');

    await user.type(screen.getByRole('textbox', { name: 'Task Name' }), 'Logo{Control>}{Enter}{/Control}');
    expect(emitted('QUICK_TASK')[0].end_date).toBeUndefined();
    mocks.reply(SocketEvents.QUICK_TASK.toString(), { id: 't1', project_id: 'p1' });
    expect(emitted('QUICK_ASSIGNEES_UPDATE').map(body => body.team_member_id)).toEqual(['omar']);
  });

  it('stays open for the next task with "Create more"', async () => {
    const user = userEvent.setup();
    renderModal();
    await user.click(screen.getByRole('switch'));
    await user.type(screen.getByRole('textbox', { name: 'Task Name' }), 'First{Enter}');
    mocks.reply(SocketEvents.QUICK_TASK.toString(), { id: 't1', project_id: 'p1' });

    expect(onTaskCreated).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Task Name' })).toHaveValue(''));
    expect(screen.getByRole('button', { name: 'Project' })).toHaveTextContent('Research & Development');
  });

  it('creates nothing without a name', async () => {
    renderModal();
    expect(screen.getByRole('button', { name: /Create Task/ })).toBeDisabled();
    await userEvent.type(screen.getByRole('textbox', { name: 'Task Name' }), '   {Enter}');
    expect(emitted('QUICK_TASK')).toEqual([]);
  });

  it('says why when the server refuses, and stays open', async () => {
    renderModal();
    await userEvent.type(screen.getByRole('textbox', { name: 'Task Name' }), 'Logo{Enter}');
    mocks.reply(SocketEvents.QUICK_TASK.toString(), { error: true, message: 'Only leads can add tasks here.' });
    expect(await screen.findByText('Only leads can add tasks here.')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
