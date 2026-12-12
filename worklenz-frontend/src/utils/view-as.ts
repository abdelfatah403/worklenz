import { accessOverviewApiService } from '@/api/admin-center/access-overview.api.service';
import { authApiService } from '@/api/auth/auth.api.service';
import { ILocalSession } from '@/types/auth/local-session.types';
import { IViewAsSessionInfo } from '@/types/admin-center/access-overview.types';
import { getUserSession, setSession } from '@/utils/session-helper';

/**
 * "View as" (read-only impersonation by an Owner/Admin). The server keeps the state in the admin's
 * session and answers every request as the viewed member; the frontend only shows the banner, keeps
 * the user on the pages that are covered, and reloads the app when View as starts or ends.
 */

export const ACCESS_OVERVIEW_PATH = '/worklenz/admin-center/access-overview';
export const VIEW_AS_HOME_PATH = '/worklenz/home';

export { VIEW_AS_ERROR_CODES, VIEW_AS_EVENTS } from '@/shared/view-as-constants';

export const getViewAsInfo = (session: ILocalSession | null | undefined): IViewAsSessionInfo | null =>
  session?.view_as?.active ? session.view_as : null;

export const isViewAsActive = (): boolean => !!getViewAsInfo(getUserSession());

const UUID_SEGMENT = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const HOME_PATH = /^\/worklenz\/home(\/(overview|my-tasks))?\/?$/;
const PROJECTS_PATH = /^\/worklenz\/projects(\/all-projects)?\/?$/;
const PROJECT_VIEW_PATH = new RegExp(`^/worklenz/projects/${UUID_SEGMENT}/?$`, 'i');
/** Project tabs covered by View as: task List and Board (task details open from them). */
export const VIEW_AS_PROJECT_TABS = ['tasks-list', 'board'];

/**
 * Pages covered by View as: Home (projects widget, overview, my tasks), the Projects list, a
 * project's task List and Board (and the task details opened from them). Other pages show a notice.
 */
export const isPathAvailableInViewAs = (pathname: string, search = ''): boolean => {
  if (pathname === '/worklenz' || pathname === '/worklenz/' || pathname === '/worklenz/unauthorized') return true;
  if (HOME_PATH.test(pathname) || PROJECTS_PATH.test(pathname)) return true;
  if (PROJECT_VIEW_PATH.test(pathname)) {
    const tab = new URLSearchParams(search).get('tab');
    return !tab || VIEW_AS_PROJECT_TABS.includes(tab);
  }
  return false;
};

export const isProjectViewPath = (pathname: string): boolean => PROJECT_VIEW_PATH.test(pathname);

/** Reloads the session from the server (the viewed member's while View as is on) and the app. */
const reloadSessionAndGo = async (path: string): Promise<void> => {
  const response = await authApiService.verify(true);
  if (response.authenticated && response.user) setSession(response.user);
  window.location.assign(path);
};

export const startViewAs = async (teamMemberId: string): Promise<boolean> => {
  const response = await accessOverviewApiService.startViewAs(teamMemberId);
  if (!response.done) return false;
  await reloadSessionAndGo(VIEW_AS_HOME_PATH);
  return true;
};

export const exitViewAs = async (): Promise<void> => {
  try {
    await accessOverviewApiService.stopViewAs();
  } finally {
    await reloadSessionAndGo(ACCESS_OVERVIEW_PATH);
  }
};

/** View as ended on the server (e.g. the member was deactivated): go back to the admin's view. */
export const recoverFromEndedViewAs = async (): Promise<void> => {
  await reloadSessionAndGo(ACCESS_OVERVIEW_PATH);
};
