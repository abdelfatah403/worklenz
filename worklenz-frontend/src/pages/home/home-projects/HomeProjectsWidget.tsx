import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useGetHomeProjectProgressQuery } from '@/api/home-page/home-page.api.service';
import { Button } from '@/shared/antd-imports';
import type { IHomeProjectProgress } from '@/types/home/home-page.types';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { HomeWidgetCard, WidgetEmpty, WidgetError, WidgetLoading } from '../home-widgets/HomeWidgetCard';
import { formatDay, HOME_TIME_ZONE } from '../home-widgets/homeDates';
import { WIDGET_DATA_ATTRIBUTE } from '../home-widgets/widgetInteraction';

/** Up to here the bar has a piece for every task; past it, pieces would be too thin to count. */
const MAX_PIECES = 20;

/** The user's running projects: how far each one is, what is due next and what is late. */
const HomeProjectsWidget: React.FC = () => {
  const { t } = useTranslation('home');
  const navigate = useNavigate();
  const { data, isError, refetch } = useGetHomeProjectProgressQuery(
    { time_zone: HOME_TIME_ZONE },
    { refetchOnMountOrArgChange: 30 }
  );
  const projects = data?.body;

  return (
    <HomeWidgetCard
      className="home-projects"
      title={t('projectsWidget.title', { defaultValue: 'Projects' })}
      extra={
        <Button type="link" size="small" onClick={() => navigate('/worklenz/projects')}>
          {t('projectsWidget.all', { defaultValue: 'All projects' })}
        </Button>
      }
    >
      {!data && !isError && <WidgetLoading shape="list" />}
      {!data && isError && <WidgetError onRetry={refetch} />}
      {projects?.length === 0 && (
        <WidgetEmpty text={t('projectsWidget.empty', { defaultValue: 'You have no running projects.' })} />
      )}
      {projects?.map(project => (
        <ProjectRow
          key={project.id}
          project={project}
          onOpen={() => navigate(`/worklenz/projects/${project.id}?tab=tasks-list&pinned_tab=tasks-list`)}
        />
      ))}
    </HomeWidgetCard>
  );
};

const ProjectRow: React.FC<{ project: IHomeProjectProgress; onOpen: () => void }> = ({ project, onOpen }) => {
  const { t } = useTranslation('home');
  const { total, done, late } = project;
  const name = decodeHtmlEntities(project.name);

  const renderState = () => {
    if (total === 0) return null;
    if (late > 0) return <b className="is-late">{t('projectsWidget.late', { defaultValue: '{{number}} late', number: late })}</b>;
    if (done === total) return <b className="is-done">{t('projectsWidget.done', { defaultValue: 'Done' })}</b>;
    return t('projectsWidget.onTrack', { defaultValue: 'On track' });
  };

  return (
    <button type="button" className="home-project" onClick={onOpen} {...{ [WIDGET_DATA_ATTRIBUTE]: '' }}>
      <i className="home-tile" style={{ '--project': project.color || 'var(--home-accent)' } as React.CSSProperties}>
        {name[0]?.toUpperCase()}
      </i>
      <span className="home-project__name">{name}</span>
      <ProgressBar project={project} />
      <span className="home-project__count">
        {total > 0
          ? t('projectsWidget.progress', { defaultValue: '{{done}} of {{total}}', done, total })
          : t('projectsWidget.noTasks', { defaultValue: 'No tasks' })}
      </span>
      <span className="home-project__next">
        {project.next_task_name && project.next_task_day && (
          <>
            <span>
              {t('projectsWidget.next', { defaultValue: 'Next:' })} <em>{decodeHtmlEntities(project.next_task_name)}</em>
            </span>
            {` · ${formatDay(project.next_task_day)}`}
          </>
        )}
      </span>
      <span className="home-project__state">{renderState()}</span>
    </button>
  );
};

const ProgressBar: React.FC<{ project: IHomeProjectProgress }> = ({ project: { total, done, doing } }) => {
  const groups = [
    { className: 'is-done', count: done },
    { className: 'is-doing', count: doing },
    { className: undefined, count: total - done - doing },
  ];
  return (
    <span className="home-project__bar" aria-hidden>
      {total === 0 && <i />}
      {groups.flatMap(({ className, count }, group) =>
        total > MAX_PIECES
          ? count > 0 && <i key={group} className={className} style={{ flexGrow: count }} />
          : Array.from({ length: count }, (_, piece) => <i key={`${group}-${piece}`} className={className} />)
      )}
    </span>
  );
};

export default HomeProjectsWidget;
