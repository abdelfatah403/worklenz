import { lineDirection } from '@/utils/text-direction';
import React from 'react';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import { useGetHomeNextUpQuery } from '@/api/home-page/home-page.api.service';
import type { IHomeNextUp } from '@/types/home/home-page.types';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { HomeTimerButton } from '../home-widgets/HomeTimerButton';
import { HomeWidgetMenuButton } from '../home-widgets/HomeWidgetMenuButton';
import { formatSecondsAsHM, formatShortDate, getDayGroup, HOME_TIME_ZONE } from '../home-widgets/homeDates';
import { useOpenHomeTask } from '../home-widgets/useOpenHomeTask';
import { WIDGET_DATA_ATTRIBUTE } from '../home-widgets/widgetInteraction';

const ARCS = [0, 1, 2, 3, 4];

/** The one task to work on now: the one being timed, or the open one with the closest deadline. */
const HomeNextUpWidget: React.FC = () => {
  const { t } = useTranslation('home');
  const { data, isError, refetch } = useGetHomeNextUpQuery(
    { time_zone: HOME_TIME_ZONE },
    { refetchOnMountOrArgChange: 30 }
  );
  const task = data?.body;

  return (
    <section className="home-next">
      <svg
        className="home-next__art"
        viewBox="0 0 340 260"
        preserveAspectRatio="xMaxYMax slice"
        aria-hidden
        focusable="false"
      >
        {ARCS.map(index => (
          <circle
            key={index}
            cx="336"
            cy="250"
            r={50 + index * 44}
            fill="none"
            stroke="#fff"
            strokeOpacity={0.15 - index * 0.027}
            strokeWidth="22"
          />
        ))}
      </svg>
      <div className="home-next__head">
        <span>{t('nextUp.title', { defaultValue: 'Next up' })}</span>
        {task && <DueChip day={task.day} />}
        <HomeWidgetMenuButton />
      </div>
      {task && <NextTask key={task.id} task={task} />}
      {!task && data && (
        <>
          <h2 className="home-next__name">{t('nextUp.empty', { defaultValue: "You're all caught up" })}</h2>
          <p className="home-next__project">
            {t('nextUp.emptyHint', { defaultValue: 'Tasks assigned to you will show up here.' })}
          </p>
        </>
      )}
      {isError && !data && (
        <>
          <p className="home-next__project">
            {t('widgets.state.error', { defaultValue: "Couldn't load this widget." })}
          </p>
          <div className="home-next__foot">
            <button type="button" className="home-timer home-timer--card" onClick={refetch}>
              {t('widgets.state.retry', { defaultValue: 'Retry' })}
            </button>
          </div>
        </>
      )}
    </section>
  );
};

const DueChip: React.FC<{ day: string | null }> = ({ day }) => {
  const { t } = useTranslation('home');
  if (!day) return null;
  const label = {
    overdue: t('tasks.overdue', { defaultValue: 'Overdue' }),
    today: t('nextUp.dueToday', { defaultValue: 'Due today' }),
    tomorrow: t('nextUp.dueTomorrow', { defaultValue: 'Due tomorrow' }),
    later: t('nextUp.dueOn', { defaultValue: 'Due {{date}}', date: formatShortDate(dayjs(day)) }),
    none: '',
  }[getDayGroup(day)];
  return <span className="home-next__due">{label}</span>;
};

const NextTask: React.FC<{ task: IHomeNextUp }> = ({ task }) => {
  const { t } = useTranslation('home');
  const openTask = useOpenHomeTask();
  return (
    <>
      <h2 className="home-next__name">
        <button type="button" onClick={() => openTask(task.id, task.project_id)} {...lineDirection(task.name)}>
          {decodeHtmlEntities(task.name)}
        </button>
      </h2>
      <p className="home-next__project">{decodeHtmlEntities(task.project_name ?? '')}</p>
      <div className="home-next__foot" {...{ [WIDGET_DATA_ATTRIBUTE]: '' }}>
        <HomeTimerButton taskId={task.id} variant="card" />
        {task.logged_seconds >= 60 && (
          <span>
            <b>{formatSecondsAsHM(task.logged_seconds)}</b>
            {t('nextUp.logged', { defaultValue: 'logged so far' })}
          </span>
        )}
      </div>
    </>
  );
};

export default HomeNextUpWidget;
