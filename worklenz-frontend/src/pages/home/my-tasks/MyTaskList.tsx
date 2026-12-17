import React, { useEffect, useMemo, useRef, type RefObject } from 'react';
import type { Dayjs } from 'dayjs';
import { ChevronDown, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAppSelector } from '@/hooks/useAppSelector';
import type { IMyTask } from '@/types/home/my-tasks.types';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { Button } from '@/shared/antd-imports';
import { WidgetLoading } from '../home-widgets/HomeWidgetCard';
import { HomeTaskRow } from '../task-list/HomeTaskRow';
import { useOpenTaskInList } from '../task-list/useOpenTaskInList';
import { useTogglePin } from '../task-list/useTogglePin';
import {
  getGroupStart,
  groupMyTasks,
  type DeadlineGroupId,
  type MyTaskGroup,
  sortMyTasks,
  type MyTaskGrouping,
  type MyTaskSort,
} from './myTaskGroups';
import { ColumnHeader } from './ColumnHeader';
import { isGroupFolded } from './myTasksSettings';
import { DraggableTask } from './TaskDeadlineDnd';

/** More tasks are asked for this long before the end of the list comes into view. */
const LOAD_AHEAD = '600px';

interface MyTaskListProps {
  tasks: IMyTask[];
  grouping: MyTaskGrouping;
  sort: MyTaskSort;
  onSortChange: (sort: MyTaskSort) => void;
  folded: Record<string, boolean>;
  onToggleFold: (key: string, isFolded: boolean) => void;
  canPin: boolean;
  /** Tasks without people show a button to choose someone. */
  canAssign: boolean;
  refetch: () => void;
  onAddTask: (deadline: Dayjs | null, projectId?: string) => void;
  hasMore: boolean;
  onLoadMore: () => void;
  /** What the list scrolls in. */
  scrollerRef: RefObject<HTMLElement | null>;
}

export const MyTaskList: React.FC<MyTaskListProps> = ({
  tasks,
  grouping,
  sort,
  onSortChange,
  folded,
  onToggleFold,
  canPin,
  canAssign,
  refetch,
  onAddTask,
  hasMore,
  onLoadMore,
  scrollerRef,
}) => {
  const { t } = useTranslation('home');
  const isDarkMode = useAppSelector(state => state.themeReducer.mode) === 'dark';
  const openTask = useOpenTaskInList(tasks);
  const togglePin = useTogglePin(refetch);
  const groups = useMemo(
    () =>
      grouping === 'none'
        ? null
        : groupMyTasks(tasks, grouping).map(group => ({ ...group, tasks: sortMyTasks(group.tasks, sort) })),
    [tasks, grouping, sort]
  );

  const renderRows = (rows: IMyTask[]) => (
    <div role="list">
      {rows.map(task => (
        <DraggableTask key={task.id} task={task}>
          <HomeTaskRow
            task={task}
            isDarkMode={isDarkMode}
            people={canAssign ? 'assign' : 'show'}
            onOpen={openTask}
            onTogglePin={canPin ? togglePin : undefined}
          />
        </DraggableTask>
      ))}
    </div>
  );

  const foldKey = (id: string) => `${grouping}:${id}`;
  const isFolded = (group: MyTaskGroup, index: number) =>
    isGroupFolded(folded, foldKey(group.id), group.tasks.length, index === 0);
  // A folded group at the end takes no room, so the end of the list would always be in view and
  // every task would load. There, more load on request instead.
  const isLastFolded = !!groups?.length && isFolded(groups[groups.length - 1], groups.length - 1);

  return (
    <div className="home-tasks__rows">
      <ColumnHeader sort={sort} onSortChange={onSortChange} />
      {groups && grouping !== 'none'
        ? groups.map((group, index) => {
            const isGroupClosed = isFolded(group, index);
            return (
              <section key={group.id}>
                <GroupHeading
                  group={group}
                  grouping={grouping}
                  // The last group may go on in the tasks still to load.
                  hasCount={!hasMore || index < groups.length - 1}
                  isFolded={isGroupClosed}
                  onToggle={() => onToggleFold(foldKey(group.id), isGroupClosed)}
                  onAddTask={onAddTask}
                />
                {!isGroupClosed && renderRows(group.tasks)}
              </section>
            );
          })
        : renderRows(tasks)}
      {hasMore &&
        (isLastFolded ? (
          <Button type="link" className="my-tasks__more" onClick={onLoadMore}>
            {t('myTasksView.loadMore', { defaultValue: 'Load more tasks' })}
          </Button>
        ) : (
          <LoadMore key={tasks.length} scrollerRef={scrollerRef} onVisible={onLoadMore} />
        ))}
    </div>
  );
};

interface GroupHeadingProps {
  group: MyTaskGroup;
  grouping: Exclude<MyTaskGrouping, 'none'>;
  hasCount: boolean;
  isFolded: boolean;
  onToggle: () => void;
  onAddTask: MyTaskListProps['onAddTask'];
}

const GroupHeading: React.FC<GroupHeadingProps> = ({ group: { id, tasks }, grouping, hasCount, isFolded, onToggle, onAddTask }) => {
  const { t } = useTranslation('home');
  const isDeadline = grouping === 'deadline';
  const date = isDeadline ? getGroupStart(id as DeadlineGroupId) : null;

  const getLabel = (): string => {
    switch (grouping) {
      case 'project':
        return decodeHtmlEntities(tasks[0].project_name);
      case 'priority':
        return tasks[0].priority_name || t('myTasksView.noPriority', { defaultValue: 'No priority' });
      case 'status':
        return id === 'doing' ? t('tasks.doing', { defaultValue: 'Doing' }) : t('tasks.todo', { defaultValue: 'Todo' });
      case 'deadline': {
        const labels: Record<DeadlineGroupId, string> = {
          overdue: t('myTasksView.late', { defaultValue: 'Late' }),
          today: t('tasks.today', { defaultValue: 'Today' }),
          tomorrow: t('tasks.tomorrow', { defaultValue: 'Tomorrow' }),
          thisWeek: t('myTasksView.thisWeek', { defaultValue: 'This week' }),
          nextWeek: t('myTasksView.nextWeek', { defaultValue: 'Next week' }),
          later: t('tasks.later', { defaultValue: 'Later' }),
          none: t('tasks.noDueDate', { defaultValue: 'No deadline' }),
        };
        return labels[id as DeadlineGroupId];
      }
    }
  };

  const label = getLabel();
  const addLabel = t('myTasksView.addTo', { defaultValue: 'Add a task: {{group}}', group: label });

  return (
    <h3 className={isDeadline && id === 'overdue' ? 'is-late' : undefined}>
      <button type="button" className="my-tasks__fold" aria-expanded={!isFolded} onClick={onToggle}>
        <ChevronDown size={15} strokeWidth={2.4} aria-hidden />
        {label}
        {hasCount && <span>{tasks.length}</span>}
      </button>
      {(date || grouping === 'project') && (
        <button
          type="button"
          className="home-icon-button"
          aria-label={addLabel}
          title={addLabel}
          onClick={() => onAddTask(date, grouping === 'project' ? id : undefined)}
        >
          <Plus size={15} strokeWidth={2.4} aria-hidden />
        </button>
      )}
    </h3>
  );
};

/** The end of the rows loaded so far. Getting near it loads the next ones. */
const LoadMore: React.FC<{ scrollerRef: RefObject<HTMLElement | null>; onVisible: () => void }> = ({
  scrollerRef,
  onVisible,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        onVisible();
      },
      { root: scrollerRef.current, rootMargin: LOAD_AHEAD }
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [scrollerRef, onVisible]);

  return (
    <div ref={ref}>
      <WidgetLoading shape="more" />
    </div>
  );
};
