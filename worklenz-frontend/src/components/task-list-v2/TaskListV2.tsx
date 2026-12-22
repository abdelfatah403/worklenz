import type { ReactNode } from 'react';
import { useAppSelector } from '@/hooks/useAppSelector';
import ImprovedTaskFilters from '../task-management/improved-task-filters';
import TaskListV2Section from './TaskListV2Table';
import type { TaskListMode } from '@/features/task-management/task-list-mode-context';
import { TaskListModeContext } from '@/features/task-management/task-list-mode-context';
import { SavedViewControls } from '@/components/projects/saved-views/saved-view-controls';
import TaskListClipboardBar from './components/TaskListClipboardBar';

interface TaskListV2Props {
  mode?: TaskListMode;
  /** Rendered at the right end of the filter toolbar row. */
  toolbarActions?: ReactNode;
  /** Rendered between the filter toolbar and the table. */
  belowToolbar?: ReactNode;
}

const TaskListV2: React.FC<TaskListV2Props> = ({ mode = 'default', toolbarActions, belowToolbar }) => {
  const { project } = useAppSelector(state => state.projectReducer);
  const isGuest = project?.is_guest === true;

  return (
    <TaskListModeContext.Provider value={mode}>
      <div className={mode === 'backlog' ? undefined : 'tl-joined'}>
        <div className="flex-none" style={{ minHeight: mode === 'backlog' ? '54px' : undefined, flexShrink: 0 }}>
          <ImprovedTaskFilters
            position="list"
            mode={mode}
            extraActions={
              mode === 'default' ? (
                <>
                  <TaskListClipboardBar />
                  <SavedViewControls />
                  {toolbarActions}
                </>
              ) : (
                <>
                  <TaskListClipboardBar />
                  {toolbarActions}
                </>
              )
            }
          />
        </div>
        {belowToolbar}
        <TaskListV2Section isGuest={isGuest} />
      </div>
    </TaskListModeContext.Provider>
  );
};

export default TaskListV2;
