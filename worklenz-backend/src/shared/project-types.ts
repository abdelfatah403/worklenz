/**
 * Project types (`projects.project_type`).
 *
 * - `general` and `software` change how a project behaves (software = issues, backlog and sprints).
 * - The real-estate types are descriptive: they behave exactly like `general`, and only label (and let
 *   people filter) the project.
 *
 * Keep in sync with the CHECK constraint / `create_project` whitelist of migration
 * 1794260220000_add_real_estate_project_types and with the frontend list in
 * worklenz-frontend/src/lib/project/project-types.ts.
 */
export const REAL_ESTATE_PROJECT_TYPES = [
  "apartments",
  "villas",
  "apartments_villas",
  "mall",
  "residential_tower",
  "commercial_tower",
  "apartments_mall",
  "lands",
] as const;

export const PROJECT_TYPES = ["general", "software", ...REAL_ESTATE_PROJECT_TYPES] as const;

export type ProjectTypeKey = (typeof PROJECT_TYPES)[number];

export const isProjectType = (value: unknown): value is ProjectTypeKey =>
  typeof value === "string" && (PROJECT_TYPES as readonly string[]).includes(value);

/** A known project type, or `general` for anything else (missing, unknown, wrong case). */
export const normalizeProjectType = (value: unknown): ProjectTypeKey => {
  const candidate = typeof value === "string" ? value.trim().toLowerCase() : "";
  return isProjectType(candidate) ? candidate : "general";
};

/**
 * The type of a project created from a template: templates are never software projects (no issues /
 * backlog), so `software` and anything unknown become `general`; a real-estate type is kept.
 */
export const normalizeTemplateProjectType = (value: unknown): ProjectTypeKey => {
  const type = normalizeProjectType(value);
  return type === "software" ? "general" : type;
};

/**
 * Why a project cannot change from `current` to `next`, or null when it can. Only the types that behave
 * like General (general + the real-estate ones) can be switched among each other: software projects
 * carry sprints / issues / backlog data, so a project cannot become software or stop being one.
 */
export const getProjectTypeChangeError = (current: unknown, next: ProjectTypeKey): string | null => {
  const isSoftware = (value: unknown) => normalizeProjectType(value) === "software";
  return isSoftware(current) !== isSoftware(next)
    ? "A software project cannot be changed to another project type, and no other project can become a software project."
    : null;
};
