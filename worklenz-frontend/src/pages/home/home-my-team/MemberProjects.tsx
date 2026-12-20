import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Popover, Skeleton } from '@/shared/antd-imports';
import { useLazyGetHomeMemberProjectsQuery } from '@/api/home-page/home-page.api.service';

interface MemberProjectsProps {
  teamMemberId?: string;
  count: number;
  className?: string;
  children: React.ReactNode;
}

/**
 * The "projects" number of a teammate, made clickable: a list of their projects (loaded when opened), each opening
 * the project. Projects the viewer cannot open are only counted.
 */
const MemberProjects = ({ teamMemberId, count, className, children }: MemberProjectsProps) => {
  const { t } = useTranslation('home');
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [load, { data, isFetching, isError }] = useLazyGetHomeMemberProjectsQuery();
  if (!teamMemberId || !count) return <div className={className}>{children}</div>;

  const stop = (event: React.SyntheticEvent) => event.stopPropagation();
  const result = data?.body;
  const list = (
    <div className="my-team__late-list" onClick={stop}>
      {isFetching && !result ? <Skeleton active title={false} paragraph={{ rows: 3 }} /> : null}
      {isError ? (
        <div className="my-team__late-more">
          {t('myTeam.projectsFailed', { defaultValue: 'Could not load the projects.' })}
        </div>
      ) : null}
      {result?.projects.map(project => (
        <button
          key={project.id}
          type="button"
          className="my-team__late-item"
          onClick={() => {
            setOpen(false);
            navigate(`/worklenz/projects/${project.id}?tab=tasks-list&pinned_tab=tasks-list`);
          }}
        >
          <span className="my-team__late-name">
            <span
              className="my-team__project-dot"
              style={{ background: project.color || '#8b8d99' }}
              aria-hidden
            />
            {project.name}
          </span>
          {(project.status || project.archived) && (
            <span className="my-team__late-meta">
              {[
                project.status,
                project.archived ? t('myTeam.projectArchived', { defaultValue: 'Archived' }) : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          )}
        </button>
      ))}
      {result?.hidden ? (
        <div className="my-team__late-more">
          {t('myTeam.projectsHidden', {
            count: result.hidden,
            defaultValue: '+{{count}} you cannot open',
          })}
        </div>
      ) : null}
    </div>
  );

  return (
    <Popover
      open={open}
      onOpenChange={next => {
        setOpen(next);
        if (next) void load(teamMemberId, true);
      }}
      trigger="click"
      placement="bottom"
      title={t('myTeam.projectsTitle', { count, defaultValue: '{{count}} projects' })}
      content={list}
      overlayClassName="my-team__late-pop"
    >
      <button
        type="button"
        className={`my-team__late-btn ${className ?? ''}`}
        aria-label={t('myTeam.openProjects', { defaultValue: 'Show the projects' })}
        onClick={stop}
        onKeyDown={stop}
      >
        {children}
      </button>
    </Popover>
  );
};

export default MemberProjects;
