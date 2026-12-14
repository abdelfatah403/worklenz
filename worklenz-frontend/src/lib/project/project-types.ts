import type { ProjectType } from '@/types/project/projectViewModel.types';

export interface ProjectTypeDefinition {
  value: ProjectType;
  /** i18n key (namespace of the screen) of the type's name. */
  labelKey: string;
  defaultLabel: string;
  /** Dot color. Only the real-estate types have one; General and Software use a neutral dot. */
  color?: string;
}

/** Selectable project types, in the order they are offered. */
export const PROJECT_TYPE_DEFINITIONS: readonly ProjectTypeDefinition[] = [
  { value: 'general', labelKey: 'projectTypeGeneral', defaultLabel: 'General' },
  { value: 'software', labelKey: 'projectTypeSoftware', defaultLabel: 'Software' },
  {
    value: 'apartments',
    labelKey: 'projectTypeApartments',
    defaultLabel: 'Apartments',
    color: '#4986FF',
  },
  { value: 'villas', labelKey: 'projectTypeVillas', defaultLabel: 'Villas', color: '#259B68' },
  {
    value: 'apartments_villas',
    labelKey: 'projectTypeApartmentsVillas',
    defaultLabel: 'Apartments & Villas',
    color: '#169C9B',
  },
  { value: 'mall', labelKey: 'projectTypeMall', defaultLabel: 'Mall', color: '#F59E0B' },
  {
    value: 'residential_tower',
    labelKey: 'projectTypeResidentialTower',
    defaultLabel: 'Residential Tower',
    color: '#7955C7',
  },
  {
    value: 'commercial_tower',
    labelKey: 'projectTypeCommercialTower',
    defaultLabel: 'Commercial Tower',
    color: '#344563',
  },
  {
    value: 'apartments_mall',
    labelKey: 'projectTypeApartmentsMall',
    defaultLabel: 'Apartments & Mall',
    color: '#D65D8C',
  },
  { value: 'lands', labelKey: 'projectTypeLands', defaultLabel: 'Lands', color: '#B49A72' },
];

export const REAL_ESTATE_PROJECT_TYPE_DEFINITIONS = PROJECT_TYPE_DEFINITIONS.filter(
  definition => !!definition.color
);

const DEFINITION_BY_VALUE = new Map<string, ProjectTypeDefinition>(
  PROJECT_TYPE_DEFINITIONS.map(definition => [definition.value, definition])
);

export const getProjectTypeDefinition = (
  projectType?: ProjectType | string | null
): ProjectTypeDefinition | undefined => (projectType ? DEFINITION_BY_VALUE.get(projectType) : undefined);

/** A known project type, or `general` for anything else. */
export const toProjectType = (value?: string | null): ProjectType =>
  getProjectTypeDefinition(value)?.value ?? 'general';

/** True for the types that only label a project (they behave like General). */
export const isRealEstateProjectType = (projectType?: ProjectType | string | null): boolean =>
  !!getProjectTypeDefinition(projectType)?.color;
