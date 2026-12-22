import React, { useState, useCallback, memo, useRef, useEffect, useMemo } from 'react';
import { Dropdown, Input } from '@/shared/antd-imports';
import { PlusOutlined } from '@/shared/antd-imports';
import { ArrowsAltOutlined, DownOutlined } from '@/shared/antd-imports';
import { useTranslation } from 'react-i18next';
import useCreateTaskInGroup from '@/hooks/useCreateTaskInGroup';
import { useAppSelector } from '@/hooks/useAppSelector';
import { isSoftwareProjectType } from '@/lib/project/software-project';
import { IssueTypeBadge, getIssueTypeLabel } from '@/components/projects/software/issue-type-badge';
import { IssueType } from '@/types/project/softwareIssue.types';
import { useTaskListMode } from '@/features/task-management/task-list-mode-context';

interface AddTaskRowProps {
  groupId: string;
  groupType: string;
  groupValue: string;
  projectId: string;
  visibleColumns: Array<{
    id: string;
    width: string;
    isSticky?: boolean;
  }>;
  rowId: string; // Unique identifier for this add task row
  autoFocus?: boolean; // Whether this row should auto-focus on mount
  isActive?: boolean;
  onActivate?: () => void;
  onDeactivate?: () => void;
  onTaskCreated?: (
    task: any,
    options?: { openDrawer: boolean; insertAfterTaskId?: string | null }
  ) => void;
  isInsertMode?: boolean;
  insertAfterTaskId?: string | null;
}

const AddTaskRow: React.FC<AddTaskRowProps> = memo(
  ({
    groupId,
    groupType,
    groupValue,
    projectId,
    visibleColumns,
    rowId,
    autoFocus = false,
    isActive = false,
    onActivate,
    onDeactivate,
    onTaskCreated,
    isInsertMode = false,
    insertAfterTaskId = null,
  }) => {
    const listMode = useTaskListMode();
    const projectType = useAppSelector(state => state.projectReducer.project?.project_type);
    const isSoftwareProject = isSoftwareProjectType(projectType);
    const isBacklogWorkItemRow = isSoftwareProject && listMode === 'backlog' && !isInsertMode;
    const [isAdding, setIsAdding] = useState(autoFocus || isActive);
    const [taskName, setTaskName] = useState('');
    const [issueType, setIssueType] = useState<IssueType>('task');
    const { createTask, creatingTask } = useCreateTaskInGroup();
    const inputRef = useRef<any>(null);
    const { t } = useTranslation('task-list-table');
    const { t: tProjectView } = useTranslation('project-view');
    const issueTypeMenuItems = useMemo(
      () =>
        ISSUE_TYPES.map(type => ({
          key: type,
          label: (
            <span className="flex items-center gap-2">
              <IssueTypeBadge type={type} showTooltip={false} />
              {getIssueTypeLabel(type, tProjectView)}
            </span>
          ),
        })),
      [tProjectView]
    );
    const addTaskLabel = isBacklogWorkItemRow
      ? t('createWorkItemText', { defaultValue: 'Create work item' })
      : isSoftwareProject
        ? t('createIssueText', { defaultValue: 'Create work item' })
        : t('addTaskText', { defaultValue: 'Add Task' });
    const insertTaskLabel = isSoftwareProject
      ? t('insertIssueText', { defaultValue: 'Insert Issue' })
      : t('insertTaskText', { defaultValue: 'Insert Task' });
    const addTaskPlaceholder = isSoftwareProject
      ? t('createIssueInputPlaceholder', {
          defaultValue: 'Type issue title and press Enter to save',
        })
      : t('addTaskInputPlaceholder', {
          defaultValue: 'Type task name and press Enter to save',
        });

    // Auto-focus when autoFocus prop is true
    useEffect(() => {
      if (autoFocus && inputRef.current) {
        setIsAdding(true);
        setTimeout(() => {
          inputRef.current?.focus();
        }, 100);
      }
    }, [autoFocus]);

    useEffect(() => {
      if (isActive) {
        setIsAdding(true);
        setTimeout(() => {
          inputRef.current?.focus();
        }, 50);
      }
    }, [isActive]);

    const handleAddTask = useCallback(
      (openDrawer: boolean = false) => {
        const name =
          taskName.trim() ||
          (openDrawer ? t('untitledTaskName', { defaultValue: 'Untitled Task' }) : '');
        createTask({
          name,
          projectId,
          groupType,
          groupValue,
          issueType: isSoftwareProject ? issueType : undefined,
          onCreated: task => {
            setTaskName('');
            onTaskCreated?.(task, { openDrawer, insertAfterTaskId: insertAfterTaskId || null });
          },
          // Keep the input focused and ready for the next task
          onSettled: () => {
            setTimeout(() => {
              inputRef.current?.focus();
            }, 100);
          },
        });
      },
      [
        createTask,
        taskName,
        projectId,
        groupType,
        groupValue,
        onTaskCreated,
        insertAfterTaskId,
        t,
        isSoftwareProject,
        issueType,
      ]
    );

    const handleCancel = useCallback(() => {
      setTaskName('');
      setIssueType('task');
      setIsAdding(false);
      onDeactivate?.();
    }, [onDeactivate]);

    const handleBlur = useCallback(() => {
      if (taskName.trim() !== '') {
        // Save the task on blur, then keep the row open for the next task
        handleAddTask(false);
      } else {
        handleCancel();
      }
    }, [taskName, handleAddTask, handleCancel]);

    const handleKeyDown = useCallback(
      (e: React.KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          if (taskName.trim() !== '') {
            setTaskName('');
            return;
          }
          handleCancel();
        } else if (e.key === 'Enter') {
          e.preventDefault();
          // Handle both plain Enter and Shift+Enter here (rather than also
          // relying on Input's onPressEnter) so a single keypress can't
          // trigger handleAddTask twice.
          handleAddTask(e.shiftKey);
        }
      },
      [handleCancel, taskName, handleAddTask]
    );

    const renderColumn = useCallback(
      (columnId: string, width: string, index: number, isSticky?: boolean) => {
        // Calculate left position for sticky columns
        let leftPosition = 0; // Start at 0 to cover the row's left padding
        if (isSticky) {
          for (let i = 0; i < index; i++) {
            const prevColumn = visibleColumns[i];
            leftPosition += parseInt(prevColumn.width.replace('px', ''));
          }
        }

        const baseStyle = {
          width,
          ...(isSticky && {
            position: 'sticky' as const,
            left: leftPosition,
            zIndex: 10,
            backgroundColor: 'inherit',
            height: '100%', // Fill the row height
            display: 'flex', // Use flex to contain child
            alignItems: 'center', // Center content vertically
          }),
        };

        switch (columnId) {
          case 'dragHandle':
            return (
              <div className="border-r border-gray-200 dark:border-gray-700 pl-1" style={baseStyle} />
            );
          case 'checkbox':
          case 'taskKey':
          case 'description':
            return (
              <div className="border-r border-gray-200 dark:border-gray-700" style={baseStyle} />
            );
          case 'labels':
            const labelsStyle = {
              ...baseStyle,
              ...(width === 'auto' ? { minWidth: '200px', flexGrow: 1 } : {}),
            };
            return (
              <div className="border-r border-gray-200 dark:border-gray-700" style={labelsStyle} />
            );
          case 'title':
            return (
              <div className="flex items-center h-full" style={baseStyle}>
                <div className="flex items-center w-full h-full">
                  <div className="w-1 mr-1" />

                  {!isAdding ? (
                    <button
                      data-add-task-group={groupId}
                      onClick={() => {
                        onActivate?.();
                        setIsAdding(true);
                      }}
                      className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 transition-colors h-full w-full px-2"
                    >
                      <PlusOutlined className="text-xs" />
                      {isInsertMode ? insertTaskLabel : addTaskLabel}
                    </button>
                  ) : (
                    <div className="flex items-center w-full h-full gap-1 pr-1">
                      {isSoftwareProject && (
                        <Dropdown
                          trigger={['click']}
                          disabled={creatingTask}
                          menu={{
                            items: issueTypeMenuItems,
                            selectable: true,
                            selectedKeys: [issueType],
                            onClick: ({ key }) => {
                              setIssueType(key as IssueType);
                              inputRef.current?.focus();
                            },
                          }}
                          dropdownRender={menu => (
                            // Keep focus in the title input so picking a type doesn't trigger blur-save/cancel
                            <div onMouseDown={e => e.preventDefault()}>{menu}</div>
                          )}
                        >
                          <button
                            type="button"
                            onMouseDown={e => e.preventDefault()}
                            className="h-7 shrink-0 flex items-center gap-1 px-1 rounded hover:bg-gray-100 dark:hover:bg-gray-700 text-gray-500 dark:text-gray-400"
                            title={tProjectView('createIssueType', { defaultValue: 'Type' })}
                            aria-label={tProjectView('createIssueType', { defaultValue: 'Type' })}
                          >
                            <IssueTypeBadge type={issueType} showTooltip={false} />
                            <DownOutlined className="text-[10px]" />
                          </button>
                        </Dropdown>
                      )}
                      <Input
                        ref={inputRef}
                        value={taskName}
                        onChange={e => {
                          let newValue = e.target.value;
                          // Block typing beyond 250 characters
                          if (newValue.length > 250) {
                            newValue = newValue.substring(0, 250);
                          }
                          setTaskName(newValue);
                        }}
                        maxLength={250}
                        onBlur={handleBlur}
                        onKeyDown={handleKeyDown}
                        placeholder={addTaskPlaceholder}
                        className="w-full h-full border-none shadow-none bg-transparent"
                        style={{
                          height: '100%',
                          minHeight: '32px',
                          padding: '4px 8px',
                          fontSize: '14px',
                        }}
                        disabled={creatingTask}
                        autoFocus
                      />
                      <button
                        type="button"
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => handleAddTask(true)}
                        disabled={creatingTask}
                        className="h-7 w-7 shrink-0 rounded border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:text-blue-600 dark:hover:text-blue-400 hover:border-blue-300 dark:hover:border-blue-500 transition-colors flex items-center justify-center disabled:opacity-50 disabled:cursor-not-allowed"
                        title={t('openTask', { defaultValue: 'Open task' })}
                        aria-label={t('openTask', { defaultValue: 'Open task' })}
                      >
                        <ArrowsAltOutlined className="text-xs" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          default:
            return (
              <div className="border-r border-gray-200 dark:border-gray-700" style={baseStyle} />
            );
        }
      },
      [
        isAdding,
        taskName,
        creatingTask,
        handleAddTask,
        handleCancel,
        handleBlur,
        handleKeyDown,
        t,
        visibleColumns,
        onActivate,
        isInsertMode,
        isSoftwareProject,
        issueType,
        issueTypeMenuItems,
        tProjectView,
      ]
    );

    return (
      <div className="flex items-center min-w-max px-1 py-0.5 hover:bg-gray-50 dark:hover:bg-gray-800 min-h-[36px]">
        {visibleColumns.map((column, index) => (
          <React.Fragment key={column.id}>
            {renderColumn(column.id, column.width, index, column.isSticky)}
          </React.Fragment>
        ))}
      </div>
    );
  }
);

const ISSUE_TYPES: IssueType[] = ['task', 'story', 'bug'];

AddTaskRow.displayName = 'AddTaskRow';

export default AddTaskRow;
