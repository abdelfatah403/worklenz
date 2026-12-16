import React from 'react';
import NavRail from '@/components/nav-rail/NavRail';

export type PlannerView = 'schedule' | 'timeline' | 'team' | 'workload' | 'calendar';

interface PlannerLeftSidebarProps {
  activeView: PlannerView;
  onViewChange: (view: PlannerView) => void;
}

const PlannerLeftSidebar: React.FC<PlannerLeftSidebarProps> = ({ activeView, onViewChange }) => (
  <NavRail
    surfaceKey="planner"
    activeKey={activeView}
    onSelect={key => onViewChange(key as PlannerView)}
  />
);

export default PlannerLeftSidebar;
