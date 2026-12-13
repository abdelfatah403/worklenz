export interface ProjectListField {
  key: string;
  name: string;
  visible: boolean;
  order: number;
}

export interface ProjectListFieldState {
  fields: ProjectListField[];
  loading: boolean;
  error: string | null;
}

// Available project list field keys
export enum ProjectListFieldKey {
  FAVORITE = 'FAVORITE',
  NAME = 'NAME',
  PROJECT_TYPE = 'PROJECT_TYPE',
  PRIORITY = 'PRIORITY',
  STATUS = 'STATUS',
  TASKS_PROGRESS = 'TASKS_PROGRESS',
  PROJECT_MANAGER = 'PROJECT_MANAGER',
  PHASE_OWNERS = 'PHASE_OWNERS',
  EXTERIOR_OWNER = 'EXTERIOR_OWNER',
  INTERIOR_OWNER = 'INTERIOR_OWNER',
  UPDATED_AT = 'UPDATED_AT',
  END_DATE = 'END_DATE',
}

// Default visibility for each field
export const DEFAULT_PROJECT_FIELDS: ProjectListField[] = [
  { key: ProjectListFieldKey.FAVORITE, name: 'Favorite', visible: true, order: 0 },
  { key: ProjectListFieldKey.NAME, name: 'Name', visible: true, order: 1 },
  { key: ProjectListFieldKey.PROJECT_TYPE, name: 'Project Type', visible: true, order: 2 },
  { key: ProjectListFieldKey.PRIORITY, name: 'Priority', visible: true, order: 3 },
  { key: ProjectListFieldKey.STATUS, name: 'Status', visible: true, order: 4 },
  { key: ProjectListFieldKey.TASKS_PROGRESS, name: 'Tasks Progress', visible: true, order: 5 },
  { key: ProjectListFieldKey.PROJECT_MANAGER, name: 'Project Manager', visible: true, order: 6 },
  { key: ProjectListFieldKey.UPDATED_AT, name: 'Last Updated', visible: true, order: 7 },
  { key: ProjectListFieldKey.END_DATE, name: 'Project End Date', visible: false, order: 8 },
  // Hidden by default: the Exterior / Interior owner columns show the phase owners people need.
  { key: ProjectListFieldKey.PHASE_OWNERS, name: 'Phase owners', visible: false, order: 9 },
  { key: ProjectListFieldKey.EXTERIOR_OWNER, name: 'Exterior owner', visible: true, order: 10 },
  { key: ProjectListFieldKey.INTERIOR_OWNER, name: 'Interior owner', visible: true, order: 11 },
];
