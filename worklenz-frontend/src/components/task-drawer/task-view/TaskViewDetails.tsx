import React, { useState } from 'react';
import { ConfigProvider } from '@/shared/antd-imports';
import { useAppSelector } from '@/hooks/useAppSelector';
import type { ITaskViewModel } from '@/types/tasks/task.types';
import { getDrawerSupportedCustomFields, hasDrawerSupportedCustomFields } from '@/utils/task-custom-columns';
import TaskDetailsForm from '../shared/info-tab/task-details-form';
import TaskDrawerCustomFields from '../shared/info-tab/details/task-drawer-custom-fields/task-drawer-custom-fields';

interface TaskViewDetailsProps {
  canCreateTask: boolean;
  isGuest: boolean;
}

/** The task's fields, above the tabs: the common ones in view, the rest (and custom fields) folded. */
export const TaskViewDetails: React.FC<TaskViewDetailsProps> = ({ canCreateTask, isGuest }) => {
  const taskFormViewModel = useAppSelector(state => state.taskDrawerReducer.taskFormViewModel);
  const projectId = useAppSelector(state => state.projectReducer.projectId);
  const [isCustomExpanded, setIsCustomExpanded] = useState(false);

  const customColumns = taskFormViewModel?.custom_columns || [];
  // Custom fields can be added from here too, so the section is there for anyone who may edit.
  const hasCustomFields = hasDrawerSupportedCustomFields(customColumns) || (!isGuest && canCreateTask);
  const customFieldNames = getDrawerSupportedCustomFields(customColumns)
    .map(column => column.name)
    .filter((name): name is string => !!name);

  return (
    <div className="task-view__details">
      {/* Values read as text until pointed at or clicked, not as a form of boxes. */}
      <ConfigProvider variant="borderless">
      <TaskDetailsForm
        taskFormViewModel={taskFormViewModel}
        canCreateTask={canCreateTask}
        isGuest={isGuest}
        moreFieldNames={customFieldNames}
        moreFields={
          hasCustomFields && (
            <div className="task-view__custom-fields">
              <TaskDrawerCustomFields
                customColumns={customColumns}
                projectId={projectId || null}
                task={(taskFormViewModel?.task as ITaskViewModel) || null}
                teamMembers={taskFormViewModel?.team_members || []}
                isGuest={isGuest}
                canCreateTask={canCreateTask}
                isExpanded={isCustomExpanded}
                onExpandedChange={setIsCustomExpanded}
              />
            </div>
          )
        }
      />
      </ConfigProvider>
    </div>
  );
};
