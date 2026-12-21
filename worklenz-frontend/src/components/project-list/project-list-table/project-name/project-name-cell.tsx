import {
  useGetProjectsQuery,
  useToggleFavoriteProjectMutation,
} from '@/api/projects/projects.v1.api.service';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import { IProjectViewModel } from '@/types/project/projectViewModel.types';
import { TFunction } from 'i18next';
import { NavigateFunction } from 'react-router-dom';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { getProjectDefaultTab } from '@/lib/project/software-project';

/** Up to two letters for the project's tile: the first letters of its first two words. */
export const projectInitials = (name: string): string =>
  name
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(word => Array.from(word)[0]?.toUpperCase() ?? '')
    .join('');

/** The project's color tile with its initials, shown before its name. */
export const ProjectNameTile: React.FC<{ name?: string; color?: string }> = ({ name, color }) => (
  <span className="project-name-tile" style={{ background: color || '#4096ff' }} aria-hidden>
    {projectInitials(decodeHtmlEntities(name) || '')}
  </span>
);

export const ProjectNameCell: React.FC<{
  record: IProjectViewModel;
  t: TFunction;
  navigate: NavigateFunction;
}> = ({ record, t, navigate }) => {
  const dispatch = useAppDispatch();
  const [toggleFavoriteProject] = useToggleFavoriteProjectMutation();
  const { requestParams } = useAppSelector(state => state.projectsReducer);
  const { refetch: refetchProjects } = useGetProjectsQuery(requestParams);

  const selectProject = (record: IProjectViewModel) => {
    if (!record.id) return;

    const viewTab = getProjectDefaultTab(record.team_member_default_view, record.project_type);

    const searchParams = new URLSearchParams({
      tab: viewTab,
      pinned_tab: viewTab,
    });

    navigate({
      pathname: `/worklenz/projects/${record.id}`,
      search: searchParams.toString(),
    });
  };

  return (
    <div className="project-name-cell">
      <ProjectNameTile name={record.name} color={record.color_code} />
      <span className="min-w-0 cursor-pointer">
        <span
          className="block truncate"
          onClick={() => selectProject(record)}
          title={decodeHtmlEntities(record.name) || ''}
        >
          {decodeHtmlEntities(record.name)}
        </span>
      </span>
    </div>
  );
};
