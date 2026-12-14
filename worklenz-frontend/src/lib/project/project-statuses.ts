/**
 * Dot color of a project status, by its name (the statuses are system rows). Each of the eight
 * system statuses has its own color; a status that is not listed (e.g. a renamed one) keeps the
 * color it has in the database (`fallback`), or gets a neutral dot when it has none.
 */
const PROJECT_STATUS_DOT_COLORS: Readonly<Record<string, string>> = {
  cancelled: '#EF4444', // red
  blocked: '#F97316', // orange
  'on hold': '#3B82F6', // blue
  proposed: '#94A3B8', // slate gray
  'in planning': '#8B5CF6', // purple
  'in progress': '#EAB308', // yellow
  completed: '#22C55E', // green
  continuous: '#14B8A6', // teal
};

export const getProjectStatusDotColor = (
  name?: string | null,
  fallback?: string | null
): string | undefined =>
  PROJECT_STATUS_DOT_COLORS[(name ?? '').trim().toLowerCase()] || fallback || undefined;
