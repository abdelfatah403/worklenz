import {
  getProjectTypeChangeError,
  isProjectType,
  normalizeProjectType,
  normalizeTemplateProjectType,
  PROJECT_TYPES,
} from "../shared/project-types";

describe("project types", () => {
  it("lists general, software and the eight real-estate types", () => {
    expect([...PROJECT_TYPES]).toEqual([
      "general",
      "software",
      "apartments",
      "villas",
      "apartments_villas",
      "mall",
      "residential_tower",
      "commercial_tower",
      "apartments_mall",
      "lands",
    ]);
  });

  it("keeps a known type, whatever its case or spacing, and falls back to general otherwise", () => {
    expect(normalizeProjectType("villas")).toBe("villas");
    expect(normalizeProjectType("  Apartments_Mall ")).toBe("apartments_mall");
    expect(normalizeProjectType("software")).toBe("software");
    expect(normalizeProjectType("spaceship")).toBe("general");
    expect(normalizeProjectType("")).toBe("general");
    expect(normalizeProjectType(undefined)).toBe("general");
    expect(normalizeProjectType(42)).toBe("general");
  });

  it("recognises only exact known values as project types (for filters)", () => {
    expect(isProjectType("lands")).toBe(true);
    expect(isProjectType("Lands")).toBe(false);
    expect(isProjectType("drop table")).toBe(false);
    expect(isProjectType(null)).toBe(false);
  });

  it("never makes a template project a software project", () => {
    expect(normalizeTemplateProjectType("software")).toBe("general");
    expect(normalizeTemplateProjectType("mall")).toBe("mall");
    expect(normalizeTemplateProjectType(undefined)).toBe("general");
  });

  it("lets general and real-estate projects switch among themselves, but never to or from software", () => {
    expect(getProjectTypeChangeError("general", "villas")).toBeNull();
    expect(getProjectTypeChangeError("mall", "lands")).toBeNull();
    expect(getProjectTypeChangeError("apartments", "general")).toBeNull();
    expect(getProjectTypeChangeError("software", "software")).toBeNull();
    expect(getProjectTypeChangeError("general", "software")).toMatch(/software/);
    expect(getProjectTypeChangeError("software", "general")).toMatch(/software/);
    expect(getProjectTypeChangeError("software", "lands")).toMatch(/software/);
  });
});
