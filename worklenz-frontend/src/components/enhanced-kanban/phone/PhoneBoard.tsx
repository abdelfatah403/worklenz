import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { SlidersHorizontal } from 'lucide-react';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useFillScreenHeight } from '@/hooks/useFillScreenHeight';
import useTaskCreationPermission from '@/hooks/useTaskCreationPermission';
import useTaskFieldPermissions from '@/hooks/useTaskFieldPermissions';
import {
  setSelectedTaskId,
  setShowTaskDrawer,
  setTargetDrawerTab,
} from '@/features/task-drawer/task-drawer.slice';
import { IGroupBy } from '@/features/enhanced-kanban/enhanced-kanban.slice';
import { isSoftwareProjectType } from '@/lib/project/software-project';
import PhoneAddBar from '@/components/task-list-v2/phone/PhoneAddBar';
import PhoneTaskSheet from '@/components/task-list-v2/phone/PhoneTaskSheet';
import { PHONE_BOARD_OPTIONS_EVENT } from '@/components/task-list-v2/phone/phone-events';
import { Task } from '@/types/task-management.types';
import { ITaskListGroup } from '@/types/tasks/taskList.types';
import { UNASSIGNED_GROUP_ID } from '@/utils/assign-task-to-member';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { canCreateTopLevelTaskInGroup } from '@/utils/phase-only-task-creation';
import { isCardDone } from '../EnhancedKanbanBoardNativeDnD/BoardCardDetails';
import PhoneBoardCard from './PhoneBoardCard';
import { boardTaskToTask } from './board-task';
import { useHoldToMove } from './useHoldToMove';
import '@/components/task-list-v2/phone/phone-task-list.css';
import './phone-board.css';

interface PhoneBoardProps {
  groups: ITaskListGroup[];
  loading: boolean;
  projectId: string;
  isGuest: boolean;
  /** Cards can be held and moved. */
  canMove: boolean;
  /** Cards can go to another column (Members can't change phases and priorities). */
  canChangeGroup: boolean;
  isFiltered: boolean;
  onMove: (
    taskId: string,
    sourceGroupId: string,
    targetGroupId: string,
    position: number
  ) => Promise<void>;
}

/**
 * The project board on phones: one column fills the screen, the pills on top switch columns and so
 * does swiping. Tapping a card opens its sheet, holding it lifts it to move it.
 */
const PhoneBoard: React.FC<PhoneBoardProps> = ({
  groups,
  loading,
  projectId,
  isGuest,
  canMove,
  canChangeGroup,
  isFiltered,
  onMove,
}) => {
  const { t } = useTranslation('phone-task-list');
  const { t: tBoard } = useTranslation('kanban-board');
  const dispatch = useAppDispatch();
  const project = useAppSelector(state => state.projectReducer.project);
  const isDarkMode = useAppSelector(state => state.themeReducer.mode) === 'dark';
  const groupBy = useAppSelector(state => state.enhancedKanbanReducer.groupBy);
  const sprintFilter = useAppSelector(state => state.enhancedKanbanReducer.phases);
  const search = useAppSelector(state => state.enhancedKanbanReducer.search);
  const statusList = useAppSelector(state => state.taskStatusReducer.status);
  const permissions = useTaskFieldPermissions();
  const { canCreateTask } = useTaskCreationPermission();
  const isSoftwareProject = isSoftwareProjectType(project?.project_type);

  const boardRef = useRef<HTMLDivElement>(null);
  const pillsRef = useRef<HTMLDivElement>(null);
  const height = useFillScreenHeight(boardRef, { minHeight: 320, bottomGap: 0 });
  const [activeIndex, setActiveIndex] = useState(0);
  const [sheet, setSheet] = useState<{ taskId: string; statusOnly: boolean } | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  const groupName = useCallback(
    (group: ITaskListGroup) => {
      if (group.id === UNASSIGNED_GROUP_ID) {
        return tBoard('unassignedGroupName', { defaultValue: 'Unassigned' });
      }
      if (isSoftwareProject && groupBy === IGroupBy.PHASE && group.id === 'Unmapped') {
        return tBoard('backlogGroupName', { defaultValue: 'Backlog' });
      }
      return decodeHtmlEntities(group.name);
    },
    [groupBy, isSoftwareProject, tBoard]
  );

  // ── Columns ──
  const activeGroup = groups[Math.min(activeIndex, groups.length - 1)];

  const goToColumn = (index: number) => {
    const board = boardRef.current;
    board?.scrollTo({ left: index * board.clientWidth, behavior: 'smooth' });
  };

  const handleScroll = () => {
    const board = boardRef.current;
    if (!board?.clientWidth) return;
    setActiveIndex(Math.round(board.scrollLeft / board.clientWidth));
  };

  // Other columns (another grouping) start from the first one
  useEffect(() => {
    boardRef.current?.scrollTo({ left: 0 });
    setActiveIndex(0);
  }, [groupBy]);

  // Searching: go to the first column that has a match
  useEffect(() => {
    const board = boardRef.current;
    if (!search || loading || !board) return;
    const open = Math.round(board.scrollLeft / board.clientWidth);
    if (groups[open]?.tasks.length) return;
    const match = groups.findIndex(group => group.tasks.length > 0);
    if (match !== -1) board.scrollTo({ left: match * board.clientWidth, behavior: 'smooth' });
    // Only when results arrive, not when cards move
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, loading]);

  // The open column's pill stays in view
  useEffect(() => {
    const pills = pillsRef.current;
    const pill = pills?.children[activeIndex] as HTMLElement | undefined;
    if (!pills || !pill) return;
    pills.scrollTo({
      left: pill.offsetLeft - (pills.clientWidth - pill.offsetWidth) / 2,
      behavior: 'smooth',
    });
  }, [activeIndex, groups.length]);

  // ── Sheet ──
  const openSheet = useCallback((taskId: string) => {
    setSheet({ taskId, statusOnly: false });
    setSheetOpen(true);
  }, []);

  const sheetGroup = groups.find(group => group.tasks.some(task => task.id === sheet?.taskId));
  const sheetTask = sheetGroup?.tasks.find(task => task.id === sheet?.taskId);
  const boardTask = useMemo(() => (sheetTask ? boardTaskToTask(sheetTask) : undefined), [sheetTask]);

  const openTask = (taskId: string) => {
    setSheetOpen(false);
    dispatch(setSelectedTaskId(taskId));
    dispatch(setShowTaskDrawer(true));
  };

  // ── Moving ──
  const moveToGroup = (taskId: string, groupId: string, targetGroupId: string) => {
    const task = groups.find(group => group.id === groupId)?.tasks.find(item => item.id === taskId);
    if (!task) return;
    const goesToDone =
      groupBy === IGroupBy.STATUS &&
      !isCardDone(task) &&
      statusList.find(status => status.id === targetGroupId)?.is_done === true;
    // Subtasks to finish or an approval to give: the status sheet explains it and asks
    if (
      goesToDone &&
      ((permissions.requireApprovalBeforeDone && !task.parent_task_id) ||
        (permissions.parentDoneRequiresSubtasksDone && (task.sub_tasks_count ?? 0) > 0))
    ) {
      setSheet({ taskId, statusOnly: true });
      setSheetOpen(true);
      return;
    }
    void onMove(taskId, groupId, targetGroupId, 0);
  };

  const { held, floatRef, release } = useHoldToMove({
    boardRef,
    enabled: canMove && !loading,
    onDropOnGroup: moveToGroup,
    onReorder: (taskId, groupId, index) => void onMove(taskId, groupId, groupId, index),
  });
  const heldTask = held
    ? groups.find(group => group.id === held.groupId)?.tasks.find(task => task.id === held.taskId)
    : undefined;

  // ── New tasks ──
  const addGroups = useMemo(
    () =>
      isGuest || !canCreateTask
        ? []
        : groups
            .filter(group =>
              canCreateTopLevelTaskInGroup(project?.task_role_permissions, groupBy, group.id)
            )
            .map(group => ({ id: group.id, name: groupName(group), color: columnColor(group) })),
    [groups, groupBy, groupName, isGuest, canCreateTask, project?.task_role_permissions]
  );

  // New tasks go to the end of the column, usually below the screen
  const showNewTask = (task: Task) => {
    setTimeout(() => {
      boardRef.current
        ?.querySelector(`[data-kb-card='${task.id}']`)
        ?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
    }, 150);
  };

  return (
    <div className="pb">
      <div className="pb-bar">
        <div
          ref={pillsRef}
          className="pb-pills"
          role="tablist"
          aria-label={t('columns', { defaultValue: 'Columns' })}
        >
          {groups.map((group, index) => (
            <button
              key={group.id}
              type="button"
              role="tab"
              aria-selected={index === activeIndex}
              className="pb-pill"
              onClick={() => goToColumn(index)}
            >
              <i style={{ background: columnColor(group) }} aria-hidden />
              {groupName(group)}
              <span>{group.tasks.length}</span>
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`pb-options${isFiltered ? ' is-on' : ''}`}
          aria-label={t('boardOptions', { defaultValue: 'Board options' })}
          aria-haspopup="dialog"
          onClick={() => window.dispatchEvent(new Event(PHONE_BOARD_OPTIONS_EVENT))}
        >
          <SlidersHorizontal size={19} aria-hidden />
        </button>
      </div>

      <div
        ref={boardRef}
        className="enhanced-kanban-board pb-columns"
        style={{ height: height ?? '70dvh' }}
        onScroll={handleScroll}
        aria-busy={loading}
      >
        {loading && !groups.length ? (
          <div className="pb-column">
            {[0, 1, 2].map(card => (
              <div key={card} className="pb-placeholder animate-pulse" />
            ))}
          </div>
        ) : (
          groups.map(group => {
            const dropIndex = held?.groupId === group.id ? held.overIndex : null;
            return (
              <section
                key={group.id}
                className="pb-column"
                data-kb-column={group.id}
                aria-label={groupName(group)}
              >
                {group.tasks.map((task, index) => (
                  <React.Fragment key={task.id}>
                    {dropIndex === index && <div className="pb-line" />}
                    <PhoneBoardCard
                      task={task}
                      isLifted={held?.taskId === task.id}
                      onOpen={openSheet}
                    />
                  </React.Fragment>
                ))}
                {dropIndex === group.tasks.length && <div className="pb-line" />}
                {!group.tasks.length && (
                  <p className="pb-empty">{tBoard('emptyColumn', { defaultValue: 'No tasks here' })}</p>
                )}
              </section>
            );
          })
        )}
      </div>

      {held &&
        createPortal(
          <>
            {held.mode === 'dragging' && heldTask && (
              <div ref={floatRef} className="enhanced-kanban-board pb-float" style={{ width: held.width }}>
                <PhoneBoardCard task={heldTask} />
              </div>
            )}
            {held.mode === 'picking' && <div className="pb-backdrop" onClick={release} aria-hidden />}
            {canChangeGroup && groups.length > 1 && (
              <div className="pb-move" role="group" aria-label={t('moveTo', { defaultValue: 'Move to' })}>
                <p>
                  {held.mode === 'picking'
                    ? t('moveTo', { defaultValue: 'Move to' })
                    : t('moveHint', { defaultValue: 'Drop it on a column, or let go and tap one' })}
                </p>
                <div className="pb-move__targets">
                  {groups.map(group => {
                    const isHere = group.id === held.groupId;
                    return (
                      <button
                        key={group.id}
                        type="button"
                        data-kb-target={group.id}
                        disabled={isHere}
                        className={held.overGroupId === group.id && !isHere ? 'is-over' : undefined}
                        onClick={() => {
                          release();
                          moveToGroup(held.taskId, held.groupId, group.id);
                        }}
                      >
                        <i style={{ background: columnColor(group) }} aria-hidden />
                        <span>{groupName(group)}</span>
                        {isHere && <small>{t('hereNow', { defaultValue: 'Here now' })}</small>}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </>,
          document.body
        )}

      <PhoneTaskSheet
        taskId={sheet?.taskId ?? null}
        boardTask={boardTask}
        statusOnly={!!sheet?.statusOnly}
        open={sheetOpen && !!boardTask}
        groupName={sheetGroup ? groupName(sheetGroup) : ''}
        projectId={projectId}
        isDarkMode={isDarkMode}
        readOnly={isGuest || !!sheetTask?.assignee_scope_readonly}
        canCreateTask={canCreateTask}
        onClose={() => setSheetOpen(false)}
        onOpenTask={openTask}
        onComment={taskId => {
          dispatch(setTargetDrawerTab('info'));
          openTask(taskId);
        }}
      />

      {!held && addGroups.length > 0 && (
        <PhoneAddBar
          groups={addGroups}
          viewedGroupId={activeGroup?.id ?? null}
          groupType={groupBy}
          projectId={projectId}
          phaseId={isSoftwareProject && sprintFilter.length === 1 ? sprintFilter[0] : undefined}
          onCreated={showNewTask}
        />
      )}
    </div>
  );
};

/** #RRGGBB: some colours carry a two-character alpha at the end. */
const columnColor = (group: ITaskListGroup): string => (group.color_code || '#8a94a3').slice(0, 7);

export default PhoneBoard;
