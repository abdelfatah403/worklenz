import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { ConfigProvider, Flex, Form, Typography } from '@/shared/antd-imports';
import { useTranslation } from 'react-i18next';
import { ITaskFormViewModel, ITaskViewModel } from '@/types/tasks/task.types';

import NotifyMemberSelector from './notify-member-selector';
import TaskDrawerPhaseSelector from './details/task-drawer-phase-selector/task-drawer-phase-selector';
import TaskDrawerKey from './details/task-drawer-key/task-drawer-key';
import TaskDrawerLabels from './details/task-drawer-labels/task-drawer-labels';
import TaskDrawerAssigneeSelector from './details/task-drawer-assignee-selector/task-drawer-assignee-selector';
import Avatars from '@/components/avatars/avatars';
import TaskDrawerEstimation from './details/task-drawer-estimation/task-drawer-estimation';
import TaskDrawerStoryPoints from './details/task-drawer-story-points/task-drawer-story-points';
import TaskDrawerBillable from './details/task-drawer-billable/task-drawer-billable';
import TaskDrawerProgress from './details/task-drawer-progress/task-drawer-progress';
import { useAppSelector } from '@/hooks/useAppSelector';
import { isSoftwareProjectType } from '@/lib/project/software-project';
import logger from '@/utils/errorLogger';
import TaskDrawerRecurringConfig from './details/task-drawer-recurring-config/task-drawer-recurring-config';
import { InlineMember } from '@/types/teamMembers/inlineMember.types';
import TaskDrawerEpicSelector from './details/task-drawer-epic-selector/task-drawer-epic-selector';
import TaskDrawerReleaseSelector from './details/task-drawer-release-selector/task-drawer-release-selector';
import TaskDrawerBlocked from './details/task-drawer-blocked/task-drawer-blocked';
import { useTaskDrawerStatuses } from '@/hooks/useTaskDrawerStatuses';
import useTaskFieldPermissions from '@/hooks/useTaskFieldPermissions';
import { FieldLock } from '@/components/task-approval/FieldLock';
import { TaskApprovalControl } from '@/components/task-approval/TaskApprovalControl';
import { TaskReportersPicker } from '@/components/task-reporters/TaskReportersPicker';

const FORM_INITIAL_VALUES = {
  priority: 'medium',
  hours: 0,
  minutes: 0,
  billable: false,
  progress_value: null,
  weight: null,
  dueTime: null,
};

interface TaskDetailsFormProps {
  taskFormViewModel?: ITaskFormViewModel | null;
  canCreateTask?: boolean;
  isGuest?: boolean;
  /** Shown with the less used fields, behind "more fields" (the task view puts custom fields here). */
  moreFields?: ReactNode;
  /** The names of what `moreFields` holds, listed on the "more fields" button. */
  moreFieldNames?: string[];
}

// Custom wrapper that enforces stricter rules for displaying progress input
interface ConditionalProgressInputProps {
  task: ITaskViewModel;
  form: any; // Using any for the form as the exact type may be complex
}

const ConditionalProgressInput = ({ task, form }: ConditionalProgressInputProps) => {
  const { project } = useAppSelector(state => state.projectReducer);
  const hasSubTasks = task?.sub_tasks_count > 0;
  const isSubTask = !!task?.parent_task_id;

  // STRICT RULE: Never show progress input for parent tasks with subtasks
  // This is the most important check and must be done first
  if (hasSubTasks) {
    logger.debug(`Task ${task.id} has ${task.sub_tasks_count} subtasks. Hiding progress input.`);
    return null;
  }

  // Only for tasks without subtasks, determine which input to show based on project mode
  if (project?.use_time_progress) {
    // In time-based mode, show progress input ONLY for tasks without subtasks
    return (
      <TaskDrawerProgress task={{ ...task, sub_tasks_count: hasSubTasks ? 1 : 0 }} form={form} />
    );
  } else if (project?.use_manual_progress) {
    // In manual mode, show progress input ONLY for tasks without subtasks
    return (
      <TaskDrawerProgress task={{ ...task, sub_tasks_count: hasSubTasks ? 1 : 0 }} form={form} />
    );
  } else if (project?.use_weighted_progress && isSubTask) {
    // In weighted mode, show weight input for subtasks
    return (
      <TaskDrawerProgress task={{ ...task, sub_tasks_count: hasSubTasks ? 1 : 0 }} form={form} />
    );
  }

  return null;
};

/** How much of the estimate is used up, beside it. */
const EstimateProgress = ({ task }: { task: ITaskViewModel }) => {
  const { t } = useTranslation('task-drawer/task-drawer');
  const estimate = ((task.total_hours || 0) * 60 + (task.total_minutes || 0)) * 60;
  const logged = task.logged_seconds || 0;
  // Only worth showing once time has been logged against it.
  if (!logged) return null;
  const minutes = Math.floor(logged / 60);
  const text = minutes >= 60 ? `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ''}` : `${minutes}m`;
  return (
    <span className="task-view__estimate-progress">
      <span>· {t('taskView.logged', { defaultValue: '{{logged}} logged', logged: text })}</span>
      {estimate > 0 && (
        <span className="task-view__bar" aria-hidden>
          <i style={{ width: `${Math.min(100, (logged / estimate) * 100)}%` }} className={logged > estimate ? 'is-over' : undefined} />
        </span>
      )}
    </span>
  );
};

const TaskDetailsForm = ({
  taskFormViewModel = null,
  canCreateTask = true,
  isGuest = false,
  moreFields,
  moreFieldNames = [],
}: TaskDetailsFormProps) => {
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const { t } = useTranslation('task-drawer/task-drawer');
  const [form] = Form.useForm();
  const { project } = useAppSelector(state => state.projectReducer);
  const isSoftwareProject = isSoftwareProjectType(project?.project_type);
  const statuses = useTaskDrawerStatuses();
  // Use ref to track the current task ID to prevent unnecessary form resets
  const previousTaskIdRef = useRef<string | null>(null);

  // Guests cannot edit tasks - disable all fields
  const isReadOnly = isGuest || !canCreateTask;
  // Members cannot change dates, assignees, labels, phase or priority (server-enforced).
  const taskFieldPermissions = useTaskFieldPermissions();
  const isFieldLocked = !taskFieldPermissions.canEditRestrictedFields;
  const { t: tPermissions } = useTranslation('task-permissions');

  const assigneeMembers =
    taskFormViewModel?.task?.assignee_names ||
    (taskFormViewModel?.task?.names as unknown as InlineMember[]) ||
    [];
  const hasAssignees = assigneeMembers.length > 0;

  const assigneeField = (
    <FieldLock isLocked={isFieldLocked}>
    <Form.Item
      name="assignees"
      label={
        isSoftwareProject
          ? t('taskInfoTab.details.assignee', { defaultValue: 'Assignee' })
          : t('taskInfoTab.details.assignees', { defaultValue: 'Assignees' })
      }
    >
      <Flex gap={4} align="center">
        <Avatars members={assigneeMembers} />
        {isSoftwareProject && !hasAssignees && (
          <Typography.Text type="secondary">
            {t('taskInfoTab.details.unassigned', { defaultValue: 'Unassigned' })}
          </Typography.Text>
        )}
        {!isGuest && !isFieldLocked && (
          <TaskDrawerAssigneeSelector task={(taskFormViewModel?.task as ITaskViewModel) || null} />
        )}
      </Flex>
    </Form.Item>
    </FieldLock>
  );

  const reportersField = taskFormViewModel?.task?.id && (
    <FieldLock isLocked={isFieldLocked}>
      <Form.Item label={t('taskInfoTab.details.reporters', { defaultValue: 'Reporters' })}>
        <TaskReportersPicker
          taskId={taskFormViewModel.task.id}
          reporters={taskFormViewModel.task.reporters || []}
          disabled={isReadOnly || isFieldLocked}
        />
      </Form.Item>
    </FieldLock>
  );

  useEffect(() => {
    if (!taskFormViewModel) {
      form.resetFields();
      previousTaskIdRef.current = null;
      return;
    }

    const { task } = taskFormViewModel;
    const currentTaskId = task?.id;

    // Only reset form fields when the task ID changes (different task loaded)
    // This prevents form resets when individual fields are updated via socket
    if (currentTaskId && currentTaskId !== previousTaskIdRef.current) {
      form.setFieldsValue({
        taskId: task?.id,
        phase: task?.phase_id,
        assignees: task?.assignees,
        dueDate: task?.end_date ?? null,
        dueTime: task?.due_time || null,
        hours: task?.total_hours || 0,
        minutes: task?.total_minutes || 0,
        priority: task?.priority_id || 'medium',
        labels: task?.labels || [],
        billable: task?.billable || false,
        notify: [],
        progress_value: task?.progress_value || null,
        weight: task?.weight || null,
      });

      // Update the ref to track the current task
      previousTaskIdRef.current = currentTaskId;
    }
  }, [taskFormViewModel?.task?.id, form]);

  const priorityMenuItems = taskFormViewModel?.priorities?.map(priority => ({
    key: priority.id,
    value: priority.id,
    label: priority.name,
  }));

  const handleSubmit = async () => {
    try {
      const values = await form.validateFields();
      console.log('task details form values', values);
    } catch (error) {
      console.error('Form validation failed:', error);
    }
  };

  const task = taskFormViewModel?.task as ITaskViewModel | undefined;

  const phaseField = task && (
    <FieldLock isLocked={isFieldLocked}>
      <TaskDrawerPhaseSelector phases={taskFormViewModel?.phases || []} task={task} />
    </FieldLock>
  );

  // Approvals are per parent task; the field is shown while the organization requires one before Done.
  const approvalField = task?.id && !task.parent_task_id && taskFieldPermissions.requireApprovalBeforeDone && (
    <Form.Item label={tPermissions('approval.label', { defaultValue: 'Approval' })}>
      <TaskApprovalControl
        taskId={task.id}
        approvalState={task.approval_state}
        isDone={statuses.some(status => status.id === task.status_id && status.is_done === true)}
        disabled={isGuest}
      />
    </Form.Item>
  );

  // Software issues: their own fields, in the task view's rows. Status and priority are in the
  // row of buttons under the name.
  if (isSoftwareProject) {
    return (
      <ConfigProvider theme={{ components: { Form: { itemMarginBottom: 2 } } }}>
        <Form
          form={form}
          className="task-view__form task-view__form--software"
          layout="horizontal"
          labelAlign="left"
          labelCol={{ flex: '132px' }}
          wrapperCol={{ flex: 1 }}
          colon={false}
          initialValues={FORM_INITIAL_VALUES}
          onFinish={handleSubmit}
          disabled={isReadOnly}
        >
          {assigneeField}
          {reportersField}
          {phaseField}
          {task && <TaskDrawerEpicSelector task={task} disabled={isReadOnly} />}
          {task && <TaskDrawerReleaseSelector task={task} disabled={isReadOnly} />}
          {task && <TaskDrawerStoryPoints task={task} disabled={isReadOnly} />}
          {task && <TaskDrawerBlocked task={task} disabled={isReadOnly} />}
          {approvalField}
        </Form>
      </ConfigProvider>
    );
  }

  // The fields most tasks use are always in view; the rest wait behind "more fields", which says
  // what is there so nothing is hidden by surprise.
  const moreNames = [
    t('taskInfoTab.details.task-key', { defaultValue: 'Task Key' }),
    t('taskInfoTab.details.billable', { defaultValue: 'Billable' }),
    t('taskInfoTab.details.recurring', { defaultValue: 'Recurring' }),
    t('taskInfoTab.details.notify', { defaultValue: 'Notify' }),
    ...moreFieldNames,
  ];

  return (
    <ConfigProvider
      theme={{
        components: {
          Form: { itemMarginBottom: 2 },
        },
      }}
    >
      <Form
        form={form}
        className="task-view__form"
        layout="horizontal"
        labelAlign="left"
        labelCol={{ flex: '132px' }}
        wrapperCol={{ flex: 1 }}
        colon={false}
        initialValues={FORM_INITIAL_VALUES}
        onFinish={handleSubmit}
        disabled={isReadOnly}
      >
        {assigneeField}
        {reportersField}
        {task && (
          <FieldLock isLocked={isFieldLocked}>
            <TaskDrawerLabels task={task} t={t} isGuest={isGuest || isFieldLocked} />
          </FieldLock>
        )}
        {phaseField}
        {task && (
          <TaskDrawerEstimation
            t={t}
            task={task}
            form={form}
            disabled={isReadOnly}
            variant="text"
            after={<EstimateProgress task={task} />}
          />
        )}
        {task && <ConditionalProgressInput task={task} form={form} />}
        {approvalField}

        <button
          type="button"
          className="task-view__more"
          aria-expanded={isMoreOpen}
          onClick={() => setIsMoreOpen(!isMoreOpen)}
        >
          <ChevronDown size={15} aria-hidden />
          <b>
            {isMoreOpen
              ? t('taskInfoTab.details.fewerFields', { defaultValue: 'Fewer fields' })
              : t('taskInfoTab.details.moreFields', { defaultValue: '{{count}} more fields', count: moreNames.length })}
          </b>
          {!isMoreOpen && <span>{moreNames.join(', ')}</span>}
        </button>

        {/* Kept mounted while folded, so the fields keep their state. */}
        <div className="task-view__more-fields" hidden={!isMoreOpen}>
          <TaskDrawerKey
            taskKey={taskFormViewModel?.task?.task_key || 'NEW-TASK'}
            label={t('taskInfoTab.details.task-key', { defaultValue: 'Task Key' })}
          />
          <Form.Item name="billable" label={t('taskInfoTab.details.billable', { defaultValue: 'Billable' })}>
            {task && <TaskDrawerBillable task={task} disabled={isReadOnly} />}
          </Form.Item>
          <Form.Item name="recurring" label={t('taskInfoTab.details.recurring', { defaultValue: 'Recurring' })}>
            {task && <TaskDrawerRecurringConfig task={task} disabled={isReadOnly} />}
          </Form.Item>
          <Form.Item name="notify" label={t('taskInfoTab.details.notify', { defaultValue: 'Notify' })}>
            {task && <NotifyMemberSelector task={task} t={t} disabled={isReadOnly} />}
          </Form.Item>
          {moreFields}
        </div>
      </Form>
    </ConfigProvider>
  );
};

export default TaskDetailsForm;
