import { IProjectAccess } from "./project-access.types";
import { TEAM_ROLE_NAMES } from "./team-permissions";

/** Longest link accepted for a project's WhatsApp group or interactive tour. */
export const PROJECT_LINK_MAX_LENGTH = 2048;

export type ProjectLinkParseResult =
  | { valid: true; value: string | null }
  | { valid: false };

/**
 * The project's WhatsApp group link is private to the people who run the project: the team's
 * Owner/Admin and the project's own Project Managers. Everyone else neither sees nor changes it.
 */
export const canAccessProjectWhatsappLink = (access: Pick<IProjectAccess, "teamRole" | "isProjectManager">): boolean =>
  access.teamRole === TEAM_ROLE_NAMES.OWNER ||
  access.teamRole === TEAM_ROLE_NAMES.ADMIN ||
  access.isProjectManager === true;

/**
 * A project link from the request body: empty clears it (null); otherwise it must be an absolute
 * http(s) URL, so it can be rendered as a clickable link without a `javascript:` or similar scheme.
 */
export const parseProjectLink = (value: unknown): ProjectLinkParseResult => {
  if (value === null || value === undefined) return { valid: true, value: null };
  if (typeof value !== "string") return { valid: false };

  const trimmed = value.trim();
  if (!trimmed) return { valid: true, value: null };
  if (trimmed.length > PROJECT_LINK_MAX_LENGTH) return { valid: false };

  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return { valid: false };
    return { valid: true, value: trimmed };
  } catch {
    return { valid: false };
  }
};
