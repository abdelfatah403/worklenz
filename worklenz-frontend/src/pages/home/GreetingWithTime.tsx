import React from 'react';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import { useGetTaskStatsQuery } from '@/api/home-page/home-page.api.service';
import { useAppSelector } from '@/hooks/useAppSelector';
import { getUserSession } from '@/utils/session-helper';
import { HOME_TIME_ZONE } from './home-widgets/homeDates';

const AFTERNOON_STARTS_AT = 12;
const EVENING_STARTS_AT = 16;

/** A hello, and one line on how the next two days look. */
const GreetingWithTime: React.FC = () => {
  const { t } = useTranslation('home');
  const firstName = getUserSession()?.name?.split(' ')[0] || '';
  const groupBy = useAppSelector(state => state.homePageReducer.homeTasksConfig.tasks_group_by);
  const { data } = useGetTaskStatsQuery({ group_by: groupBy, time_zone: HOME_TIME_ZONE });
  const stats = data?.body;

  const hour = dayjs().hour();
  const hello =
    hour < AFTERNOON_STARTS_AT
      ? t('greeting.goodMorning', { defaultValue: 'Good morning' })
      : hour < EVENING_STARTS_AT
        ? t('greeting.goodAfternoon', { defaultValue: 'Good afternoon' })
        : t('greeting.goodEvening', { defaultValue: 'Good evening' });

  const getDueLine = (today: number, tomorrow: number): string => {
    if (today > 0 && tomorrow > 0) {
      return t('greeting.dueTodayAndTomorrow', {
        defaultValue: '{{count}} tasks due today, {{tomorrow}} tomorrow.',
        count: today,
        tomorrow,
      });
    }
    if (today > 0) return t('greeting.dueToday', { defaultValue: '{{count}} tasks due today.', count: today });
    if (tomorrow > 0) {
      return t('greeting.dueTomorrow', { defaultValue: 'Nothing due today, {{count}} due tomorrow.', count: tomorrow });
    }
    return t('greeting.nothingDue', { defaultValue: 'Nothing due today or tomorrow.' });
  };

  const getLateLine = (overdue: number): string =>
    overdue > 0
      ? t('greeting.overdue', { defaultValue: '{{count}} overdue.', count: overdue })
      : t('greeting.nothingLate', { defaultValue: 'Nothing is late.' });

  return (
    <div>
      <h1 className="home-header__hello">
        {hello}
        {firstName && `, ${firstName}`}
      </h1>
      {/* A space holds the line's height until the numbers arrive, so nothing below it jumps. */}
      <p className="home-header__line">
        {stats ? `${getDueLine(stats.today, stats.tomorrow)} ${getLateLine(stats.overdue)}` : '\u00a0'}
      </p>
    </div>
  );
};

export default GreetingWithTime;
