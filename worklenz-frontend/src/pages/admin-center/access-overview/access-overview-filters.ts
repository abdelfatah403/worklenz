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
}

export const DEFAULT_FILTERS: IAccessOverviewFilters = {
  search: '',
  role: ALL_FILTER,
  accessType: ALL_FILTER,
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

/** Search (name, email, project or phase name), role filter and access type filter. */
export const filterAccessOverviewMembers = (
  members: IAccessOverviewMember[],
  filters: IAccessOverviewFilters
): IAccessOverviewMember[] => {
  const term = filters.search.trim().toLowerCase();
  return members.filter(
    member =>
      (filters.role === ALL_FILTER || member.role === filters.role) &&
      (filters.accessType === ALL_FILTER || member.access_type === filters.accessType) &&
      matchesSearch(member, term)
  );
};
