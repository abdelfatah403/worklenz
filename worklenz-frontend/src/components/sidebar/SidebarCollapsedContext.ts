import { createContext, useContext } from 'react';

const SidebarCollapsedContext = createContext(false);

export const SidebarCollapsedProvider = SidebarCollapsedContext.Provider;

/** For what is inside the sidebar: whether to show the icons only. */
export const useShowsCollapsed = () => useContext(SidebarCollapsedContext);
