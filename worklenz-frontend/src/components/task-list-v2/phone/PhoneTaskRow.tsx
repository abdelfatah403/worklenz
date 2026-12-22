import React, { memo, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarDays, Check, CornerDownRight, Flag, MessageCircle } from 'lucide-react';
import { dayjs, message } from '@/shared/antd-imports';
import AvatarGroup from '@/components/AvatarGroup';
import { useAppSelector } from '@/hooks/useAppSelector';
import useTaskFieldPermissions from '@/hooks/useTaskFieldPermissions';
import useTaskStatusChange from '@/hooks/useTaskStatusChange';
import { Task } from '@/types/task-management.types';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { getDeadlineState } from '@/utils/task-date-rules';
import StatusCircle, { getStatusStage, statusColor } from './StatusCircle';

interface PhoneTaskRowProps {
  task: Task;
  groupId: string;
  projectId: string;
  isDarkMode: boolean;
  readOnly: boolean;
  onOpen: (taskId: string) => void;
  onOpenStatus: (taskId: string) => void;
}

/** How far a row has to be swiped to finish its task. */
const SWIPE_DONE_AT = 96;
const SWIPE_MAX = 132;
/** Movement before a touch counts as a swipe and not as a tap or a scroll. */
const SWIPE_START = 10;

const PhoneTaskRow: React.FC<PhoneTaskRowProps> = memo(
  ({ task, groupId, projectId, isDarkMode, readOnly, onOpen, onOpenStatus }) => {
    const { t } = useTranslation('phone-task-list');
    const permissions = useTaskFieldPermissions();
    const { statusList, currentStatus, doneGate, changeStatus } = useTaskStatusChange(
      task,
      projectId,
      false
    );
    const priorities = useAppSelector(state => state.priorityReducer.priorities);

    const name = decodeHtmlEntities(task.title || task.name) || '';
    const stage = getStatusStage(currentStatus);
    const isDone = stage === 'done';

    // Only High and above stand out in the list; the sheet shows every priority.
    const priority = useMemo(
      () =>
        priorities.find(
          item => item.id === task.priority || item.name?.toLowerCase() === task.priority?.toLowerCase()
        ),
      [priorities, task.priority]
    );
    const priorityLevel = Number(priority?.value) || 0;

    const dueDate = task.dueDate || task.due_date;
    const deadline = getDeadlineState(dueDate, isDone);
    const members = useMemo(
      () => (task.assignee_names || []).filter(member => member.team_member_id),
      [task.assignee_names]
    );

    const doneStatus = useMemo(() => statusList.find(status => status.is_done), [statusList]);
    const canSwipe = !readOnly && !isDone && !!doneStatus?.id;

    const finish = async () => {
      // Open subtasks or a missing approval need a decision: the status sheet explains and asks.
      const needsSheet =
        doneGate.blocked ||
        doneGate.approveAndComplete ||
        (permissions.parentDoneRequiresSubtasksDone && (task.sub_tasks_count ?? 0) > 0);
      if (needsSheet) {
        onOpenStatus(task.id);
        return;
      }
      const previousStatusId = currentStatus?.id;
      if (!(await changeStatus(doneStatus!.id!))) return;
      message.open({
        key: UNDO_MESSAGE_KEY,
        type: 'success',
        duration: 5,
        content: (
          <span>
            {t('markedAs', { defaultValue: 'Marked as {{status}}', status: doneStatus!.name })}
            {previousStatusId && (
              <button
                type="button"
                className="pt-undo"
                onClick={() => {
                  message.destroy(UNDO_MESSAGE_KEY);
                  void changeStatus(previousStatusId);
                }}
              >
                {t('undo', { defaultValue: 'Undo' })}
              </button>
            )}
          </span>
        ),
      });
    };

    const swipe = useRowSwipe(canSwipe, finish);

    return (
      <div className="pt-swipe" data-phone-group={groupId}>
        {swipe.active && (
          <div className={`pt-swipe__under${swipe.ready ? ' is-ready' : ''}`} aria-hidden>
            <Check size={20} />
            {doneStatus?.name}
          </div>
        )}
        <div
          ref={swipe.rowRef}
          className={`pt-row${isDone ? ' is-done' : ''}${swipe.active ? ' is-swiping' : ''}`}
          {...swipe.handlers}
        >
          <button
            type="button"
            className="pt-row__status"
            disabled={readOnly}
            aria-label={t('changeStatusOf', {
              defaultValue: 'Status of {{task}}: {{status}}',
              task: name,
              status: currentStatus?.name ?? '',
            })}
            onClick={() => onOpenStatus(task.id)}
          >
            <StatusCircle status={currentStatus} />
          </button>
          <button type="button" className="pt-row__body" onClick={() => onOpen(task.id)}>
            <span className="pt-row__text">
              <span className="pt-row__name">{name}</span>
              <span className="pt-row__meta">
                {stage === 'doing' && (
                  <span className="pt-row__stage" style={{ color: statusColor(currentStatus) }}>
                    {currentStatus?.name}
                  </span>
                )}
                {dueDate && (
                  <span className={`pt-due is-${deadline}`}>
                    <CalendarDays size={13} aria-hidden />
                    {dayjs(dueDate).format('MMM D')}
                  </span>
                )}
                {!isDone && priorityLevel >= 2 && (
                  <span className={priorityLevel >= 3 ? 'pt-critical' : 'pt-high'}>
                    <Flag size={13} aria-hidden />
                    {priority?.name}
                  </span>
                )}
                {!!task.sub_tasks_count && (
                  <span title={t('subtasks', { defaultValue: 'Subtasks: {{count}}', count: task.sub_tasks_count })}>
                    <CornerDownRight size={13} aria-hidden />
                    {task.sub_tasks_count}
                  </span>
                )}
                {!!task.comments_count && (
                  <span title={t('comments', { defaultValue: 'Comments: {{count}}', count: task.comments_count })}>
                    <MessageCircle size={13} aria-hidden />
                    {task.comments_count}
                  </span>
                )}
              </span>
            </span>
            {members.length > 0 && (
              <span className="pt-row__people">
                <AvatarGroup members={members} maxCount={2} size={28} isDarkMode={isDarkMode} />
              </span>
            )}
          </button>
        </div>
      </div>
    );
  }
);

PhoneTaskRow.displayName = 'PhoneTaskRow';

const UNDO_MESSAGE_KEY = 'phone-task-done';

/** Drags the row to the right with the finger and calls `onDone` when it is let go far enough. */
const useRowSwipe = (enabled: boolean, onDone: () => void) => {
  const rowRef = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const distance = useRef(0);
  const swiped = useRef(false);
  const [active, setActive] = useState(false);
  const [ready, setReady] = useState(false);

  const reset = () => {
    start.current = null;
    distance.current = 0;
    if (rowRef.current) rowRef.current.style.transform = '';
    setActive(false);
    setReady(false);
  };

  return {
    rowRef,
    active,
    ready,
    handlers: {
      onPointerDown: (event: React.PointerEvent) => {
        swiped.current = false;
        if (!enabled || !event.isPrimary) return;
        start.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
      },
      onPointerMove: (event: React.PointerEvent) => {
        if (!start.current || event.pointerId !== start.current.id) return;
        const x = event.clientX - start.current.x;
        const y = Math.abs(event.clientY - start.current.y);
        if (!swiped.current) {
          if (x < SWIPE_START || x < y) return;
          swiped.current = true;
          rowRef.current?.setPointerCapture(event.pointerId);
          setActive(true);
        }
        distance.current = Math.max(0, Math.min(SWIPE_MAX, x));
        if (rowRef.current) rowRef.current.style.transform = `translateX(${distance.current}px)`;
        setReady(distance.current >= SWIPE_DONE_AT);
      },
      onPointerUp: () => {
        const finished = swiped.current && distance.current >= SWIPE_DONE_AT;
        reset();
        if (finished) onDone();
      },
      // The browser took the touch over for scrolling
      onPointerCancel: reset,
      // Letting go after a swipe must not also open the task
      onClickCapture: (event: React.MouseEvent) => {
        if (!swiped.current) return;
        swiped.current = false;
        event.preventDefault();
        event.stopPropagation();
      },
    },
  };
};

export default PhoneTaskRow;
