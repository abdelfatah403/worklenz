import React from 'react';
import type { TFunction } from 'i18next';
import { ColorDot } from '@/components/common/color-dot';
import {
  getProjectTypeDefinition,
  type ProjectTypeDefinition,
} from '@/lib/project/project-types';
import type { ProjectType } from '@/types/project/projectViewModel.types';

interface ProjectTypeDotProps {
  /** Dot color; a neutral token color when the type has none. */
  color?: string;
}

/** Round color marker shown next to a project type's name. */
export const ProjectTypeDot: React.FC<ProjectTypeDotProps> = ({ color }) => (
  <ColorDot color={color} testId="project-type-dot" />
);

export const getProjectTypeLabel = (
  t: TFunction,
  definition: ProjectTypeDefinition
): string => t(definition.labelKey, { defaultValue: definition.defaultLabel });

interface ProjectTypeLabelProps {
  definition: ProjectTypeDefinition;
  t: TFunction;
  /** Overrides the translated name (e.g. "General Project" in the projects list). */
  label?: string;
}

/** Colored dot followed by the project type's name. */
export const ProjectTypeLabel: React.FC<ProjectTypeLabelProps> = ({ definition, t, label }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
    <ProjectTypeDot color={definition.color} />
    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
      {label ?? getProjectTypeLabel(t, definition)}
    </span>
  </span>
);

/** The same, from a raw project type value; renders nothing for an unknown value. */
export const ProjectTypeLabelByValue: React.FC<{
  projectType?: ProjectType | string | null;
  t: TFunction;
}> = ({ projectType, t }) => {
  const definition = getProjectTypeDefinition(projectType);
  return definition ? <ProjectTypeLabel definition={definition} t={t} /> : null;
};
