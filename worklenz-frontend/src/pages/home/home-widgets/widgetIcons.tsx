import React from 'react';
import {
  BarChartOutlined,
  BellOutlined,
  CalendarOutlined,
  CheckCircleOutlined,
  CheckSquareOutlined,
  CommentOutlined,
  FieldTimeOutlined,
  ProjectOutlined,
  RobotOutlined,
  SmileOutlined,
  TeamOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import type { HomeHeaderId, HomeWidgetId } from '../home-layout/homeLayout';

/** Not widgets, but "Add widget" offers them once they have been removed. */
export const HOME_HEADER_ICONS: Record<HomeHeaderId, React.ReactNode> = {
  greeting: <SmileOutlined />,
  'stat-cards': <BarChartOutlined />,
};

/** One icon per widget, for the "Add widget" menu and the ghost shown while dragging. */
export const HOME_WIDGET_ICONS: Record<HomeWidgetId, React.ReactNode> = {
  assistant: <RobotOutlined />,
  week: <CalendarOutlined />,
  'next-up': <ThunderboltOutlined />,
  priorities: <CheckSquareOutlined />,
  projects: <ProjectOutlined />,
  'needs-you': <CommentOutlined />,
  time: <FieldTimeOutlined />,
  'team-today': <TeamOutlined />,
  waiting: <BellOutlined />,
  todo: <CheckCircleOutlined />,
};
