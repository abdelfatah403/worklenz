import React, { useMemo, useState } from 'react';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import { useGetHomeTimeWeekQuery } from '@/api/home-page/home-page.api.service';
import { LogTimeModal } from '@/components/time-entries/LogTimeModal';
import { Button, Tooltip } from '@/shared/antd-imports';
import type { IHomeTimeLog } from '@/types/home/home-page.types';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { HomeWidgetCard, WidgetError, WidgetLoading } from '../home-widgets/HomeWidgetCard';
import { formatSecondsAsHM, HOME_TIME_ZONE } from '../home-widgets/homeDates';
import { WIDGET_DATA_ATTRIBUTE } from '../home-widgets/widgetInteraction';
import { getBarScale, groupByProject, sumSeconds } from './timeWeek';

const DAYS_IN_WEEK = 7;

const colorOf = (color: string | null) => ({ '--project': color || 'var(--home-accent)' }) as React.CSSProperties;

const formatHours = (seconds: number): string => (seconds > 0 ? formatSecondsAsHM(seconds) : '0h');

/** The hours the user logged this week, by day and by project, beside what is planned. */
const HomeTimeWidget: React.FC = () => {
  const { t } = useTranslation('home');
  const [isLogging, setIsLogging] = useState(false);
  const { data, isError, refetch } = useGetHomeTimeWeekQuery(
    { time_zone: HOME_TIME_ZONE },
    { refetchOnMountOrArgChange: 30 }
  );
  const week = data?.body;
  const language = dayjs.locale();

  const days = useMemo(() => {
    if (!week) return [];
    return Array.from({ length: DAYS_IN_WEEK }, (_, index) => {
      const date = dayjs(week.start).locale(language).add(index, 'day');
      const key = date.format('YYYY-MM-DD');
      return { key, label: date.format('ddd'), logs: week.logs.filter(log => log.day === key) };
    });
  }, [week, language]);

  const scale = getBarScale(days.map(day => sumSeconds(day.logs)));
  const today = dayjs().format('YYYY-MM-DD');

  return (
    <HomeWidgetCard
      title={t('timeWidget.title', { defaultValue: 'Time this week' })}
      extra={
        <Button type="link" size="small" onClick={() => setIsLogging(true)}>
          {t('timeWidget.log', { defaultValue: 'Log time' })}
        </Button>
      }
    >
      {!week && !isError && <WidgetLoading shape="bars" />}
      {!week && isError && <WidgetError onRetry={refetch} />}
      {week && (
        <div className="home-time" {...{ [WIDGET_DATA_ATTRIBUTE]: '' }}>
          <p>
            <b>{withSmallUnits(formatHours(sumSeconds(week.logs)))}</b>
            {week.planned_seconds > 0 &&
              t('timeWidget.planned', {
                defaultValue: 'of {{time}} planned',
                time: formatSecondsAsHM(week.planned_seconds),
              })}
          </p>
          <div className="home-time__days">
            {days.map(({ key, label, logs }) => (
              <Tooltip
                key={key}
                trigger={['hover', 'focus']}
                title={
                  logs.length > 0 &&
                  logs.map(log => (
                    <div key={log.project_id}>
                      {decodeHtmlEntities(log.project_name)}: {formatSecondsAsHM(log.seconds)}
                    </div>
                  ))
                }
              >
                <div
                  className={key === today ? 'is-today' : undefined}
                  role="img"
                  aria-label={`${label}: ${formatHours(sumSeconds(logs))}`}
                  tabIndex={logs.length > 0 ? 0 : undefined}
                >
                  <span>
                    {logs.map(log => (
                      <i
                        key={log.project_id}
                        style={{ ...colorOf(log.project_color), height: `${(log.seconds / scale) * 100}%` }}
                      />
                    ))}
                  </span>
                  {label}
                </div>
              </Tooltip>
            ))}
          </div>
          {week.logs.length > 0 && (
            <ul>
              {groupByProject(week.logs).map(project => (
                <li key={project.project_id} style={colorOf(project.project_color)}>
                  {decodeHtmlEntities(project.project_name)} <b>{formatSecondsAsHM(project.seconds)}</b>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {isLogging && (
        <LogTimeModal
          open
          onClose={() => setIsLogging(false)}
          onSuccess={() => {
            setIsLogging(false);
            refetch();
          }}
        />
      )}
    </HomeWidgetCard>
  );
};

/** Sets the units of a time ("1h 20m") smaller than its digits. */
const withSmallUnits = (value: string): React.ReactNode =>
  value.split(/([a-z]+)/).map((part, index) => (index % 2 ? <small key={index}>{part}</small> : part));

export default HomeTimeWidget;
