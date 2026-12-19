import dayjs from 'dayjs';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IHomeTasksConfig, IMyTasksOverview } from '@/types/home/home-page.types';
import type { IMyTask } from '@/types/home/my-tasks.types';
import HomeMyTasksView from './HomeMyTasksView';

const inDays = (days: number) => dayjs().add(days, 'day').format('YYYY-MM-DD');

const mocks = vi.hoisted(() => ({
  listQuery: vi.fn(),
  tasks: [] as unknown[],
  total: undefined as number | undefined,
  overview: undefined as unknown,
  setDeadline: vi.fn(),
  dispatch: vi.fn(),
  addTaskModal: vi.fn(),
}));

vi.mock('@/api/home-page/home-page.api.service', () => {
  const list = () => {
    const data = { body: { tasks: mocks.tasks, total: mocks.total ?? mocks.tasks.length } };
    return { data, currentData: data, isError: false, refetch: () => {} };
  };
  return {
    default: { util: { invalidateTags: () => ({ type: 'invalidate' }) } },
    applyDeadlineToCachedTasks: vi.fn(),
    useGetMyTasksOverviewQuery: () => ({ data: { body: mocks.overview } }),
    useGetMyTasksQuery: (args: unknown, options: { skip?: boolean }) => {
      if (!options.skip) mocks.listQuery(args);
      return list();
    },
    useGetTaskFilterOptionsQuery: () => ({
      data: {
        body: {
          projects: [
            { project_id: 'p1', project_name: 'Website' },
            { project_id: 'p2', project_name: 'Mobile App' },
          ],
          statuses: [{ name: 'To Do' }],
          assignees: [{ team_member_id: 'm1', name: 'Omar' }],
        },
      },
    }),
  };
});
vi.mock('@/components/home-tasks/taskDatePicker/useSetTaskDeadline', () => ({
  useSetTaskDeadline: () => mocks.setDeadline,
}));
vi.mock('./task-list/HomeTaskRow', () => ({
  HomeTaskRow: ({ task }: { task: IMyTask }) => <div role="listitem">{task.name}</div>,
}));
vi.mock('./task-list/useTogglePin', () => ({ useTogglePin: () => () => {} }));
vi.mock('./task-list/useOpenTaskInList', () => ({ useOpenTaskInList: () => () => {} }));
vi.mock('./task-list/HomeAddTaskModal', () => ({
  default: (props: { open: boolean }) => {
    if (props.open) mocks.addTaskModal(props);
    return null;
  },
}));
vi.mock('@/utils/session-helper', () => ({ getUserSession: () => ({ id: 'user-1' }) }));
vi.mock('@/hooks/useTimerInitialization', () => ({ useTimerInitialization: () => {} }));
vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => mocks.dispatch }));
vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (select: (state: unknown) => unknown) =>
    select({ themeReducer: { mode: 'light' }, priorityReducer: { priorities: [] } }),
}));
vi.mock('@/features/taskAttributes/taskLabelSlice', () => ({ fetchLabels: () => ({}) }));
vi.mock('@/features/taskAttributes/taskPrioritySlice', () => ({ fetchPriorities: () => ({}) }));
vi.mock('@/features/team-members/team-members.slice', () => ({ getTeamMembers: () => ({}) }));
vi.mock('./home-widgets/HomeWidgetCard', () => ({ WidgetError: () => null, WidgetLoading: () => <p>Loading</p> }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options: { defaultValue?: string } & Record<string, unknown> = {}) =>
      (options.defaultValue ?? key).replace(/{{(\w+)}}/g, (_, name) => String(options[name])),
  }),
}));

const task = (name: string, day: string | null, fields: Partial<IMyTask> = {}) =>
  ({ id: name, name, project_id: 'p1', project_name: 'Website', end_date: day ?? undefined, ...fields }) as IMyTask;

const renderPage = (path = '/worklenz/home/my-tasks') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <HomeMyTasksView />
    </MemoryRouter>
  );

const lastListArgs = () => mocks.listQuery.mock.lastCall?.[0] as IHomeTasksConfig;
const stripCell = (name: RegExp) =>
  within(screen.getByRole('group', { name: 'Tasks by deadline' })).getByRole('button', { name });

describe('HomeMyTasksView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mocks.total = undefined;
    mocks.tasks = [task('Old task', inDays(-3)), task('Now task', inDays(0)), task('Someday task', null)];
    mocks.overview = {
      today: inDays(0),
      counts: { assigned_to_me: 3, assigned_by_me: 6, reporter: 2, all: 9 },
      due: [
        { day: 'late', project_color: null, count: 1 },
        { day: inDays(0), project_color: null, count: 1 },
        { day: 'none', project_color: null, count: 1 },
      ],
    } satisfies IMyTasksOverview;
  });

  it('opens on all tasks in one list, soonest deadline first', () => {
    renderPage();
    expect(lastListArgs()).toMatchObject({ tasks_group_by: 2, sortField: 'end_date', sortOrder: 'asc' });
    expect(screen.getByRole('button', { name: /^All\s*9/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryAllByRole('heading', { level: 3 })).toEqual([]);
  });

  it('sums up what needs attention under the title', () => {
    renderPage();
    expect(screen.getByText('1 late').closest('p')).toHaveTextContent('1 late · 1 due today · 9 open');
  });

  it('jumps to the search box on "/", except while typing elsewhere', async () => {
    const user = userEvent.setup();
    renderPage();
    const search = screen.getByRole('textbox', { name: /Search tasks/ });
    await user.keyboard('/');
    await waitFor(() => expect(search).toHaveFocus());
    expect(search).toHaveValue('');
    await user.type(search, 'a/b');
    expect(search).toHaveValue('a/b');
  });

  it('sorts by a column, and the other way round on a second click', async () => {
    const user = userEvent.setup();
    renderPage();
    const projectColumn = screen.getByRole('columnheader', { name: 'Project' });
    await user.click(within(projectColumn).getByRole('button'));
    expect(lastListArgs()).toMatchObject({ sortField: 'project_name', sortOrder: 'asc' });
    expect(screen.getByRole('columnheader', { name: 'Project' })).toHaveAttribute('aria-sort', 'ascending');

    await user.click(within(projectColumn).getByRole('button'));
    expect(lastListArgs()).toMatchObject({ sortField: 'project_name', sortOrder: 'desc' });
  });

  it('groups on request, and keeps the chosen sort inside each group', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: 'Task' }));
    await user.click(screen.getByRole('button', { name: /Group:/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Deadline' }));
    expect(lastListArgs()).toMatchObject({
      sortField: 'end_date',
      thenSortField: 'name',
      thenSortOrder: 'asc',
    });
    expect(screen.getAllByRole('heading', { level: 3 }).map(heading => heading.textContent)).toEqual([
      'Late1',
      'Today1',
      'No deadline1',
    ]);
  });

  it('opens on what a link asks for', () => {
    const { unmount } = renderPage('/worklenz/home/my-tasks?filter=assigned-by-me');
    expect(lastListArgs().tasks_group_by).toBe(1);
    unmount();

    renderPage('/worklenz/home/my-tasks?filter=overdue');
    expect(lastListArgs()).toMatchObject({ tasks_group_by: 0, dueTo: inDays(-1) });
    expect(stripCell(/^Late:/)).toHaveAttribute('aria-pressed', 'true');
  });

  it('has a tab for the tasks the user is a reporter of', async () => {
    renderPage();
    await userEvent.click(screen.getByRole('button', { name: /^I'm a reporter/ }));
    expect(lastListArgs().tasks_group_by).toBe(3);
  });

  it('finds tasks nobody has with the assignee filter, and drops it where it can match nothing', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: 'Assignee' }));
    await user.click(await screen.findByRole('checkbox', { name: 'Unassigned' }));
    expect(lastListArgs()).toMatchObject({ tasks_group_by: 2, assigneeIds: ['none'] });

    await user.click(screen.getByRole('button', { name: /^Assigned by me/ }));
    expect(lastListArgs()).toMatchObject({ tasks_group_by: 1, assigneeIds: undefined });
  });

  it('lists one day when it is clicked, and every day again when it is clicked once more', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(stripCell(/^Today/));
    expect(lastListArgs()).toMatchObject({ dueFrom: inDays(0), dueTo: inDays(0) });

    await user.click(stripCell(/^Today/));
    expect(lastListArgs().dueFrom).toBeUndefined();
  });

  it('searches once the typing pauses', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.type(screen.getByRole('textbox'), 'logo');
    await waitFor(() => expect(lastListArgs().search).toBe('logo'));
    const searches = new Set(mocks.listQuery.mock.calls.map(([args]) => args.search));
    expect([...searches]).toEqual([undefined, 'logo']);
  });

  it('adds a task to a group with its deadline filled in', async () => {
    renderPage();
    await userEvent.click(screen.getByRole('button', { name: /Group:/ }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Deadline' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add a task: Today' }));
    expect(mocks.addTaskModal.mock.lastCall?.[0].defaultDate.format('YYYY-MM-DD')).toBe(inDays(0));
    expect(screen.queryByRole('button', { name: 'Add a task: Late' })).toBeNull();
  });

  it('keeps every filter in view, and says what is chosen in it', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getAllByRole('button', { name: 'Project' })[0]);
    await user.click(await screen.findByRole('checkbox', { name: 'Website' }));
    await user.click(screen.getByRole('checkbox', { name: 'Mobile App' }));
    expect(lastListArgs().projectIds).toEqual(['p1', 'p2']);
    expect(screen.getByRole('button', { name: 'Project: Website +1' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear Project' }));
    expect(lastListArgs().projectIds).toBeUndefined();
  });

  it('only offers people to filter by where there are other people', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: 'Assignee' }));
    await user.click(await screen.findByRole('checkbox', { name: 'Omar' }));
    expect(lastListArgs().assigneeIds).toEqual(['m1']);

    await user.click(screen.getByRole('button', { name: /Assigned to me/ }));
    expect(screen.queryByRole('button', { name: /^Assignee/ })).toBeNull();
    expect(lastListArgs().assigneeIds).toBeUndefined();
  });

  it('opens as it was left last time, unless a link asks for something else', async () => {
    const user = userEvent.setup();
    const { unmount } = renderPage();
    await user.click(screen.getByRole('button', { name: /Assigned by me/ }));
    await user.click(screen.getByRole('button', { name: /Group:/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Deadline' }));
    unmount();

    const again = renderPage();
    expect(lastListArgs()).toMatchObject({ tasks_group_by: 1, sortField: 'end_date', thenSortField: 'end_date' });
    expect(screen.getByRole('button', { name: /Group:\s*Deadline/ })).toBeInTheDocument();
    again.unmount();

    renderPage('/worklenz/home/my-tasks?filter=everything');
    expect(lastListArgs().tasks_group_by).toBe(1);
    renderPage('/worklenz/home/my-tasks?filter=overdue');
    expect(lastListArgs().tasks_group_by).toBe(0);
  });

  it('folds a group, and keeps it folded next time', async () => {
    const user = userEvent.setup();
    const { unmount } = renderPage();
    await user.click(screen.getByRole('button', { name: /Group:/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Deadline' }));
    await user.click(screen.getByRole('button', { name: /^Today/ , expanded: true }));
    expect(screen.queryByText('Now task')).toBeNull();
    unmount();

    renderPage();
    expect(screen.getByRole('button', { name: /^Today/, expanded: false })).toBeInTheDocument();
    expect(screen.getByText('Old task')).toBeInTheDocument();
  });

  describe('dragging a task onto a day', () => {
    const place = (element: HTMLElement, left: number, top: number) => {
      element.getBoundingClientRect = () =>
        ({ left, top, right: left + 60, bottom: top + 100, width: 60, height: 100, x: left, y: top }) as DOMRect;
    };
    const drag = async (name: string, target: HTMLElement) => {
      place(target, 500, 0);
      fireEvent.mouseDown(screen.getByText(name), { button: 0, clientX: 10, clientY: 400 });
      fireEvent.mouseMove(document, { clientX: 40, clientY: 380 });
      await waitFor(() => expect(document.body).toHaveClass('home-widget-dragging'));
      fireEvent.mouseMove(document, { clientX: 520, clientY: 50 });
      await screen.findByText(/^(Move to|Remove)/);
      fireEvent.mouseUp(document, { clientX: 520, clientY: 50 });
    };

    it('gives it that deadline', async () => {
      renderPage();
      const day = dayjs().add(5, 'day');
      await drag('Old task', stripCell(new RegExp(day.format('MMM D'))));
      await waitFor(() =>
        expect(mocks.setDeadline).toHaveBeenCalledWith(expect.objectContaining({ id: 'Old task' }), inDays(5))
      );
    });

    it('takes the deadline away on "No date"', async () => {
      renderPage();
      await drag('Now task', stripCell(/^No date/));
      await waitFor(() =>
        expect(mocks.setDeadline).toHaveBeenCalledWith(expect.objectContaining({ id: 'Now task' }), null)
      );
    });

    it('refuses a day before the task starts', async () => {
      mocks.tasks = [task('Future task', inDays(9), { start_date: inDays(8) })];
      renderPage();
      const day = dayjs().add(2, 'day');
      await drag('Future task', stripCell(new RegExp(day.format('MMM D'))));
      expect(await screen.findByText(/doesn't start until/)).toBeInTheDocument();
      expect(mocks.setDeadline).not.toHaveBeenCalled();
    });
  });
});
