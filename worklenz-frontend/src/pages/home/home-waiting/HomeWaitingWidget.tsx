import React from 'react';
import dayjs from 'dayjs';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useGetHomeWaitingQuery, useNudgeHomeTaskMutation } from '@/api/home-page/home-page.api.service';
import CustomAvatar from '@/components/CustomAvatar';
import { Button, message } from '@/shared/antd-imports';
import type { IHomeWaitingTask } from '@/types/home/home-page.types';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { HomeWidgetCard, WidgetEmpty, WidgetError, WidgetLoading } from '../home-widgets/HomeWidgetCard';
import { formatDay, HOME_TIME_ZONE } from '../home-widgets/homeDates';
import { useOpenHomeTask } from '../home-widgets/useOpenHomeTask';
import { WIDGET_DATA_ATTRIBUTE } from '../home-widgets/widgetInteraction';

const ASSIGNED_BY_ME_PATH = '/worklenz/home/my-tasks?filter=assigned-by-me';

/** Tasks other people have to finish for the user: handed over by them, or blocking one of theirs. */
const HomeWaitingWidget: React.FC = () => {
  const { t } = useTranslation('home');
  const navigate = useNavigate();
  const { data, isError, refetch } = useGetHomeWaitingQuery(
    { time_zone: HOME_TIME_ZONE },
    { refetchOnMountOrArgChange: 30 }
  );
  const tasks = data?.body;

  return (
    <HomeWidgetCard
      title={t('waiting.title', { defaultValue: 'Waiting on others' })}
      extra={
        <Button type="link" size="small" onClick={() => navigate(ASSIGNED_BY_ME_PATH)}>
          {t('waiting.viewAll', { defaultValue: 'View all' })}
        </Button>
      }
    >
      {!data && !isError && <WidgetLoading shape="list" />}
      {!data && isError && <WidgetError onRetry={refetch} />}
      {tasks?.length === 0 && (
        <WidgetEmpty text={t('waiting.empty', { defaultValue: 'You are not waiting for anyone.' })} />
      )}
      {tasks && tasks.length > 0 && (
        <ul className="home-list home-people" {...{ [WIDGET_DATA_ATTRIBUTE]: '' }}>
          {tasks.map(task => (
            <WaitingRow key={task.id} task={task} />
          ))}
        </ul>
      )}
    </HomeWidgetCard>
  );
};

const WaitingRow: React.FC<{ task: IHomeWaitingTask }> = ({ task }) => {
  const { t } = useTranslation('home');
  const openTask = useOpenHomeTask();
  const [nudge, { isLoading }] = useNudgeHomeTaskMutation();
  const name = decodeHtmlEntities(task.name);
  const people = task.people.map(person => person.name).join(', ');
  const daysLeft = task.day ? dayjs(task.day).diff(dayjs().startOf('day'), 'day') : null;
  const canNudge = task.people.some(person => person.user_id);
  // Nothing to chase yet: it has a later deadline and holds nothing up.
  const isOnTrack = daysLeft !== null && daysLeft > 1 && !task.blocks_task_name;

  const handleNudge = async () => {
    try {
      await nudge(task.id).unwrap();
      message.success(t('waiting.nudged', { defaultValue: 'Reminder sent to {{name}}', name: people }));
    } catch {
      message.error(t('waiting.nudgeFailed', { defaultValue: "Couldn't send the reminder. Please try again." }));
    }
  };

  const renderDeadline = () => {
    if (daysLeft === null || !task.day) return null;
    if (daysLeft >= 0) return t('waiting.due', { defaultValue: 'due {{day}}', day: formatDay(task.day) });
    return (
      <b className="is-late">{t('waiting.daysLate', { defaultValue: '{{count}} days late', count: -daysLeft })}</b>
    );
  };

  const renderState = () => {
    if (task.is_nudged) return t('waiting.reminded', { defaultValue: 'Reminded' });
    if (isOnTrack) return t('projectsWidget.onTrack', { defaultValue: 'On track' });
    if (!canNudge) return null;
    return (
      <button
        type="button"
        className="home-people__nudge"
        aria-label={t('waiting.nudgeAbout', { defaultValue: 'Remind {{name}} about {{task}}', name: people, task: name })}
        disabled={isLoading}
        onClick={handleNudge}
      >
        {t('waiting.nudge', { defaultValue: 'Nudge' })}
      </button>
    );
  };

  const details = [
    people,
    renderDeadline(),
    task.blocks_task_name &&
      t('waiting.blocks', { defaultValue: 'blocks your {{task}}', task: decodeHtmlEntities(task.blocks_task_name) }),
  ].filter(Boolean);

  return (
    <li>
      <CustomAvatar
        avatarName={task.people[0]?.name ?? '?'}
        avatarUrl={task.people[0]?.avatar_url ?? undefined}
        size={34}
      />
      <div className="home-people__main">
        <button type="button" onClick={() => openTask(task.id, task.project_id)}>
          <b>{name}</b>
        </button>
        <span>
          {details.map((detail, index) => (
            <React.Fragment key={index}>
              {index > 0 && ' · '}
              {detail}
            </React.Fragment>
          ))}
        </span>
      </div>
      <span className="home-people__state">{renderState()}</span>
    </li>
  );
};

export default HomeWaitingWidget;
