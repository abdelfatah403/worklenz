import { lineDirection, textDirection } from '@/utils/text-direction';
import { useEffect, useMemo, useRef, useState } from 'react';
import dayjs, { type Dayjs } from 'dayjs';
import { ArrowRight, CornerDownLeft, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Empty, Input, message, Modal, notification, Spin, Switch, theme } from '@/shared/antd-imports';
import type { InputRef } from 'antd';
import InviteProjectMembers from '@/components/common/invite-project-members/InviteProjectMembers';
import { toggleProjectMemberDrawer } from '@/features/projects/singleProject/members/projectMembersSlice';
import { toggleInviteMemberDrawer, setInviteMemberPrefillEmail } from '@/features/settings/member/memberSlice';
import { CreateProjectModal } from '@/components/projects/create-project-modal/create-project-modal';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAuthService } from '@/hooks/useAuth';
import { useSocket } from '@/socket/socketContext';
import { SocketEvents } from '@/shared/socket-events';
import homePageApi, { useGetProjectsByTeamQuery } from '@/api/home-page/home-page.api.service';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { tasksApiService } from '@/api/tasks/tasks.api.service';
import { IProject } from '@/types/project/project.types';
import { IMyTask } from '@/types/home/my-tasks.types';
import { ITask } from '@/types/tasks/task.types';
import { ITaskAssigneesUpdateResponse } from '@/types/tasks/task-assignee-update-response';
import { ITeamMemberViewModel } from '@/types/teamMembers/teamMembersGetResponse.types';
import { fetchPriorities } from '@/features/taskAttributes/taskPrioritySlice';
import { getTeamMembers } from '@/features/team-members/team-members.slice';
import { decodeHtmlEntities } from '@/utils/html-entities';
import {
  DeadlinePill,
  PeoplePill,
  PriorityPill,
  ProjectPill,
  type AddTaskPerson,
  type AddTaskPriority,
  type AddTaskProject,
} from './add-task/AddTaskPills';
import './add-task/add-task.css';

interface HomeAddTaskModalProps {
  open: boolean;
  /** The deadline to start with; today when null. */
  defaultDate: Dayjs | null;
  defaultProjectId?: string;
  /** The name to start with (Todo List's "Make it a task"). */
  defaultName?: string;
  onClose: () => void;
  /** Fired with each task created or assigned, once its people are set. */
  onTaskCreated?: (task: IMyTask) => void;
}

type CreateMode = 'new' | 'unassigned';

const MEDIUM = 'medium';

/**
 * Adds a task: its name first, then a row of small buttons for what else it needs, each already
 * filled in (deadline and priority, and the project when the window is opened from one). The
 * project and people are otherwise left for the user to pick. "Create more" keeps the window open for the
 * next one. An existing unassigned task can be given a deadline and people instead.
 */
const HomeAddTaskModal = ({ open, defaultDate, defaultProjectId, defaultName, onClose, onTaskCreated }: HomeAddTaskModalProps) => {
  const { t } = useTranslation('home');
  const { token } = theme.useToken();
  const dispatch = useAppDispatch();
  const currentSession = useAuthService().getCurrentSession();
  const meId = currentSession?.team_member_id;
  const { socket } = useSocket();
  const nameRef = useRef<InputRef>(null);

  const [mode, setMode] = useState<CreateMode>('new');
  const [name, setName] = useState('');
  const [projectId, setProjectId] = useState<string>();
  const [deadline, setDeadline] = useState<Dayjs | null>(dayjs());
  const [priorityId, setPriorityId] = useState<string>();
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [createMore, setCreateMore] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [createProjectOpen, setCreateProjectOpen] = useState(false);
  const [invitePrefill, setInvitePrefill] = useState('');

  const [taskSearch, setTaskSearch] = useState('');
  const [chosenUnassigned, setChosenUnassigned] = useState<ITask | null>(null);
  const [unassignedTasks, setUnassignedTasks] = useState<ITask[]>([]);
  const [unassignedLoading, setUnassignedLoading] = useState(false);

  const { data: projectListData } = useGetProjectsByTeamQuery();
  const { priorities } = useAppSelector(state => state.priorityReducer);
  const { teamMembers } = useAppSelector(state => state.teamMembersReducer);

  const projects = useMemo<AddTaskProject[]>(
    () =>
      (projectListData?.body || []).map((project: IProject) => ({
        id: project.id || '',
        name: decodeHtmlEntities(project.name),
        color: project.color_code,
      })),
    [projectListData]
  );
  const projectName = projects.find(project => project.id === projectId)?.name || '';

  const priorityOptions = useMemo<AddTaskPriority[]>(
    () =>
      priorities.map(priority => ({
        id: priority.id || '',
        name: priority.name || '',
        color: priority.color_code,
        value: Number(priority.value) || 0,
      })),
    [priorities]
  );
  const mediumId = priorityOptions.find(priority => priority.name.toLowerCase() === MEDIUM)?.id;

  const people = useMemo<AddTaskPerson[]>(
    () =>
      (teamMembers?.data || []).map((member: ITeamMemberViewModel) => ({
        id: member.id || '',
        name: member.name || '',
        email: member.email,
        avatarUrl: member.avatar_url || undefined,
      })),
    [teamMembers]
  );

  useEffect(() => {
    if (!priorities.length) dispatch(fetchPriorities());
    if (!people.length) {
      dispatch(getTeamMembers({ index: 0, size: 100, field: null, order: null, search: null, all: true }));
    }
  }, []);

  // Everything starts again each time the window opens.
  useEffect(() => {
    if (!open) return;
    setMode('new');
    setName(defaultName ?? '');
    setProjectId(defaultProjectId);
    setDeadline(defaultDate || dayjs());
    setPriorityId(mediumId);
    setAssigneeIds([]);
    setChosenUnassigned(null);
    setTaskSearch('');
    setUnassignedTasks([]);
  }, [open, defaultDate, defaultProjectId, defaultName]);

  // Priorities may arrive after opening: fill the default in, unless one was picked already.
  useEffect(() => {
    if (open && !priorityId && mediumId) setPriorityId(mediumId);
  }, [open, mediumId]);

  // Another project or mode: what was picked from the old list no longer belongs.
  useEffect(() => {
    setChosenUnassigned(null);
    setTaskSearch('');
  }, [mode, projectId]);

  // The project's tasks without anyone on them, the same list Planner offers.
  useEffect(() => {
    if (mode !== 'unassigned' || !projectId) {
      setUnassignedTasks([]);
      return;
    }
    let cancelled = false;
    setUnassignedLoading(true);
    tasksApiService
      .getTaskListV3({
        id: projectId,
        field: null,
        order: null,
        search: null,
        statuses: null,
        members: null,
        projects: null,
        isSubtasksInclude: false,
      })
      .then(res => {
        if (cancelled) return;
        const allTasks: ITask[] = res.body?.allTasks || [];
        setUnassignedTasks(allTasks.filter(task => !task.assignees?.length && !task.names?.length));
      })
      .finally(() => {
        if (!cancelled) setUnassignedLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, projectId]);

  const shownUnassigned = useMemo(() => {
    const search = taskSearch.trim().toLowerCase();
    if (!search) return unassignedTasks;
    return unassignedTasks.filter(
      task => task.name?.toLowerCase().includes(search) || task.task_key?.toLowerCase().includes(search)
    );
  }, [unassignedTasks, taskSearch]);

  /** Puts the chosen people on a task, then reports it done. Nobody chosen leaves it unassigned. */
  const assignAndFinish = (task: { id?: string; project_id?: string }, created: IMyTask) => {
    let remaining = assigneeIds.length;

    const finish = () => {
      setSubmitting(false);
      dispatch(homePageApi.util.invalidateTags(['calendarTasks', 'taskCounts', 'myTasks']));
      onTaskCreated?.(created);
      if (createMore && mode === 'new') {
        message.success(t('addTask.created', { defaultValue: 'Task created' }));
        setName('');
        nameRef.current?.focus();
        return;
      }
      onClose();
    };

    if (remaining === 0) return finish();
    assigneeIds.forEach(teamMemberId => {
      socket?.emit(
        SocketEvents.QUICK_ASSIGNEES_UPDATE.toString(),
        JSON.stringify({
          team_member_id: teamMemberId,
          project_id: task.project_id,
          task_id: task.id,
          reporter_id: currentSession?.id,
          mode: 0,
        })
      );
      socket?.once(SocketEvents.QUICK_ASSIGNEES_UPDATE.toString(), (_response: ITaskAssigneesUpdateResponse) => {
        remaining -= 1;
        if (remaining <= 0) finish();
      });
    });
  };

  const createTask = () => {
    const trimmed = name.trim();
    if (!trimmed || !projectId || submitting) return;
    setSubmitting(true);
    socket?.emit(
      SocketEvents.QUICK_TASK.toString(),
      JSON.stringify({
        name: trimmed,
        project_id: projectId,
        reporter_id: currentSession?.id,
        team_id: currentSession?.team_id,
        end_date: deadline?.format('YYYY-MM-DD'),
        priority_id: priorityId,
      })
    );
    socket?.once(SocketEvents.QUICK_TASK.toString(), (task: IMyTask & { error?: boolean; message?: string }) => {
      if (task?.error) {
        setSubmitting(false);
        notification.error({
          message: t('tasks.taskCreationRestrictedTitle', { defaultValue: 'Task Creation Restricted' }),
          description:
            task.message ||
            t('tasks.taskCreationRestricted', {
              defaultValue:
                'Task creation is restricted to Admins, Team Leads, and Project Managers only. Please contact your admin for access.',
            }),
          placement: 'topRight',
        });
        return;
      }
      if (task) assignAndFinish(task, task);
    });
  };

  // An existing task gets the deadline and people instead of a new task being made.
  const assignUnassigned = () => {
    const task = chosenUnassigned;
    if (!task || submitting) return;
    setSubmitting(true);
    if (deadline) {
      socket?.emit(
        SocketEvents.TASK_END_DATE_CHANGE.toString(),
        JSON.stringify({
          task_id: task.id,
          end_date: deadline.format('YYYY-MM-DD'),
          parent_task: null,
          time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        })
      );
    }
    assignAndFinish(task, task as unknown as IMyTask);
  };

  const submit = () => (mode === 'new' ? createTask() : assignUnassigned());
  const canSubmit = mode === 'new' ? !!name.trim() && !!projectId : !!chosenUnassigned;

  const invite = (email: string) => {
    setInvitePrefill(email);
    if (projectId) {
      dispatch(toggleProjectMemberDrawer());
    } else {
      dispatch(setInviteMemberPrefillEmail(email));
      dispatch(toggleInviteMemberDrawer());
    }
  };

  const style = {
    '--at-pill': token.colorFillTertiary,
    '--at-pill-hover': token.colorFillSecondary,
    '--at-text': token.colorText,
    '--at-muted': token.colorTextSecondary,
    '--at-faint': token.colorTextTertiary,
    '--at-accent': token.colorPrimary,
    '--at-tint': token.colorPrimaryBg,
    '--at-line': token.colorBorderSecondary,
  } as React.CSSProperties;

  return (
    <>
      <Modal
        open={open}
        onCancel={onClose}
        footer={null}
        width={680}
        destroyOnHidden
        wrapClassName="add-task-wrap"
        // The window takes focus as it opens; the name is what gets typed first.
        afterOpenChange={isOpen => isOpen && nameRef.current?.focus()}
        className="add-task"
        title={
          mode === 'new'
            ? t('tasks.newTask', { defaultValue: 'New Task' })
            : t('tasks.assignTask', { defaultValue: 'Assign Task' })
        }
      >
        <div
          className="add-task__body"
          style={style}
          onKeyDown={event => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              submit();
            }
          }}
        >
          {mode === 'new' ? (
            <Input
              ref={nameRef}
              autoFocus
              variant="borderless"
              className="add-task__name"
              dir={textDirection(name)}
              maxLength={500}
              placeholder={t('addTask.namePlaceholder', { defaultValue: 'Task name' })}
              aria-label={t('tasks.taskName', { defaultValue: 'Task Name' })}
              value={name}
              onChange={event => setName(event.target.value)}
              onPressEnter={event => {
                if (event.nativeEvent.isComposing) return;
                event.preventDefault();
                createTask();
              }}
            />
          ) : (
            <UnassignedPicker
              hasProject={!!projectId}
              isLoading={unassignedLoading}
              tasks={shownUnassigned}
              search={taskSearch}
              chosen={chosenUnassigned}
              onSearch={setTaskSearch}
              onChoose={task => {
                setChosenUnassigned(task);
                setTaskSearch(decodeHtmlEntities(task.name || ''));
              }}
            />
          )}

          <div className="add-task__pills">
            <ProjectPill
              projects={projects}
              value={projectId}
              onChange={setProjectId}
              onCreateProject={() => setCreateProjectOpen(true)}
            />
            <DeadlinePill value={deadline} onChange={setDeadline} />
            {mode === 'new' && priorityOptions.length > 0 && (
              <PriorityPill priorities={priorityOptions} value={priorityId} onChange={setPriorityId} />
            )}
            <PeoplePill
              people={people}
              value={assigneeIds}
              meId={meId}
              onChange={setAssigneeIds}
              onInvite={invite}
              inviteLabel={email =>
                projectId
                  ? t('tasks.inviteNewMember', {
                      email,
                      projectName,
                      defaultValue: `Invite "${email}" to ${projectName}`,
                    })
                  : t('tasks.inviteNewMemberToTeam', { email, defaultValue: `Invite "${email}" to the team` })
              }
            />
          </div>
        </div>

        <footer className="add-task__foot" style={style}>
          {mode === 'new' && (
            <label className="add-task__more">
              <Switch size="small" checked={createMore} onChange={setCreateMore} />
              {t('addTask.createMore', { defaultValue: 'Create more' })}
            </label>
          )}
          <button
            type="button"
            className="add-task__switch"
            onClick={() => setMode(mode === 'new' ? 'unassigned' : 'new')}
          >
            <ArrowRight size={14} aria-hidden />
            {mode === 'new'
              ? t('addTask.useUnassigned', { defaultValue: 'Assign an unassigned task' })
              : t('addTask.useNew', { defaultValue: 'Create a new task instead' })}
          </button>
          <span className="add-task__space" />
          <button type="button" className="add-task__cancel" onClick={onClose}>
            {t('customize.cancel', { defaultValue: 'Cancel' })}
          </button>
          <button
            type="button"
            className="add-task__submit"
            disabled={!canSubmit || submitting}
            onClick={submit}
          >
            {mode === 'new'
              ? t('tasks.createTask', { defaultValue: 'Create Task' })
              : t('tasks.assignTask', { defaultValue: 'Assign Task' })}
            <kbd aria-hidden>
              Ctrl <CornerDownLeft size={11} />
            </kbd>
          </button>
        </footer>
      </Modal>

      {/* Opens via the same global state.projectMemberReducer.isDrawerOpen flag as the
          instance rendered in project-view.tsx — safe as long as Home and a project's own
          view page stay on mutually exclusive routes. */}
      {projectId && <InviteProjectMembers projectId={projectId} projectName={projectName} prefillEmail={invitePrefill} />}
      <CreateProjectModal
        open={createProjectOpen}
        onClose={() => setCreateProjectOpen(false)}
        onProjectCreated={setProjectId}
      />
    </>
  );
};

interface UnassignedPickerProps {
  hasProject: boolean;
  isLoading: boolean;
  tasks: ITask[];
  search: string;
  chosen: ITask | null;
  onSearch: (search: string) => void;
  onChoose: (task: ITask) => void;
}

const UnassignedPicker: React.FC<UnassignedPickerProps> = ({
  hasProject,
  isLoading,
  tasks,
  search,
  chosen,
  onSearch,
  onChoose,
}) => {
  const { t } = useTranslation('home');
  if (!hasProject) {
    return (
      <p className="add-task__hint">
        {t('tasks.selectProjectFirst', { defaultValue: 'Select a project to see its unassigned tasks.' })}
      </p>
    );
  }
  return (
    <div className="add-task__unassigned">
      <Input
        autoFocus
        allowClear
        variant="filled"
        prefix={<Search size={15} aria-hidden />}
        placeholder={t('tasks.searchUnassignedTasks', { defaultValue: 'Search by task name or key…' })}
        value={search}
        onChange={event => onSearch(event.target.value)}
      />
      <div className="add-task__tasks" role="listbox" aria-label={t('tasks.unassignedTask', { defaultValue: 'Unassigned Task' })}>
        {isLoading && <Spin size="small" />}
        {!isLoading && tasks.length === 0 && (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t('tasks.noUnassignedTasks', { defaultValue: 'No unassigned tasks found' })}
          />
        )}
        {!isLoading &&
          tasks.map(task => (
            <button
              key={task.id}
              type="button"
              role="option"
              aria-selected={chosen?.id === task.id}
              onClick={() => onChoose(task)}
            >
              {task.task_key && <small>{task.task_key}</small>}
              <span {...lineDirection(task.name)}>{decodeHtmlEntities(task.name)}</span>
            </button>
          ))}
      </div>
    </div>
  );
};

export default HomeAddTaskModal;
