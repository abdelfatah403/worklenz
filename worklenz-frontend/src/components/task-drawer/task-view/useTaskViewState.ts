import { useAppSelector } from '@/hooks/useAppSelector';
import type { StatusRingState } from '@/pages/home/home-widgets/StatusRing';

type StatusWithCategory = { id?: string; is_doing?: boolean; is_done?: boolean };

/** Where the open task stands: to do, doing or done, from the category of its status. */
export const useTaskViewState = (): { ringState: StatusRingState } => {
  const viewModel = useAppSelector(state => state.taskDrawerReducer.taskFormViewModel);
  const statusId = viewModel?.task?.status_id;
  const status = ((viewModel?.statuses || []) as StatusWithCategory[]).find(item => item.id === statusId);
  if (status?.is_done) return { ringState: 'done' };
  if (status?.is_doing) return { ringState: 'doing' };
  return { ringState: 'todo' };
};
