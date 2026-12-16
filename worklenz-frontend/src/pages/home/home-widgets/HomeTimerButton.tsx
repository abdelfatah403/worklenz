import React from 'react';
import { Play, Square } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useTaskTimerWithConflictCheck } from '@/hooks/useTaskTimerWithConflictCheck';
import { useMixpanelTracking } from '@/hooks/useMixpanelTracking';
import { evt_timer_started } from '@/shared/worklenz-analytics-events';

interface HomeTimerButtonProps {
  taskId: string;
  /** `card`: the large one on "Next up". `row`: the small one on a task row. */
  variant: 'card' | 'row';
}

/** Starts and stops the task's timer, showing the time it has run while it does. */
export const HomeTimerButton: React.FC<HomeTimerButtonProps> = ({ taskId, variant }) => {
  const { t } = useTranslation('home');
  const { trackMixpanelEvent } = useMixpanelTracking();
  const { started, timeString, handleStartTimer, handleStopTimer } = useTaskTimerWithConflictCheck(taskId, null);
  const isRow = variant === 'row';

  const start = t('nextUp.start', { defaultValue: 'Start timer' });
  const stop = t('nextUp.stop', { defaultValue: 'Stop timer' });
  const startShort = t('nextUp.startShort', { defaultValue: 'Start' });

  const handleClick = () => {
    if (started) {
      handleStopTimer();
      return;
    }
    trackMixpanelEvent(evt_timer_started, { task_id: taskId, project_id: '' });
    handleStartTimer();
  };

  return (
    <button
      type="button"
      className={`home-timer home-timer--${variant}${started ? ' is-running' : ''}`}
      aria-label={started ? `${stop}: ${timeString}` : start}
      onClick={handleClick}
    >
      {started ? (
        <Square size={isRow ? 10 : 13} fill="currentColor" strokeWidth={2.6} aria-hidden />
      ) : (
        <Play size={isRow ? 13 : 16} strokeWidth={2.6} aria-hidden />
      )}
      {started ? timeString : isRow ? startShort : start}
    </button>
  );
};
