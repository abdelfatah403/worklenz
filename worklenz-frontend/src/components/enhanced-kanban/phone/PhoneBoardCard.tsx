import React, { memo } from 'react';
import { CalendarDays, CornerDownRight, MessageCircle } from 'lucide-react';
import AvatarGroup from '@/components/AvatarGroup';
import { useAppSelector } from '@/hooks/useAppSelector';
import { IProjectTask } from '@/types/project/projectTasksViewModel.types';
import BoardCardDetails, {
  BoardCardDate,
  getCardDeadline,
  isCardDone,
} from '../EnhancedKanbanBoardNativeDnD/BoardCardDetails';

interface PhoneBoardCardProps {
  task: IProjectTask;
  /** The card is being moved: its place in the column. */
  isLifted?: boolean;
  onOpen?: (taskId: string) => void;
}

/** A board card on phones. Tapping it opens the task sheet; holding it is handled by the board. */
const PhoneBoardCard: React.FC<PhoneBoardCardProps> = memo(({ task, isLifted, onOpen }) => {
  const isDarkMode = useAppSelector(state => state.themeReducer.mode) === 'dark';

  return (
    <div
      role="button"
      tabIndex={0}
      className={`enhanced-kanban-task-card pb-card${isCardDone(task) ? ' is-done' : ''}${isLifted ? ' is-lifted' : ''}`}
      data-kb-card={task.id}
      onClick={() => onOpen?.(task.id!)}
      onKeyDown={event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        onOpen?.(task.id!);
      }}
    >
      <div className="kb-card__main">
        <BoardCardDetails task={task} />
        <div className="kb-card__footer">
          {task.end_date && (
            <span className={`kb-card__date is-${getCardDeadline(task).state}`}>
              <CalendarDays size={15} aria-hidden />
              <BoardCardDate task={task} />
            </span>
          )}
          {!!task.sub_tasks_count && (
            <span className="kb-card__count">
              <CornerDownRight size={15} aria-hidden />
              {task.sub_tasks_count}
            </span>
          )}
          {!!task.comments_count && (
            <span className="kb-card__count">
              <MessageCircle size={15} aria-hidden />
              {task.comments_count}
            </span>
          )}
          {!!task.names?.length && (
            <span className="kb-card__people pb-card__people">
              <AvatarGroup members={task.names} maxCount={3} isDarkMode={isDarkMode} size={28} />
            </span>
          )}
        </div>
      </div>
    </div>
  );
});

PhoneBoardCard.displayName = 'PhoneBoardCard';

export default PhoneBoardCard;
