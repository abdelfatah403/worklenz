import { canAccessProjectWhatsappLink, parseProjectLink, PROJECT_LINK_MAX_LENGTH } from "../shared/project-links";
import { TEAM_ROLE_NAMES } from "../shared/team-permissions";

describe("canAccessProjectWhatsappLink", () => {
  it("allows the team Owner and Admin", () => {
    expect(canAccessProjectWhatsappLink({ teamRole: TEAM_ROLE_NAMES.OWNER, isProjectManager: false })).toBe(true);
    expect(canAccessProjectWhatsappLink({ teamRole: TEAM_ROLE_NAMES.ADMIN, isProjectManager: false })).toBe(true);
  });

  it("allows a Project Manager of the project", () => {
    expect(canAccessProjectWhatsappLink({ teamRole: TEAM_ROLE_NAMES.MEMBER, isProjectManager: true })).toBe(true);
  });

  it("denies members and team leads who do not manage the project", () => {
    expect(canAccessProjectWhatsappLink({ teamRole: TEAM_ROLE_NAMES.MEMBER, isProjectManager: false })).toBe(false);
    expect(canAccessProjectWhatsappLink({ teamRole: TEAM_ROLE_NAMES.TEAM_LEAD, isProjectManager: false })).toBe(false);
  });
});

describe("parseProjectLink", () => {
  it("treats empty values as clearing the link", () => {
    expect(parseProjectLink(null)).toEqual({ valid: true, value: null });
    expect(parseProjectLink(undefined)).toEqual({ valid: true, value: null });
    expect(parseProjectLink("   ")).toEqual({ valid: true, value: null });
  });

  it("accepts http(s) links and trims them", () => {
    expect(parseProjectLink("  https://chat.whatsapp.com/AbC123  ")).toEqual({
      valid: true,
      value: "https://chat.whatsapp.com/AbC123",
    });
    expect(parseProjectLink("http://example.com/tour")).toEqual({ valid: true, value: "http://example.com/tour" });
  });

  it("rejects other schemes, non-URLs, non-strings and over-long links", () => {
    expect(parseProjectLink("javascript:alert(1)")).toEqual({ valid: false });
    expect(parseProjectLink("chat.whatsapp.com/AbC123")).toEqual({ valid: false });
    expect(parseProjectLink(42)).toEqual({ valid: false });
    expect(parseProjectLink(`https://example.com/${"a".repeat(PROJECT_LINK_MAX_LENGTH)}`)).toEqual({ valid: false });
  });
});
