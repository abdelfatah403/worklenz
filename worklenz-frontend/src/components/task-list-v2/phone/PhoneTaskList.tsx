import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Virtuoso } from 'react-virtuoso';
import { ChevronDown } from 'lucide-react';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import { setTargetCommentId, setTargetDrawerTab } from '@/features/task-drawer/task-drawer.slice';
import { UNMAPPED_PHASE_ID } from '@/features/task-management/task-list-mode-context';
import { findTaskStatus } from '@/hooks/useTaskStatusChange';
import { Task } from '@/types/task-management.types';
import type { VirtuosoGroupItem } from '../hooks/useVirtuosoGroups';
import PhoneAddBar, { PhoneAddGroup } from './PhoneAddBar';
import PhoneTaskRow from './PhoneTaskRow';
import PhoneTaskSheet from './PhoneTaskSheet';
import './phone-task-list.css';

interface PhoneTaskListProps {
  groups: VirtuosoGroupItem[];
  allTasks: Task[];
  collapsedGroups: Set<string>;
  onToggleGroup: (groupId: string) => void;
  currentGrouping?: string | null;
  projectId: string;
  isDarkMode: boolean;
  readOnly: boolean;
  canCreateTask: boolean;
  /** A search or filter is on: groups without matches are left out. */
  isFiltered: boolean;
  canAddToGroup: (groupId: string) => boolean;
  onOpenTask: (taskId: string) => void;
  onTaskCreated: (task: Task, groupId: string) => void;
}

type Entry =
  | { key: string; type: 'group'; group: VirtuosoGroupItem }
  | { key: string; type: 'task'; group: VirtuosoGroupItem; task: Task };

/**
 * The project task list on phones: one full-width list that scrolls with the page. A row's circle
 * changes the status, tapping it opens a sheet, swiping it to the right finishes the task.
 */
const PhoneTaskList: React.FC<PhoneTaskListProps> = ({
  groups,
  allTasks,
  collapsedGroups,
  onToggleGroup,
  currentGrouping,
  projectId,
  isDarkMode,
  readOnly,
  canCreateTask,
  isFiltered,
  canAddToGroup,
  onOpenTask,
  onTaskCreated,
}) => {
  const { t } = useTranslation('phone-task-list');
  const { t: tList } = useTranslation('task-management');
  const { t: tFilters } = useTranslation('task-list-filters');
  const dispatch = useAppDispatch();
  const statusList = useAppSelector(state => state.taskStatusReducer.status);
  const [sheet, setSheet] = useState<{ taskId: string; statusOnly: boolean } | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const viewedGroupId = useViewedGroup();

  const groupName = useCallback(
    (group: { id: string; title: string }) => {
      if (group.id !== UNMAPPED_PHASE_ID && group.title !== UNMAPPED_PHASE_ID) return group.title;
      return currentGrouping === 'assignee'
        ? tList('unassignedGroupName', { defaultValue: 'Unassigned' })
        : group.title;
    },
    [currentGrouping, tList]
  );

  const entries = useMemo<Entry[]>(
    () =>
      groups.filter(group => !isFiltered || group.actualCount > 0).flatMap(group => [
        { key: `group-${group.id}`, type: 'group' as const, group },
        ...group.tasks
          .filter(item => !('isAddTaskRow' in item))
          .map(item => ({
            // Assignee groups can list one task several times
            key: `task-${group.id}-${item.id}`,
            type: 'task' as const,
            group,
            task: item as Task,
          })),
      ]),
    [groups, isFiltered]
  );

  const doneByGroup = useMemo(() => {
    const doneTasks = new Set(
      allTasks.filter(task => findTaskStatus(statusList, task.status)?.is_done).map(task => task.id)
    );
    return new Map(
      groups.map(group => [group.id, group.taskIds.filter(id => doneTasks.has(id)).length])
    );
  }, [allTasks, groups, statusList]);

  const addGroups = useMemo<PhoneAddGroup[]>(() => {
    if (!canCreateTask || readOnly) return [];
    const targets = groups.map(group => ({
      id: group.id,
      name: groupName(group),
      color: group.color || '#8a94a3',
    }));
    // A project without phases yet: new tasks are unmapped, as on desktop
    if (!targets.length && currentGrouping === 'phase') {
      targets.push({ id: UNMAPPED_PHASE_ID, name: UNMAPPED_PHASE_ID, color: '#8a94a3' });
    }
    return targets.filter(group => canAddToGroup(group.id));
  }, [groups, groupName, canCreateTask, readOnly, currentGrouping, canAddToGroup]);

  const openSheet = useCallback((taskId: string) => {
    setSheet({ taskId, statusOnly: false });
    setSheetOpen(true);
  }, []);
  const openStatus = useCallback((taskId: string) => {
    setSheet({ taskId, statusOnly: true });
    setSheetOpen(true);
  }, []);

  const openTask = (taskId: string) => {
    setSheetOpen(false);
    onOpenTask(taskId);
  };
  const openComments = (taskId: string) => {
    const latestCommentId = allTasks.find(task => task.id === taskId)?.latest_comment_id;
    if (latestCommentId) dispatch(setTargetCommentId(latestCommentId));
    dispatch(setTargetDrawerTab('info'));
    openTask(taskId);
  };

  const sheetGroup = sheet && groups.find(group => group.taskIds.includes(sheet.taskId));

  return (
    <div className="pt-list">
      {entries.length > 0 ? (
        <Virtuoso
          useWindowScroll
          data={entries}
          increaseViewportBy={400}
          computeItemKey={(_, entry) => entry.key}
          itemContent={(_, entry) => {
            if (entry.type === 'task') {
              return (
                <PhoneTaskRow
                  task={entry.task}
                  groupId={entry.group.id}
                  projectId={projectId}
                  isDarkMode={isDarkMode}
                  readOnly={readOnly || !!entry.task.assignee_scope_readonly}
                  onOpen={openSheet}
                  onOpenStatus={openStatus}
                />
              );
            }
            const { group } = entry;
            const collapsed = collapsedGroups.has(group.id);
            return (
              <button
                type="button"
                className="pt-group"
                data-phone-group={group.id}
                style={{ '--pt-group': group.color || '#8a94a3' } as React.CSSProperties}
                aria-expanded={!collapsed}
                onClick={() => onToggleGroup(group.id)}
              >
                <i aria-hidden />
                <span className="pt-group__name">{groupName(group)}</span>
                <span className="pt-group__count">
                  {t('groupDone', {
                    defaultValue: '{{done}} of {{total}} done',
                    done: doneByGroup.get(group.id) ?? 0,
                    total: group.actualCount,
                  })}
                </span>
                <ChevronDown size={16} className="pt-group__chevron" aria-hidden />
              </button>
            );
          }}
        />
      ) : (
        <p className="pt-empty">
          {isFiltered
            ? tFilters('exportFilteredEmpty', { defaultValue: 'No tasks match current filters' })
            : t('noTasks', { defaultValue: 'No tasks yet' })}
        </p>
      )}

      <PhoneTaskSheet
        taskId={sheet?.taskId ?? null}
        statusOnly={!!sheet?.statusOnly}
        open={sheetOpen}
        groupName={sheetGroup ? groupName(sheetGroup) : ''}
        projectId={projectId}
        isDarkMode={isDarkMode}
        readOnly={
          readOnly ||
          !!allTasks.find(task => task.id === sheet?.taskId)?.assignee_scope_readonly
        }
        canCreateTask={canCreateTask}
        onClose={() => setSheetOpen(false)}
        onOpenTask={openTask}
        onComment={openComments}
      />

      {addGroups.length > 0 && (
        <PhoneAddBar
          groups={addGroups}
          viewedGroupId={viewedGroupId}
          groupType={currentGrouping || 'status'}
          projectId={projectId}
          onCreated={onTaskCreated}
        />
      )}
    </div>
  );
};

/** Just under the project bar: the group whose rows are there is the one being looked at. */
const PROBE_Y = 100;
const PROBE_DELAY_MS = 120;

/** The group at the top of the screen, once scrolling settles. Null above the first group. */
const useViewedGroup = (): string | null => {
  const [groupId, setGroupId] = useState<string | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const probe = () => {
      const element = document.elementFromPoint(window.innerWidth / 2, PROBE_Y);
      setGroupId(element?.closest('[data-phone-group]')?.getAttribute('data-phone-group') ?? null);
    };
    const onScroll = () => {
      clearTimeout(timer);
      timer = setTimeout(probe, PROBE_DELAY_MS);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      clearTimeout(timer);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  return groupId;
};

export default PhoneTaskList;
