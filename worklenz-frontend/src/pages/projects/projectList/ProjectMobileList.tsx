import React from 'react';
import { useTranslation } from 'react-i18next';

import { Avatar } from '@/components';
import { ProjectStatusPill } from '@/components/project-status/project-status-pill';
import { ActionButtons } from '@/components/project-list/project-list-table/project-list-actions/project-list-actions';
import { ProjectRateCell } from '@/components/project-list/project-list-table/project-list-favorite/project-rate-cell';
import { ProjectNameTile } from '@/components/project-list/project-list-table/project-name/project-name-cell';
import { ProjectListUpdatedAt } from '@/components/project-list/project-list-table/project-list-updated-at/project-list-updated';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import { IProjectViewModel } from '@/types/project/projectViewModel.types';
import { decodeHtmlEntities } from '@/utils/html-entities';

import { ProjectPriorityCell } from './ProjectPriorityCell';

interface ProjectMobileListProps {
  projects: IProjectViewModel[];
  isOwnerOrAdmin: boolean;
  onOpen: (project: IProjectViewModel) => void;
  empty?: React.ReactNode;
}

const progressOf = (project: IProjectViewModel) => {
  if (typeof project.progress === 'number') return Math.round(project.progress);
  const total = project.all_tasks_count || 0;
  return total > 0 ? Math.round(((project.completed_tasks_count || 0) / total) * 100) : 0;
};

/** On phones the projects table becomes a list of cards (no sideways scrolling). */
export const ProjectMobileList: React.FC<ProjectMobileListProps> = ({
  projects,
  isOwnerOrAdmin,
  onOpen,
  empty,
}) => {
  const { t } = useTranslation('all-project-list');
  const dispatch = useAppDispatch();
  const isDarkMode = useAppSelector(state => state.themeReducer.mode === 'dark');

  if (projects.length === 0) return <>{empty}</>;

  return (
    <ul className="project-mobile-list">
      {projects.map(project => {
        const percent = Math.max(0, Math.min(100, progressOf(project)));
        const manager = project.project_manager?.name?.trim();
        return (
          <li key={project.id} className="project-mobile-card">
            <div
              className="project-mobile-card__main"
              role="link"
              tabIndex={0}
              onClick={() => onOpen(project)}
              onKeyDown={event => {
                if (event.key === 'Enter') onOpen(project);
              }}
            >
              <div className="project-mobile-card__top">
                <ProjectNameTile name={project.name} color={project.color_code} />
                <span className="project-mobile-card__name">{decodeHtmlEntities(project.name)}</span>
              </div>
              <div className="project-mobile-card__tags">
                <ProjectStatusPill name={project.status} fallbackColor={project.status_color} />
                {project.priority_name && <ProjectPriorityCell record={project} isDarkMode={isDarkMode} />}
              </div>
              <div className={`project-progress-slim${percent >= 80 ? ' is-near-done' : ''}`}>
                <span className="project-progress-slim__track">
                  <i style={{ width: `${percent}%` }} />
                </span>
                <span className="project-progress-slim__value">{percent}%</span>
              </div>
              <div className="project-mobile-card__meta">
                {manager ? (
                  <span className="project-mobile-card__person">
                    <Avatar
                      src={project.project_manager?.avatar_url || undefined}
                      name={manager}
                      size={22}
                      isDarkMode={isDarkMode}
                      className="border-0"
                    />
                    <span>{manager}</span>
                  </span>
                ) : (
                  <span />
                )}
                <span className="project-mobile-card__updated">
                  <ProjectListUpdatedAt record={project} />
                </span>
              </div>
            </div>
            <div className="project-mobile-card__actions" onClick={event => event.stopPropagation()}>
              <ProjectRateCell t={t} record={project} />
              <ActionButtons t={t} record={project} dispatch={dispatch} isOwnerOrAdmin={isOwnerOrAdmin} />
            </div>
          </li>
        );
      })}
    </ul>
  );
};

/** Placeholder cards while the list loads on a phone. */
export const ProjectMobileSkeleton: React.FC<{ rows?: number; label: string }> = ({ rows = 5, label }) => (
  <ul className="project-mobile-list" role="status" aria-busy="true" aria-label={label}>
    {Array.from({ length: rows }, (_, row) => (
      <li key={row} className="project-mobile-card">
        <div className="project-mobile-card__main">
          <div className="project-mobile-card__top">
            <span className="pp-skel pp-skel--tile" />
            <span className="pp-skel pp-skel--bar" style={{ width: `${[60, 44, 70, 52, 38][row % 5]}%`, height: 12 }} />
          </div>
          <div className="project-mobile-card__tags">
            <span className="pp-skel pp-skel--pill" style={{ width: 82 }} />
            <span className="pp-skel pp-skel--pill" style={{ width: 54 }} />
          </div>
          <span className="pp-skel pp-skel--bar" style={{ width: '100%', height: 6 }} />
          <div className="project-mobile-card__meta">
            <span className="pp-skel-cell">
              <span className="pp-skel pp-skel--circle" style={{ width: 22, height: 22 }} />
              <span className="pp-skel pp-skel--bar" style={{ width: 90, height: 10 }} />
            </span>
            <span className="pp-skel pp-skel--bar" style={{ width: 60, height: 10 }} />
          </div>
        </div>
      </li>
    ))}
  </ul>
);
