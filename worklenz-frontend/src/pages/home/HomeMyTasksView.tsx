import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dayjs, { type Dayjs } from 'dayjs';
import {
  ChartNoAxesColumnIncreasing,
  ChevronDown,
  CircleDotDashed,
  Folder,
  Plus,
  Rows3,
  Search,
  User,
  X,
} from 'lucide-react';
import type { InputRef } from 'antd';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { useGetTaskFilterOptionsQuery } from '@/api/home-page/home-page.api.service';
import { fetchLabels } from '@/features/taskAttributes/taskLabelSlice';
import { fetchPriorities } from '@/features/taskAttributes/taskPrioritySlice';
import { getTeamMembers } from '@/features/team-members/team-members.slice';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useTimerInitialization } from '@/hooks/useTimerInitialization';
import { Button, Dropdown, Input } from '@/shared/antd-imports';
import type { MyTasksViewId } from '@/types/home/home-page.types';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { getUserSession } from '@/utils/session-helper';
import { WidgetError } from './home-widgets/HomeWidgetCard';
import { MyTasksListSkeleton, TaskStripSkeleton } from './my-tasks/MyTasksSkeleton';
import { formatWeekdayDate } from './home-widgets/homeDates';
import { FilterChip } from './my-tasks/FilterChip';
import { MyTaskList } from './my-tasks/MyTaskList';
import type { MyTaskGrouping, MyTaskSort } from './my-tasks/myTaskGroups';
import { loadSettings, saveSettings } from './my-tasks/myTasksSettings';
import { TaskDeadlineDnd } from './my-tasks/TaskDeadlineDnd';
import { TaskStrip } from './my-tasks/TaskStrip';
import { isDayKey, type StripKey } from './my-tasks/stripColumns';
import { getViewGroupBy, NO_ASSIGNEE, useMoveTask, useMyTasks, type MyTaskFilters } from './my-tasks/useMyTasks';
import HomeAddTaskModal from './task-list/HomeAddTaskModal';
import './home-overview.css';
import './my-tasks/my-tasks.css';

const PAGE_SIZE = 50;
const SEARCH_DELAY_MS = 300;
const GROUPINGS: MyTaskGrouping[] = ['none', 'deadline', 'project', 'status', 'priority'];
const NO_FILTERS: MyTaskFilters = { search: '', statuses: [], priorityIds: [], projectIds: [], assigneeIds: [] };

/** What a link to this page can open it on, such as `?filter=assigned-by-me`. */
const LINKED_VIEWS: Record<string, { view: MyTasksViewId; stripKey?: StripKey; assigneeIds?: string[] }> = {
  'assigned-me': { view: 'assigned_to_me' },
  'assigned-by-me': { view: 'assigned_by_me' },
  reporter: { view: 'reporter' },
  unassigned: { view: 'all', assigneeIds: [NO_ASSIGNEE] },
  overdue: { view: 'assigned_to_me', stripKey: 'late' },
  'no-due': { view: 'assigned_to_me', stripKey: 'none' },
};

/** Every open task of the user: how the next two weeks look, and the tasks under their deadlines. */
const HomeMyTasksView: React.FC = () => {
  const { t } = useTranslation('home');
  const dispatch = useAppDispatch();
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const { priorities } = useAppSelector(state => state.priorityReducer);
  useTimerInitialization();

  const userId = getUserSession()?.id;
  const [saved] = useState(() => loadSettings(userId));
  const [searchParams] = useSearchParams();
  // A link opens the page on what it asks for, whatever was used last.
  const linked = LINKED_VIEWS[searchParams.get('filter') ?? ''];
  const [view, setView] = useState<MyTasksViewId>(linked?.view ?? saved.view);
  const [stripKey, setStripKey] = useState<StripKey | null>(linked?.stripKey ?? null);
  const [grouping, setGrouping] = useState<MyTaskGrouping>(saved.grouping);
  const [sort, setSort] = useState<MyTaskSort>(saved.sort);
  const [filters, setFilters] = useState<MyTaskFilters>({
    ...saved.filters,
    ...(linked?.assigneeIds && { assigneeIds: linked.assigneeIds }),
    search: '',
  });
  const [folded, setFolded] = useState(saved.folded);
  const [searchText, setSearchText] = useState('');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [size, setSize] = useState(PAGE_SIZE);
  const [newTask, setNewTask] = useState<{ date: Dayjs | null; projectId?: string } | null>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<InputRef>(null);

  const { overview, tasks, total, isStale, isError, refetch } = useMyTasks({ view, filters, grouping, sort, stripKey, size });
  const moveTask = useMoveTask();

  useEffect(() => {
    dispatch(fetchLabels());
    dispatch(fetchPriorities());
    dispatch(getTeamMembers({ index: 0, size: 100, field: null, order: null, search: null, all: true }));
  }, [dispatch]);

  useEffect(() => {
    const { search: _search, ...kept } = filters;
    saveSettings(userId, { view, grouping, sort, filters: kept, folded });
  }, [userId, view, grouping, sort, filters, folded]);

  const toggleFold = useCallback(
    (key: string, isFolded: boolean) => setFolded(current => ({ ...current, [key]: !isFolded })),
    []
  );

  // "/" jumps to the search box, as on most sites, unless something else is being typed in.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      event.preventDefault();
      setIsSearchOpen(true);
      requestAnimationFrame(() => searchRef.current?.focus());
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  /** Another list is about to show: start again from its first page. */
  const restart = () => {
    setSize(PAGE_SIZE);
    scrollerRef.current?.scrollTo?.({ top: 0 });
  };
  const changeFilters = (changes: Partial<MyTaskFilters>) => {
    setFilters(current => ({ ...current, ...changes }));
    restart();
  };
  const selectStripKey = (key: StripKey | null) => {
    setStripKey(key);
    restart();
  };
  const clearFilters = () => {
    setSearchText('');
    changeFilters(NO_FILTERS);
    setStripKey(null);
  };

  // Waits for a pause in the typing, so not every letter is a request.
  const search = searchText.trim();
  useEffect(() => {
    if (search === filters.search) return;
    const timer = setTimeout(() => changeFilters({ search }), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search, filters.search]);

  const { data: filterOptions } = useGetTaskFilterOptionsQuery({ group_by: getViewGroupBy(view) });
  const options = useMemo(() => {
    const { projects = [], statuses = [], assignees = [] } = filterOptions?.body ?? {};
    return {
      projects: projects.map(p => ({ value: p.project_id, label: decodeHtmlEntities(p.project_name) })),
      // Every project has statuses of its own, so they are matched by name.
      statuses: statuses.map(s => ({ value: s.name.toLowerCase(), label: s.name })),
      assignees: [
        // A task the user assigned to someone always has people.
        ...(view === 'assigned_by_me'
          ? []
          : [{ value: NO_ASSIGNEE, label: t('myTasksView.sideUnassigned', { defaultValue: 'Unassigned' }) }]),
        ...assignees.map(a => ({ value: a.team_member_id, label: a.name })),
      ],
      priorities: priorities.map(p => ({ value: p.id || '', label: p.name || '' })),
    };
  }, [filterOptions?.body, priorities, view, t]);

  // A saved filter for a project or person that is gone would hide every task without showing why.
  // Checked once, when the page opens: later, a tab with fewer choices must not drop a filter.
  const hasCheckedSaved = useRef(false);
  useEffect(() => {
    if (!filterOptions?.body || hasCheckedSaved.current) return;
    hasCheckedSaved.current = true;
    const keep = (values: string[], offered: { value: string }[]) =>
      values.filter(value => offered.some(option => option.value === value));
    const pruned = {
      statuses: keep(filters.statuses, options.statuses),
      projectIds: keep(filters.projectIds, options.projects),
      assigneeIds: keep(filters.assigneeIds, options.assignees),
    };
    const changed = (Object.keys(pruned) as (keyof typeof pruned)[]).some(key => pruned[key].length !== filters[key].length);
    if (changed) changeFilters(pruned);
  }, [filterOptions?.body]);

  const views: { id: MyTasksViewId; label: string }[] = [
    { id: 'all', label: t('tasks.all', { defaultValue: 'All' }) },
    { id: 'assigned_to_me', label: t('tasks.assignedToMe', { defaultValue: 'Assigned to me' }) },
    { id: 'assigned_by_me', label: t('tasks.assignedByMe', { defaultValue: 'Assigned by me' }) },
    { id: 'reporter', label: t('myTasksView.sideReporter', { defaultValue: "I'm a reporter" }) },
  ];
  const groupingLabels: Record<MyTaskGrouping, string> = {
    none: t('myTasksView.groupNone', { defaultValue: 'None' }),
    deadline: t('tasks.dueDate', { defaultValue: 'Deadline' }),
    project: t('tasks.project', { defaultValue: 'Project' }),
    status: t('tasks.status', { defaultValue: 'Status' }),
    priority: t('tasks.priority', { defaultValue: 'Priority' }),
  };
  const addTaskLabel = t('tasks.addTaskButton', { defaultValue: 'Add Task' });
  const searchLabel = t('myTasksView.searchPlaceholder', { defaultValue: 'Search tasks...' });

  const getStripLabel = (key: StripKey): string => {
    if (key === 'late') return t('myTasksView.late', { defaultValue: 'Late' });
    if (key === 'later') return t('tasks.later', { defaultValue: 'Later' });
    if (key === 'none') return t('tasks.noDueDate', { defaultValue: 'No deadline' });
    return formatWeekdayDate(dayjs(key, 'YYYY-MM-DD'));
  };

  // Assigned to me is only the user: there is nobody to choose.
  const hasAssignees = view !== 'assigned_to_me';
  const filterFields = [
    { icon: CircleDotDashed, title: groupingLabels.status, options: options.statuses, value: filters.statuses, onChange: (statuses: string[]) => changeFilters({ statuses }) },
    { icon: ChartNoAxesColumnIncreasing, title: groupingLabels.priority, options: options.priorities, value: filters.priorityIds, onChange: (priorityIds: string[]) => changeFilters({ priorityIds }) },
    { icon: Folder, title: groupingLabels.project, options: options.projects, value: filters.projectIds, onChange: (projectIds: string[]) => changeFilters({ projectIds }) },
    ...(hasAssignees
      ? [
          {
            icon: User,
            title: t('myTasksView.columnAssignee', { defaultValue: 'Assignee' }),
            options: options.assignees,
            value: filters.assigneeIds,
            onChange: (assigneeIds: string[]) => changeFilters({ assigneeIds }),
          },
        ]
      : []),
  ];
  const hasChosenFilters = filterFields.some(field => field.value.length > 0);

  // What needs attention, for the list as it is now: the tab and the filters.
  const summary = overview && {
    late: overview.due.filter(({ day }) => day === 'late').reduce((sum, { count }) => sum + count, 0),
    today: overview.due.filter(({ day }) => day === overview.today).reduce((sum, { count }) => sum + count, 0),
    open: Number(overview.counts[view]),
  };

  const hasFilters = stripKey !== null || Object.values(filters).some(value => value.length > 0);
  const addTask = useCallback((date: Dayjs | null, projectId?: string) => setNewTask({ date, projectId }), []);
  const loadMore = useCallback(() => setSize(current => current + PAGE_SIZE), []);

  const renderBody = () => {
    if (!tasks) return isError ? <WidgetError onRetry={refetch} /> : <MyTasksListSkeleton />;
    if (tasks.length === 0 && !isStale) {
      return (
        <div className="home-tasks__empty">
          <p>
            {hasFilters
              ? t('myTasksView.emptyFilteredTitle', { defaultValue: 'No matching tasks' })
              : view === 'reporter'
                ? t('myTasksView.emptyReporter', { defaultValue: "Tasks you're a reporter on will show here." })
                : t('myTasksView.emptySubtitle', { defaultValue: 'Create your first task to get started.' })}
          </p>
          {hasFilters ? (
            <Button onClick={clearFilters}>{t('myTasksView.clearFilters', { defaultValue: 'Clear filters' })}</Button>
          ) : view === 'reporter' ? null : (
            <Button type="primary" icon={<Plus size={16} aria-hidden />} onClick={() => addTask(null)}>
              {addTaskLabel}
            </Button>
          )}
        </div>
      );
    }
    return (
      <MyTaskList
        tasks={tasks}
        // The chosen day already says when its tasks are due.
        grouping={stripKey !== null && grouping === 'deadline' ? 'none' : grouping}
        sort={sort}
        folded={folded}
        onToggleFold={toggleFold}
        onSortChange={next => {
          setSort(next);
          restart();
        }}
        canAssign={view === 'all' && filters.assigneeIds.includes(NO_ASSIGNEE)}
        refetch={refetch}
        onAddTask={addTask}
        hasMore={tasks.length < total}
        onLoadMore={loadMore}
        scrollerRef={scrollerRef}
      />
    );
  };

  return (
    <div ref={scrollerRef} className={`home-page my-tasks${themeMode === 'dark' ? ' home-page--dark' : ''}`}>
      <TaskDeadlineDnd onMove={moveTask}>
        <header className="my-tasks__head">
          <div className="my-tasks__title">
            <h1 className="home-header__hello">{t('myTasksView.title', { defaultValue: 'My Tasks' })}</h1>
            {!summary && (
              <p className="my-tasks__summary-skel" aria-hidden>
                <span className="home-skel" style={{ width: 170, height: 12, borderRadius: 6 }} />
              </p>
            )}
            {summary && (
              <p>
                {summary.late > 0 && (
                  <>
                    <b>{t('myTasksView.summaryLate', { defaultValue: '{{count}} late', count: summary.late })}</b>
                    {' · '}
                  </>
                )}
                {summary.today > 0 && (
                  <>
                    {t('myTasksView.summaryToday', { defaultValue: '{{count}} due today', count: summary.today })}
                    {' · '}
                  </>
                )}
                {t('myTasksView.summaryOpen', { defaultValue: '{{count}} open', count: summary.open })}
              </p>
            )}
          </div>
          <Input
            ref={searchRef}
            className={`my-tasks__search${isSearchOpen ? ' is-open' : ''}`}
            variant="borderless"
            prefix={<Search size={16} aria-hidden />}
            placeholder={searchLabel}
            aria-label={searchLabel}
            value={searchText}
            onChange={event => setSearchText(event.target.value)}
            onKeyDown={event => event.key === 'Escape' && searchRef.current?.blur()}
            suffix={!searchText && <kbd className="my-tasks__key">/</kbd>}
            allowClear
          />
          <button
            type="button"
            className="my-tasks__search-toggle"
            aria-label={searchLabel}
            aria-expanded={isSearchOpen}
            onClick={() => {
              if (isSearchOpen) setSearchText('');
              setIsSearchOpen(!isSearchOpen);
            }}
          >
            {isSearchOpen ? <X size={19} aria-hidden /> : <Search size={19} aria-hidden />}
          </button>
          <button type="button" className="my-tasks__add" aria-label={addTaskLabel} onClick={() => addTask(null)}>
            <Plus size={17} strokeWidth={2.4} aria-hidden />
            <span>{addTaskLabel}</span>
          </button>
        </header>

        <div className="my-tasks__bar">
          <div className="my-tasks__views" role="group" aria-label={t('myTasksView.title', { defaultValue: 'My Tasks' })}>
            {views.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                aria-pressed={view === id}
                onClick={() => {
                  setView(id);
                  // A filter that can't be seen there would narrow the list without anyone knowing.
                  if (id === 'assigned_to_me') changeFilters({ assigneeIds: [] });
                  else if (id === 'assigned_by_me') {
                    changeFilters({ assigneeIds: filters.assigneeIds.filter(value => value !== NO_ASSIGNEE) });
                  } else restart();
                }}
              >
                {label}
                {overview ? (
                  <span className={overview.counts[id] === 0 ? 'is-zero' : undefined}>{overview.counts[id]}</span>
                ) : (
                  <span className="home-skel my-tasks__count-skel" aria-hidden />
                )}
              </button>
            ))}
          </div>
          <span className="my-tasks__divider" aria-hidden />
          <div className="my-tasks__filters">
            {filterFields.map(field => (
              <FilterChip key={field.title} {...field} />
            ))}
            {hasChosenFilters && (
              <button type="button" className="my-tasks__clear" onClick={() => changeFilters({ ...NO_FILTERS, search: filters.search })}>
                {t('myTasksView.clearAll', { defaultValue: 'Clear all' })}
              </button>
            )}
          </div>
          <Dropdown
              trigger={['click']}
              placement="bottomRight"
              menu={{
                selectedKeys: [grouping],
                items: GROUPINGS.map(key => ({ key, label: groupingLabels[key] })),
                onClick: ({ key }) => {
                  setGrouping(key as MyTaskGrouping);
                  restart();
                },
              }}
            >
              <button type="button" className="home-tasks__select my-tasks__group">
                <Rows3 size={16} aria-hidden />
                <span>{t('myTasksView.groupBy', { defaultValue: 'Group:' })}</span> <b>{groupingLabels[grouping]}</b>
                <ChevronDown size={15} aria-hidden />
              </button>
            </Dropdown>
        </div>

        <div className="my-tasks__strip">
          {overview ? (
            <TaskStrip overview={overview} selected={stripKey} onSelect={selectStripKey} />
          ) : (
            <TaskStripSkeleton />
          )}
        </div>

        <section className="home-panel home-tasks my-tasks__list" aria-busy={isStale && size === PAGE_SIZE}>
          {stripKey !== null && (
            <div className={`my-tasks__day${isDayKey(stripKey) ? '' : ` is-${stripKey}`}`}>
              <h2>{getStripLabel(stripKey)}</h2>
              <button type="button" onClick={() => selectStripKey(null)}>
                <X size={14} aria-hidden />
                {t('myTasksView.showAllDays', { defaultValue: 'Show all days' })}
              </button>
            </div>
          )}
          {renderBody()}
        </section>
      </TaskDeadlineDnd>

      <HomeAddTaskModal
        open={newTask !== null}
        defaultDate={newTask?.date ?? null}
        defaultProjectId={newTask?.projectId}
        onClose={() => setNewTask(null)}
        onTaskCreated={() => refetch()}
      />
    </div>
  );
};

export default HomeMyTasksView;
