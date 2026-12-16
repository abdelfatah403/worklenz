import React from 'react';
import NavRail from '@/components/nav-rail/NavRail';
import { useInboxUnread } from '@/pages/home/home-inbox/hooks/useInboxUnread';

export type HomeView =
  | 'overview'
  | 'my-tasks'
  | 'calendar'
  | 'meetings'
  | 'worklenz-report'
  | 'inbox'
  | 'log-time'
  | 'todo'
  | 'my-team';

interface HomeLeftSidebarProps {
  activeView: HomeView;
  onViewChange: (view: HomeView) => void;
}

const HomeLeftSidebar: React.FC<HomeLeftSidebarProps> = ({ activeView, onViewChange }) => (
  <NavRail
    surfaceKey="home"
    activeKey={activeView}
    onSelect={key => onViewChange(key as HomeView)}
    badges={{ inbox: useInboxUnread() }}
  />
);

export default HomeLeftSidebar;
