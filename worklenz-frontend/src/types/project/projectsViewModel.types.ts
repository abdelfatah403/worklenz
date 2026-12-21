import { IProjectViewModel } from './projectViewModel.types';

export interface IProjectsViewModel {
  total?: number;
  data?: IProjectViewModel[];
}

export interface IProjectOverviewStats {
  done_task_count?: string;
  pending_task_count?: string;
}

/** GET /projects/summary: counts for the projects page's All / Favorites / Archived tabs. */
export interface IProjectsSummary {
  all: number;
  favorites: number;
  archived: number;
}
