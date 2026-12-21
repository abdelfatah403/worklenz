import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAuthService } from '@/hooks/useAuth';
import { setShowTaskDrawer } from '@/features/task-drawer/task-drawer.slice';

/**
 * Opens the personal chat with someone (a mention or an avatar clicked).
 * The inbox opens or creates the chat from `?person=<user id>`. Does nothing for yourself.
 */
export const useOpenPersonChat = () => {
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const currentUserId = useAuthService().getCurrentSession()?.id;

  return useCallback(
    (userId?: string | null) => {
      if (!userId || userId === currentUserId) return;
      dispatch(setShowTaskDrawer(false));
      navigate(`/worklenz/home/inbox?person=${encodeURIComponent(userId)}`);
    },
    [currentUserId, dispatch, navigate]
  );
};
