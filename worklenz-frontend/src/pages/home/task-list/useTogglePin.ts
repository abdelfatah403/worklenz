import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  applyPinToCachedTasks,
  usePinHomeTaskMutation,
  useUnpinHomeTaskMutation,
} from '@/api/home-page/home-page.api.service';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { message } from '@/shared/antd-imports';
import type { IMyTask } from '@/types/home/my-tasks.types';

/**
 * Pins or unpins a task. The pin icon flips at once (optimistic); the list is then refetched so the
 * task moves to its real place. If the request fails the icon is put back.
 */
export const useTogglePin = (refetch: () => void) => {
  const { t } = useTranslation('home');
  const dispatch = useAppDispatch();
  const [pinTask] = usePinHomeTaskMutation();
  const [unpinTask] = useUnpinHomeTaskMutation();

  return useCallback(
    async (task: IMyTask) => {
      const taskId = task.id;
      if (!taskId) return;
      const willPin = !task.is_pinned;

      const undo = dispatch((d, getState) => applyPinToCachedTasks(d, getState, taskId, willPin));
      const result = await (willPin ? pinTask(taskId) : unpinTask(taskId));
      if (!('error' in result)) return;

      undo();
      const body = (result.error as { data?: { body?: { code?: string; limit?: number } | null } }).data?.body;
      if (willPin && body?.code === 'PIN_LIMIT_REACHED') {
        message.warning(
          t('tasks.pinLimitReached', {
            defaultValue: 'You can pin up to {{limit}} tasks. Unpin one to pin another.',
            limit: body.limit ?? 25,
          })
        );
      } else {
        message.error(t('tasks.pinFailed', { defaultValue: "Couldn't update the pin. Please try again." }));
      }
      // The task may have changed since the list loaded (completed, unassigned): show what is true now.
      refetch();
    },
    [dispatch, pinTask, unpinTask, refetch, t]
  );
};
