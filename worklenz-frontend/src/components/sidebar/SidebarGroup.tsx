import React from 'react';

interface SidebarGroupProps {
  /** Read out by screen readers; on screen a line sets the group apart. */
  label: string;
  children: React.ReactNode;
}

const SidebarGroup: React.FC<SidebarGroupProps> = ({ label, children }) => (
  <div role="group" aria-label={label} className="sidebar__group">
    {children}
  </div>
);

export default SidebarGroup;
