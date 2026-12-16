import { useCallback } from 'react';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import { setCollapsed } from '@/features/navigation/navPreferences.slice';

/** Whether the sidebar is down to its icons, the same in every section. Open until someone closes it. */
export const useSidebarCollapsed = () => {
  const dispatch = useAppDispatch();
  const collapsed = useAppSelector(
    ({ navPreferencesReducer: prefs }) => prefs.collapsedIsUserSet && prefs.collapsed
  );

  const toggleCollapsed = useCallback(
    () => dispatch(setCollapsed(!collapsed)),
    [dispatch, collapsed]
  );
  return { collapsed, toggleCollapsed };
};
