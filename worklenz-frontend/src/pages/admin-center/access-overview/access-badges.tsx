import React from 'react';
import { useTranslation } from 'react-i18next';
import { Flex, Tag, Typography } from '@/shared/antd-imports';
import {
  ApartmentOutlined,
  CheckSquareOutlined,
  CrownOutlined,
  PartitionOutlined,
  ProjectOutlined,
  StopOutlined,
} from '@/shared/antd-imports';
import { AccessLevel, MemberAccessType } from '@/types/admin-center/access-overview.types';

export const ACCESS_OVERVIEW_NAMESPACE = 'admin-center/access-overview';

/**
 * Access levels are never told apart by color alone: every badge has an icon and a text label.
 * Colors are Ant Design preset tag colors, which the theme algorithm adapts to light and dark.
 */
const LEVEL_STYLES: Record<AccessLevel, BadgeStyle> = {
  whole_project: {
    color: 'green',
    icon: <ProjectOutlined aria-hidden />,
    labelKey: 'levelWholeProject',
    defaultLabel: 'Whole project',
  },
  phases: {
    color: 'geekblue',
    icon: <PartitionOutlined aria-hidden />,
    labelKey: 'levelPhases',
    defaultLabel: 'Phases',
  },
  tasks: {
    color: 'orange',
    icon: <CheckSquareOutlined aria-hidden />,
    labelKey: 'levelTasks',
    defaultLabel: 'Tasks',
  },
};

const ACCESS_TYPE_STYLES: Record<MemberAccessType, BadgeStyle> = {
  all_projects: {
    color: 'gold',
    icon: <CrownOutlined aria-hidden />,
    labelKey: 'typeAllProjects',
    defaultLabel: 'All projects (Admin)',
  },
  whole_projects: {
    color: 'green',
    icon: <ProjectOutlined aria-hidden />,
    labelKey: 'typeWholeProjects',
    defaultLabel: 'Whole projects',
  },
  phases: {
    color: 'geekblue',
    icon: <PartitionOutlined aria-hidden />,
    labelKey: 'typePhases',
    defaultLabel: 'Phases',
  },
  tasks: {
    color: 'orange',
    icon: <CheckSquareOutlined aria-hidden />,
    labelKey: 'typeTasks',
    defaultLabel: 'Tasks',
  },
  mixed: {
    color: 'magenta',
    icon: <ApartmentOutlined aria-hidden />,
    labelKey: 'typeMixed',
    defaultLabel: 'Mixed',
  },
  none: {
    color: 'default',
    icon: <StopOutlined aria-hidden />,
    labelKey: 'typeNone',
    defaultLabel: 'No projects',
  },
};

export const LevelBadge: React.FC<LevelBadgeProps> = ({ level }) => {
  const { t } = useTranslation(ACCESS_OVERVIEW_NAMESPACE);
  if (!level) {
    return (
      <Tag icon={<StopOutlined aria-hidden />} color="default" style={TAG_STYLE}>
        {t('levelHidden', { defaultValue: 'Hidden' })}
      </Tag>
    );
  }
  const style = LEVEL_STYLES[level];
  return (
    <Tag icon={style.icon} color={style.color} style={TAG_STYLE} data-level={level}>
      {t(style.labelKey, { defaultValue: style.defaultLabel })}
    </Tag>
  );
};

export const AccessTypeBadge: React.FC<AccessTypeBadgeProps> = ({ accessType }) => {
  const { t } = useTranslation(ACCESS_OVERVIEW_NAMESPACE);
  const style = ACCESS_TYPE_STYLES[accessType];
  return (
    <Tag icon={style.icon} color={style.color} style={TAG_STYLE} data-access-type={accessType}>
      {t(style.labelKey, { defaultValue: style.defaultLabel })}
    </Tag>
  );
};

/** Explains the colors and icons; shown above the table. */
export const AccessLegend: React.FC = () => {
  const { t } = useTranslation(ACCESS_OVERVIEW_NAMESPACE);
  return (
    <Flex gap={8} align="center" wrap="wrap" aria-label={t('legendLabel', { defaultValue: 'Legend' })}>
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        {t('legendLabel', { defaultValue: 'Legend' })}:
      </Typography.Text>
      <LegendItem badge={<LevelBadge level="whole_project" />}>
        {t('legendWholeProject', { defaultValue: 'sees the full project' })}
      </LegendItem>
      <LegendItem badge={<LevelBadge level="phases" />}>
        {t('legendPhases', { defaultValue: 'sees only some phases' })}
      </LegendItem>
      <LegendItem badge={<LevelBadge level="tasks" />}>
        {t('legendTasks', { defaultValue: 'sees only their assigned tasks' })}
      </LegendItem>
      <LegendItem badge={<AccessTypeBadge accessType="mixed" />}>
        {t('legendMixed', { defaultValue: 'different levels in different projects' })}
      </LegendItem>
    </Flex>
  );
};

const LegendItem: React.FC<LegendItemProps> = ({ badge, children }) => (
  <Flex gap={4} align="center">
    {badge}
    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
      {children}
    </Typography.Text>
  </Flex>
);

const TAG_STYLE: React.CSSProperties = { marginInlineEnd: 0, fontWeight: 500 };

interface BadgeStyle {
  color: string;
  icon: React.ReactNode;
  labelKey: string;
  defaultLabel: string;
}

interface LevelBadgeProps {
  level: AccessLevel | null;
}

interface AccessTypeBadgeProps {
  accessType: MemberAccessType;
}

interface LegendItemProps {
  badge: React.ReactNode;
  children: React.ReactNode;
}
