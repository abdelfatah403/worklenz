import { useCallback } from 'react';
import { SocketEvents } from '@/shared/socket-events';
import { useSocket } from '@/socket/socketContext';
import type { IProjectTask } from '@/types/project/projectTasksViewModel.types';
import { getUserSession } from '@/utils/session-helper';

/** Returns a function that gives a task a deadline (YYYY-MM-DD), or takes it away with null. */
export const useSetTaskDeadline = () => {
  const { socket } = useSocket();

  return useCallback(
    (task: IProjectTask, day: string | null) => {
      if (!task.id) return;
      const body = {
        task_id: task.id,
        end_date: day ?? undefined,
        parent_task: task.parent_task_id,
        time_zone: getUserSession()?.timezone_name || Intl.DateTimeFormat().resolvedOptions().timeZone,
      };
      socket?.emit(SocketEvents.TASK_END_DATE_CHANGE.toString(), JSON.stringify(body));
    },
    [socket]
  );
};
