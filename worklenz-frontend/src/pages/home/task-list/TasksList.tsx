import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Button, Dropdown, message, PlusOutlined } from '@/shared/antd-imports';

import ListView from './ListView';
import HomeAddTaskModal from './HomeAddTaskModal';
import { HomeTaskFilter } from './HomeTaskFilter';
import { HomeTaskRow } from './HomeTaskRow';
import { groupHomeTasks, type HomeTaskGroupId } from './groupHomeTasks';
import { TaskTableSettingsMenu } from './TaskTableSettings';
import { HomeWidgetCard, WidgetLoading } from '../home-widgets/HomeWidgetCard';
import { WIDGET_DATA_ATTRIBUTE } from '../home-widgets/widgetInteraction';
import { MAX_ROWS, useRowsViewport } from '../home-widgets/useRowsViewport';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { setHomeTasksConfig } from '@/features/home-page/home-page.slice';
import { selectHomeSort, type HomeSortField } from '@/features/home-page/homePreferences.slice';
import { IMyTask } from '@/types/home/my-tasks.types';
import {
  setSelectedTaskId,
  setShowTaskDrawer,
  fetchTask,
  setNavigationContext,
} from '@/features/task-drawer/task-drawer.slice';
import homePageApi, {
  applyPinToCachedTasks,
  useGetMyTasksQuery,
  useGetTaskFilterOptionsQuery,
  usePinHomeTaskMutation,
  useUnpinHomeTaskMutation,
} from '@/api/home-page/home-page.api.service';
import { fetchLabels } from '@/features/taskAttributes/taskLabelSlice';
import { fetchPriorities } from '@/features/taskAttributes/taskPrioritySlice';
import { setProjectId } from '@/features/project/project.slice';
import { getTeamMembers } from '@/features/team-members/team-members.slice';
import { decodeHtmlEntities } from '@/utils/html-entities';

const FALLBACK_ROW_HEIGHT = 42;
const MY_TASKS_PATH = '/worklenz/home/my-tasks';

type SortField = HomeSortField | null;

/** The user's tasks, most pressing first, under headings for when they are due. */
const TasksList: React.FC = React.memo(() => {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();

  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [selectedPriorityIds, setSelectedPriorityIds] = useState<string[]>([]);
  const [addTaskOpen, setAddTaskOpen] = useState(false);
  const themeMode = useAppSelector(state => state.themeReducer.mode);

  const { homeTasksConfig } = useAppSelector(state => state.homePageReducer);
  const savedSort = useAppSelector(selectHomeSort);
  const sortField: SortField = savedSort?.field ?? null;
  const sortOrder = savedSort?.order ?? 'asc';
  const isPinnedTab = homeTasksConfig.current_tab === 'Pinned';

  // Filter/sort stay local to this component rather than being written into the shared
  // homeTasksConfig slice — HomeStatCards also reads tasks_group_by off that same slice, and
  // mutating its shape risks rippling into that unrelated consumer. There is one page only: the
  // first MAX_ROWS tasks, scrolled inside the table, with View all for the rest.
  const queryArg = useMemo(() => ({
    ...homeTasksConfig,
    index: 1,
    size: MAX_ROWS,
    pinFirst: true,
    projectIds: selectedProjectIds.length ? selectedProjectIds : undefined,
    priorityIds: selectedPriorityIds.length ? selectedPriorityIds : undefined,
    sortField: sortField || undefined,
    sortOrder,
  }), [homeTasksConfig, selectedProjectIds, selectedPriorityIds, sortField, sortOrder]);

  const {
    data,
    isFetching: homeTasksFetching,
    refetch: originalRefetch,
    isLoading,
  } = useGetMyTasksQuery(queryArg, {
    refetchOnMountOrArgChange: true,
    refetchOnReconnect: false,
    refetchOnFocus: false,
  });

  const { t } = useTranslation('home');
  const { priorities } = useAppSelector(state => state.priorityReducer);

  // Filter dropdown options — scoped to the current group_by (not just
  // whatever's on the current page/tab), same endpoint HomeMyTasksView uses.
  const { data: filterOptionsData } = useGetTaskFilterOptionsQuery({ group_by: homeTasksConfig.tasks_group_by });

  const projectFilterOptions = useMemo(
    () =>
      (filterOptionsData?.body?.projects || []).map(p => ({
        label: decodeHtmlEntities(p.project_name),
        value: p.project_id,
      })),
    [filterOptionsData?.body?.projects]
  );

  const priorityFilterOptions = useMemo(
    () => priorities.map(p => ({ label: p.name, value: p.id || '' })),
    [priorities]
  );

  // Server-filtered, server-sorted and limited to MAX_ROWS already — these are
  // exactly the rows to render, no client-side work needed. The
  // server also puts the user's pinned tasks first within each tab (and the
  // Pinned tab lists only them), so the order here is final.
  const tasks: IMyTask[] = useMemo(() => data?.body?.tasks || [], [data?.body?.tasks]);
  const totalCount = data?.body?.total ?? 0;

  useEffect(() => {
    dispatch(fetchLabels());
    dispatch(fetchPriorities());
    dispatch(
      getTeamMembers({ index: 0, size: 100, field: null, order: null, search: null, all: true })
    );
  }, [dispatch]);

  const handleSelectTask = useCallback(
    (task: IMyTask) => {
      // Prev/next navigation in the task drawer is scoped to the rows loaded
      // here (the full tab's task list doesn't exist client-side).
      const allTaskIds = tasks.map(t => t.id || '').filter(Boolean);
      const currentIndex = allTaskIds.indexOf(task.id || '');

      dispatch(
        setNavigationContext({
          taskIds: allTaskIds,
          currentIndex: currentIndex >= 0 ? currentIndex : 0,
          sourceView: 'home',
          projectId: task.project_id || null,
        })
      );

      dispatch(setSelectedTaskId(task.id || ''));
      dispatch(fetchTask({ taskId: task.id || '', projectId: task.project_id || '' }));
      dispatch(setProjectId(task.project_id || ''));
      dispatch(setShowTaskDrawer(true));
      // Deliberately NOT writing anything into homeTasksConfig here — that
      // object feeds useGetMyTasksQuery, so any change to it (even an
      // unused field like the old `selected_task_id`) forces the whole
      // table to refetch on every task click. The drawer already receives
      // the id via setSelectedTaskId above.
    },
    [dispatch, tasks]
  );

  const refetch = useCallback(() => {
    originalRefetch();
    dispatch(homePageApi.util.invalidateTags(['taskCounts']));
  }, [originalRefetch, dispatch]);

  const [pinTask] = usePinHomeTaskMutation();
  const [unpinTask] = useUnpinHomeTaskMutation();

  // The pin icon flips at once (optimistic); the list is then refetched so the task moves to its
  // real place across all pages. If the request fails the icon is put back.
  const handleTogglePin = useCallback(
    async (task: IMyTask) => {
      const taskId = task.id;
      if (!taskId) return;
      const willPin = !task.is_pinned;

      const undo = dispatch((d, getState) => applyPinToCachedTasks(d, getState, taskId, willPin));
      const result = await (willPin ? pinTask(taskId) : unpinTask(taskId));
      if (!('error' in result)) return;

      undo();
      const body = (result.error as { data?: { body?: { code?: string; limit?: number } | null } }).data?.body;
      if (willPin && body?.code === 'PIN_LIMIT_REACHED') {
        message.warning(
          t('tasks.pinLimitReached', {
            defaultValue: 'You can pin up to {{limit}} tasks. Unpin one to pin another.',
            limit: body.limit ?? 25,
          })
        );
      } else {
        message.error(t('tasks.pinFailed', { defaultValue: "Couldn't update the pin. Please try again." }));
      }
      // The task may have changed since the list loaded (completed, unassigned): show what is true now.
      refetch();
    },
    [dispatch, pinTask, unpinTask, refetch, t]
  );

  // Stable, so the menu that holds it doesn't rebuild its items on every render of this list.
  const handleOpenCreateTask = useCallback(() => setAddTaskOpen(true), []);

  const scrollerRef = useRef<HTMLDivElement>(null);
  const viewportLimits = useRowsViewport(scrollerRef, tasks.length, {
    rowSelector: '.home-task',
    minRows: 1,
    fallbackRowHeight: FALLBACK_ROW_HEIGHT,
  });

  // Headings follow the deadline, so a list sorted by anything else goes without them.
  const groups = useMemo(
    () => (sortField === null || sortField === 'end_date' ? groupHomeTasks(tasks, !isPinnedTab) : null),
    [tasks, sortField, isPinnedTab]
  );
  const groupLabels: Record<HomeTaskGroupId, string> = {
    pinned: t('tasks.pinned', { defaultValue: 'Pinned' }),
    overdue: t('tasks.overdue', { defaultValue: 'Overdue' }),
    today: t('tasks.today', { defaultValue: 'Today' }),
    tomorrow: t('tasks.tomorrow', { defaultValue: 'Tomorrow' }),
    later: t('tasks.later', { defaultValue: 'Later' }),
    none: t('tasks.noDueDate', { defaultValue: 'No deadline' }),
  };

  const groupByLabels = [
    t('tasks.assignedToMe', { defaultValue: 'Assigned to me' }),
    t('tasks.assignedByMe', { defaultValue: 'Assigned by me' }),
  ];
  const groupBy = homeTasksConfig.tasks_group_by === 1 ? 1 : 0;

  const handleGroupByChange = (value: number) =>
    dispatch(setHomeTasksConfig({ ...homeTasksConfig, tasks_group_by: value }));

  const renderRows = (rows: IMyTask[]) => (
    <div role="list">
      {rows.map(task => (
        <HomeTaskRow
          key={task.id}
          task={task}
          isDarkMode={themeMode === 'dark'}
          onOpen={handleSelectTask}
          onTogglePin={handleTogglePin}
        />
      ))}
    </div>
  );

  const renderBody = () => {
    if (!data?.body || isLoading) return <WidgetLoading />;

    // While a new tab is loading, the last tab's rows stay rather than flashing the empty state.
    if (totalCount === 0 && !homeTasksFetching) {
      return (
        <div className="home-tasks__empty">
          <p>
            {isPinnedTab
              ? t('tasks.noPinnedTasks', {
                  defaultValue: 'No pinned tasks yet. Hover over any task and click the pin icon to keep it here.',
                })
              : t('tasks.noTasks', { defaultValue: 'No tasks to show.' })}
          </p>
          {!isPinnedTab && (
            <Button type="primary" icon={<PlusOutlined aria-hidden />} onClick={handleOpenCreateTask}>
              {t('tasks.addTaskButton', { defaultValue: 'Add Task' })}
            </Button>
          )}
        </div>
      );
    }

    return (
      <div {...{ [WIDGET_DATA_ATTRIBUTE]: '' }}>
        {/* About ten rows tall at most, then it scrolls (up to MAX_ROWS rows). */}
        <div ref={scrollerRef} className="home-tasks__rows" style={{ maxHeight: viewportLimits?.max }}>
          <div>
            {/* A single heading would only repeat the tab. */}
            {groups && groups.length > 1
              ? groups.map(group => (
                  <section key={group.id} aria-label={groupLabels[group.id]}>
                    <h3>{groupLabels[group.id]}</h3>
                    {renderRows(group.tasks)}
                  </section>
                ))
              : renderRows(tasks)}
          </div>
        </div>
        {/* Past the rows shown, the rest of the list is on the My Tasks page. */}
        <Button type="link" className="home-tasks__all" onClick={() => navigate(MY_TASKS_PATH)}>
          {t('tasks.viewAll', { defaultValue: 'View all ({{total}})', total: totalCount })}
        </Button>
      </div>
    );
  };

  return (
    <HomeWidgetCard
      className="home-tasks"
      title={t('tasks.priorities', { defaultValue: 'Priorities' })}
      subtitle={
        <ListView
          refetch={refetch}
          hasCounts={selectedProjectIds.length === 0 && selectedPriorityIds.length === 0}
          groupByLabels={groupByLabels}
          groupBy={groupBy}
          onGroupByChange={handleGroupByChange}
        />
      }
      extra={
        <>
          <Dropdown
            trigger={['click']}
            placement="bottomRight"
            menu={{
              selectedKeys: [String(groupBy)],
              items: groupByLabels.map((label, key) => ({ key: String(key), label })),
              onClick: ({ key }) => handleGroupByChange(Number(key)),
            }}
          >
            <button type="button" className="home-tasks__select home-tasks__group-select">
              {groupByLabels[groupBy]}
              <ChevronDown size={16} aria-hidden />
            </button>
          </Dropdown>
          <HomeTaskFilter
            projects={projectFilterOptions}
            priorities={priorityFilterOptions}
            selectedProjectIds={selectedProjectIds}
            selectedPriorityIds={selectedPriorityIds}
            onProjectsChange={setSelectedProjectIds}
            onPrioritiesChange={setSelectedPriorityIds}
          />
        </>
      }
      menu={<TaskTableSettingsMenu onCreateTask={handleOpenCreateTask} />}
    >
      {renderBody()}
      <HomeAddTaskModal
        open={addTaskOpen}
        defaultDate={null}
        onClose={() => setAddTaskOpen(false)}
        onTaskCreated={() => refetch()}
      />
    </HomeWidgetCard>
  );
});

TasksList.displayName = 'TasksList';

export default TasksList;
