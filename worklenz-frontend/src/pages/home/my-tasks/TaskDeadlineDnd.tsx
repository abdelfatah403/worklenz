import React, { useEffect, useState } from 'react';
import dayjs from 'dayjs';
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  pointerWithin,
  useDndContext,
  useDraggable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { useTranslation } from 'react-i18next';
import type { IMyTask } from '@/types/home/my-tasks.types';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { formatWeekdayDate } from '../home-widgets/homeDates';
import { snapGhostToPointer } from '../home-widgets/snapGhostToPointer';

/** How far the pointer must move before a press becomes a drag, so a plain click still opens the task. */
const DRAG_START_DISTANCE = 6;
const DRAGGING_BODY_CLASS = 'home-widget-dragging';

interface TaskDeadlineDndProps {
  /** A task was dropped on a day (YYYY-MM-DD), or on "No date" (null). */
  onMove: (task: IMyTask, day: string | null) => void;
  children: React.ReactNode;
}

/** Lets a task row be dragged onto a day of the strip. Mouse only: the deadline itself opens a picker. */
export const TaskDeadlineDnd: React.FC<TaskDeadlineDndProps> = ({ onMove, children }) => {
  const [dragged, setDragged] = useState<IMyTask | null>(null);
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: DRAG_START_DISTANCE } }));

  useEffect(() => {
    if (!dragged) return;
    document.body.classList.add(DRAGGING_BODY_CLASS);
    return () => document.body.classList.remove(DRAGGING_BODY_CLASS);
  }, [dragged]);

  const handleDragStart = ({ active }: DragStartEvent) => setDragged(active.data.current?.task ?? null);

  const handleDragEnd = ({ over }: DragEndEvent) => {
    setDragged(null);
    if (dragged && over) onMove(dragged, over.id === 'none' ? null : String(over.id));
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setDragged(null)}
    >
      {children}
      <DragOverlay dropAnimation={null} modifiers={[snapGhostToPointer]}>
        {dragged && <DragGhost name={decodeHtmlEntities(dragged.name)} />}
      </DragOverlay>
    </DndContext>
  );
};

const DragGhost: React.FC<{ name: string }> = ({ name }) => {
  const { t } = useTranslation('home');
  const { over } = useDndContext();

  const renderTarget = () => {
    if (!over) return t('myTasksView.dragHint', { defaultValue: 'Drop it on a day' });
    if (over.id === 'none') return t('myTasksView.removeDeadline', { defaultValue: 'Remove deadline' });
    const day = formatWeekdayDate(dayjs(String(over.id), 'YYYY-MM-DD'));
    return t('myTasksView.moveTo', { defaultValue: 'Move to {{day}}', day });
  };

  return (
    <div className="task-ghost">
      <b>{name}</b>
      <span className={over ? 'is-over' : undefined}>{renderTarget()}</span>
    </div>
  );
};

/** Wraps a task row so it can be picked up from anywhere on it. */
export const DraggableTask: React.FC<{ task: IMyTask; children: React.ReactNode }> = ({ task, children }) => {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: task.id ?? '', data: { task } });
  return (
    <div
      ref={setNodeRef}
      role="presentation"
      className={isDragging ? 'is-dragged' : undefined}
      onMouseDown={event => {
        // Menus and calendars opened from the row live outside it, but their events arrive here too.
        if (event.currentTarget.contains(event.target as Node)) listeners?.onMouseDown?.(event);
      }}
    >
      {children}
    </div>
  );
};
