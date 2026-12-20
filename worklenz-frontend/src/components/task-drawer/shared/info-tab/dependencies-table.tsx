import { lineDirection } from '@/utils/text-direction';
import {
  Button,
  Col,
  Flex,
  Form,
  Popconfirm,
  Row,
  Select,
  Table,
  TableProps,
  Tag,
  Tooltip,
  Typography,
} from '@/shared/antd-imports';
import dayjs from 'dayjs';
import { Ban, Plus, X } from 'lucide-react';
import { StatusRing, type StatusRingState } from '@/pages/home/home-widgets/StatusRing';
import React, { useState, useEffect, useRef } from 'react';
import { DeleteOutlined, ExclamationCircleFilled } from '@/shared/antd-imports';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { updateTaskCounts } from '@/features/task-management/task-management.slice';
import { colors } from '@/styles/colors';
import { TFunction } from 'i18next';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { IDependencyType, ITaskDependency } from '@/types/tasks/task-dependency.types';
import { ITaskViewModel } from '@/types/tasks/task.types';
import { taskDependenciesApiService } from '@/api/tasks/task-dependencies.api.service';
import { tasksApiService } from '@/api/tasks/tasks.api.service';
import { roadmapApi } from '@/pages/projects/projectView/gantt/services/roadmap-api.service';
import './dependencies-table.css';

interface DependenciesTableProps {
  task: ITaskViewModel;
  t: TFunction;
  taskDependencies: ITaskDependency[];
  loadingTaskDependencies: boolean;
  refreshTaskDependencies: () => void;
  canCreateTask?: boolean;
  isGuest?: boolean;
  /** Task view: soft rows with the blocking task's status, owner and due date, instead of the table. */
  compact?: boolean;
}

const DependenciesTable = ({
  task,
  t,
  taskDependencies,
  loadingTaskDependencies,
  refreshTaskDependencies,
  canCreateTask = true,
  isGuest = false,
  compact = false,
}: DependenciesTableProps) => {
  const [hoverRow, setHoverRow] = useState<string | null>(null);
  const [isDependencyInputShow, setIsDependencyInputShow] = useState(false);
  const { projectId } = useAppSelector(state => state.projectReducer);
  const dispatch = useAppDispatch();
  const [taskList, setTaskList] = useState<{ label: string; value: string }[]>([]);
  const [loadingTaskList, setLoadingTaskList] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const latestSearchRequest = useRef(0);

  const invalidateRoadmapTasks = () => {
    if (!projectId) return;
    dispatch(roadmapApi.util.invalidateTags([{ type: 'RoadmapTasks', id: projectId }]));
  };

  const handleAddDependency = async (taskId: string) => {
    if (!task.id) return;

    try {
      const body: ITaskDependency = {
        dependency_type: IDependencyType.BLOCKED_BY,
        task_id: task.id,
        related_task_id: taskId,
      };
      const res = await taskDependenciesApiService.createTaskDependency(body);
      if (res.done) {
        refreshTaskDependencies();
        setIsDependencyInputShow(false);
        setTaskList([]);
        setSearchTerm('');
        invalidateRoadmapTasks();

        // Update Redux state with dependency status
        dispatch(
          updateTaskCounts({
            taskId: task.id,
            counts: {
              has_dependencies: true,
            },
          })
        );
      }
    } catch (error) {
      console.error('Error adding dependency:', error);
    }
  };

  const handleSearchTask = async (value: string) => {
    if (!task.id || !projectId) return;
    setSearchTerm(value);
    const requestId = ++latestSearchRequest.current;

    try {
      setLoadingTaskList(true);
      const res = await tasksApiService.searchTask(task.id, projectId, value);
      if (requestId === latestSearchRequest.current && res.done) {
        setTaskList(res.body);
      }
    } catch (error) {
      console.error('Error searching tasks:', error);
    } finally {
      if (requestId === latestSearchRequest.current) setLoadingTaskList(false);
    }
  };

  const handleDeleteDependency = async (dependencyId: string | undefined) => {
    if (!dependencyId) return;
    try {
      const res = await taskDependenciesApiService.deleteTaskDependency(dependencyId);
      if (res.done) {
        refreshTaskDependencies();
        invalidateRoadmapTasks();

        // Update Redux state with dependency status
        // Check if there are any remaining dependencies
        const remainingDependencies = taskDependencies.filter(dep => dep.id !== dependencyId);
        dispatch(
          updateTaskCounts({
            taskId: task.id,
            counts: {
              has_dependencies: remainingDependencies.length > 0,
            },
          })
        );
      }
    } catch (error) {
      console.error('Error deleting dependency:', error);
    }
  };

  const columns: TableProps<ITaskDependency>['columns'] = [
    {
      key: 'name',
      render: (record: ITaskDependency) => (
        <Flex align="center" gap={8}>
          <Typography.Text ellipsis={{ tooltip: decodeHtmlEntities(record.task_name) }} {...lineDirection(record.task_name)}>
            {decodeHtmlEntities(record.task_name)}
          </Typography.Text>
          <Tag>{record.task_key}</Tag>
        </Flex>
      ),
    },
    {
      key: 'blockedBy',
      render: record => (
        <Tag>
          {t('taskInfoTab.dependencies.blockedBy', { defaultValue: 'Blocked By' })}
        </Tag>
      ),
    },
    {
      key: 'actionBtns',
      width: 60,
      render: (record: ITaskDependency) => (
        <div className="dependency-actions">
          <Popconfirm
            title={t('taskInfoTab.dependencies.confirmDeleteDependency')}
            icon={<ExclamationCircleFilled style={{ color: colors.vibrantOrange }} />}
            onConfirm={() => !isGuest && canCreateTask && handleDeleteDependency(record.id)}
            disabled={isGuest || !canCreateTask}
          >
            <Button
              shape="default"
              icon={<DeleteOutlined />}
              size="small"
              danger
              disabled={isGuest || !canCreateTask}
            />
          </Popconfirm>
        </div>
      ),
    },
  ];

  if (compact) {
    const canEdit = !isGuest && canCreateTask;
    const dueText = (value?: string | null) => {
      if (!value) return null;
      const due = dayjs(value.slice(0, 10), 'YYYY-MM-DD');
      const days = due.diff(dayjs().startOf('day'), 'day');
      if (days === 0) return t('taskInfoTab.dependencies.dueToday', { defaultValue: 'due today' });
      if (days === 1) return t('taskInfoTab.dependencies.dueTomorrow', { defaultValue: 'due tomorrow' });
      return t('taskInfoTab.dependencies.dueOn', {
        defaultValue: 'due {{date}}',
        date: new Intl.DateTimeFormat(dayjs.locale(), {
          month: 'short',
          day: 'numeric',
          year: due.year() === dayjs().year() ? undefined : 'numeric',
        }).format(due.toDate()),
      });
    };

    return (
      <div className="dependency-list">
        {taskDependencies.map(dependency => {
          const ring: StatusRingState = dependency.status_category?.is_done
            ? 'done'
            : dependency.status_category?.is_doing
              ? 'doing'
              : 'todo';
          const meta = [dependency.assignee_name, ring === 'done' ? null : dueText(dependency.end_date)]
            .filter(Boolean)
            .join(' · ');
          const name = decodeHtmlEntities(dependency.task_name);
          return (
            <div key={dependency.id} className={`dependency-row${ring === 'done' ? ' is-resolved' : ''}`}>
              <span className="dependency-row__badge">
                <Ban size={13} aria-hidden />
                {t('taskInfoTab.dependencies.blockedBy', { defaultValue: 'Blocked By' })}
              </span>
              <Tooltip title={dependency.status_name}>
                <span className={`dependency-row__ring is-${ring}`}>
                  <StatusRing state={ring} size={16} />
                </span>
              </Tooltip>
              <span className="dependency-row__name" title={name}>
                {name}
              </span>
              {dependency.task_key && <span className="dependency-row__key">{dependency.task_key}</span>}
              {meta && <span className="dependency-row__meta">{meta}</span>}
              {canEdit && (
                <Popconfirm
                  title={t('taskInfoTab.dependencies.confirmDeleteDependency')}
                  icon={<ExclamationCircleFilled style={{ color: colors.vibrantOrange }} />}
                  onConfirm={() => handleDeleteDependency(dependency.id)}
                >
                  <button
                    type="button"
                    className="dependency-row__remove"
                    aria-label={t('taskInfoTab.dependencies.remove', { defaultValue: 'Remove dependency' })}
                  >
                    <X size={14} aria-hidden />
                  </button>
                </Popconfirm>
              )}
            </div>
          );
        })}

        {isDependencyInputShow && canEdit ? (
          <div className="dependency-add is-searching">
            <span className="dependency-row__badge">
              <Ban size={13} aria-hidden />
              {t('taskInfoTab.dependencies.blockedBy', { defaultValue: 'Blocked By' })}
            </span>
            <Select
              autoFocus
              defaultOpen
              variant="borderless"
              placeholder={t('taskInfoTab.dependencies.searchTask', { defaultValue: 'Search task' })}
              showSearch
              searchValue={searchTerm}
              onSearch={handleSearchTask}
              onOpenChange={isOpen => {
                if (isOpen) void handleSearchTask(searchTerm);
              }}
              options={taskList}
              loading={loadingTaskList}
              onSelect={handleAddDependency}
              className="dependency-add__search"
              popupClassName="dependency-search-select-dropdown"
              filterOption={false}
              notFoundContent={
                <Typography.Text type="secondary">
                  {t('taskInfoTab.dependencies.noTasksFound', { defaultValue: 'No tasks found' })}
                </Typography.Text>
              }
            />
            <button
              type="button"
              className="dependency-row__remove is-visible"
              aria-label={t('taskInfoTab.dependencies.cancel', { defaultValue: 'Cancel' })}
              onClick={() => {
                setIsDependencyInputShow(false);
                setTaskList([]);
                setSearchTerm('');
              }}
            >
              <X size={14} aria-hidden />
            </button>
          </div>
        ) : !isGuest ? (
          <button
            type="button"
            className="dependency-add"
            disabled={!canCreateTask}
            onClick={() => canCreateTask && setIsDependencyInputShow(true)}
          >
            <Plus size={15} aria-hidden />
            {t('taskInfoTab.dependencies.addDependencyRow', { defaultValue: 'Add dependency' })}
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <Flex vertical gap={12}>
      {taskDependencies.length > 0 && (
        <Table
          className="custom-two-colors-row-table"
          showHeader={false}
          dataSource={taskDependencies}
          columns={columns}
          rowKey="id"
          pagination={false}
          loading={loadingTaskDependencies}
        />
      )}

      {isDependencyInputShow && !isGuest ? (
        <Form layout="inline">
          <Row gutter={8} style={{ width: '100%' }}>
            <Col span={14}>
              <Form.Item name="taskName" style={{ marginBottom: 0 }}>
                <Select
                  placeholder={t('taskInfoTab.dependencies.searchTask', { defaultValue: 'Search task' })}
                  size="small"
                  showSearch
                  searchValue={searchTerm}
                  onSearch={handleSearchTask}
                  onOpenChange={isOpen => {
                    if (isOpen) void handleSearchTask(searchTerm);
                  }}
                  options={taskList}
                  loading={loadingTaskList}
                  onSelect={handleAddDependency}
                  className="dependency-search-select"
                  popupClassName="dependency-search-select-dropdown"
                  filterOption={false}
                  notFoundContent={
                    <Typography.Text type="secondary">
                      {t('taskInfoTab.dependencies.noTasksFound', { defaultValue: 'No tasks found' })}
                    </Typography.Text>
                  }
                />
              </Form.Item>
            </Col>

            <Col span={6}>
              <Form.Item name="blockedBy" style={{ marginBottom: 0 }}>
                <Typography.Text type="secondary">
                  {t('taskInfoTab.dependencies.blockedBy', { defaultValue: 'Blocked By' })}
                </Typography.Text>
              </Form.Item>
            </Col>

            <Col span={4}>
              <Button
                icon={<DeleteOutlined />}
                size="small"
                onClick={() => {
                  setIsDependencyInputShow(false);
                  setTaskList([]);
                  setSearchTerm('');
                }}
              />
            </Col>
          </Row>
        </Form>
      ) : !isGuest ? (
        <Button
          type="text"
          style={{
            width: 'fit-content',
            color: canCreateTask ? colors.skyBlue : undefined,
            padding: 0,
            opacity: !canCreateTask ? 0.4 : 1,
            cursor: !canCreateTask ? 'not-allowed' : 'pointer',
          }}
          disabled={!canCreateTask}
          onClick={() => canCreateTask && setIsDependencyInputShow(true)}
        >
          {t('taskInfoTab.dependencies.addDependency')}
        </Button>
      ) : null}
    </Flex>
  );
};

export default DependenciesTable;
