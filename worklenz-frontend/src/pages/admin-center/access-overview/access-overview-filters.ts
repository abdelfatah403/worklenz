import {
  IAccessOverviewMember,
  MemberAccessType,
  OverviewRole,
} from '@/types/admin-center/access-overview.types';

export const ALL_FILTER = 'all';

export interface IAccessOverviewFilters {
  search: string;
  role: OverviewRole | typeof ALL_FILTER;
  accessType: MemberAccessType | typeof ALL_FILTER;
  /** Only people with at least one project line set by an admin (access override). */
  overriddenOnly: boolean;
}

export const DEFAULT_FILTERS: IAccessOverviewFilters = {
  search: '',
  role: ALL_FILTER,
  accessType: ALL_FILTER,
  overriddenOnly: false,
};

export const ROLE_OPTIONS: OverviewRole[] = ['Owner', 'Admin', 'Team Lead', 'Member', 'Guest'];

export const ACCESS_TYPE_OPTIONS: MemberAccessType[] = [
  'all_projects',
  'whole_projects',
  'phases',
  'tasks',
  'mixed',
  'none',
];

const matchesSearch = (member: IAccessOverviewMember, term: string): boolean => {
  if (!term) return true;
  const haystack = [
    member.name,
    member.email,
    ...member.projects.map(project => project.project_name),
    ...member.projects.flatMap(project => project.phases.map(phase => phase.name)),
  ];
  return haystack.some(value => (value || '').toLowerCase().includes(term));
};

/** True when an admin set the access of at least one of the person's project lines. */
export const hasOverriddenProject = (member: IAccessOverviewMember): boolean =>
  member.projects.some(project => !!project.override);

/** Search (name, email, project or phase name), role, access type and "Overridden only" filters. */
export const filterAccessOverviewMembers = (
  members: IAccessOverviewMember[],
  filters: IAccessOverviewFilters
): IAccessOverviewMember[] => {
  const term = filters.search.trim().toLowerCase();
  return members.filter(
    member =>
      (filters.role === ALL_FILTER || member.role === filters.role) &&
      (filters.accessType === ALL_FILTER || member.access_type === filters.accessType) &&
      (!filters.overriddenOnly || hasOverriddenProject(member)) &&
      matchesSearch(member, term)
  );
};
