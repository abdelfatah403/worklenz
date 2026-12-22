import CopyProjectModal from '@/features/clipboard/CopyProjectModal';
import {
  Bell,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  Copy,
  Import,
  LayoutTemplate,
  MessageCircle,
  MoreHorizontal,
  Plug,
  Plus,
  Radio,
  RotateCw,
  Settings,
  UserPlus,
} from 'lucide-react';
import { Avatar } from '@/components';
import { getProjectStatusDotColor } from '@/lib/project/project-statuses';
import {
  Button,
  Dropdown,
  Tooltip,
  ImportOutlined,
  WhatsAppOutlined,
} from '@/shared/antd-imports';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { releaseDocsEditors } from '@/pages/projects/project-view-1/docs/docs-editor-release';
import { useState, useCallback, useMemo, memo, useRef, useEffect, lazy, Suspense, Profiler } from 'react';
import { isTaskListProfilingEnabled, recordTaskListRender } from '@/components/task-list-v2/task-list-profiling';
import { createPortal, flushSync } from 'react-dom';


import { colors } from '@/styles/colors';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { toSafeExternalUrl } from '@/utils/external-link';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import { SocketEvents } from '@/shared/socket-events';
import { useAuthService } from '@/hooks/useAuth';
import { useSocket } from '@/socket/socketContext';
import {
  setProject,
  setImportTaskTemplateDrawerOpen,
  setRefreshTimestamp,
  getProject,
} from '@features/project/project.slice';
import { toggleUpgradeModal } from '@/features/admin-center/admin-center.slice';
import { isSoftwareProjectType } from '@/lib/project/software-project';
import { openCreateIssueModal } from '@/features/projects/singleProject/create-issue/create-issue-modal.slice';
import {
  addTask,
  fetchTaskGroups,
  fetchTaskListColumns,
  IGroupBy,
} from '@features/tasks/tasks.slice';
import { formatDate } from '@/utils/timeUtils';
import { openSaveAsTemplateDrawer } from '@/features/projects/projectsSlice';
import { fetchProjectData, setProjectId, setProjectData } from '@/features/project/project-drawer.slice';
import {
  openProjectSettingsModal,
  setActiveSettingsSection,
} from '@/features/project/project-settings-modal.slice';
import { setSelectedTaskId, setShowTaskDrawer } from '@/features/task-drawer/task-drawer.slice';
import { ITaskCreateRequest } from '@/types/tasks/task-create-request.types';
import { DEFAULT_TASK_NAME, UNMAPPED } from '@/shared/constants';
import { IProjectTask } from '@/types/project/projectTasksViewModel.types';
import { getGroupIdByGroupedColumn } from '@/services/task-list/taskList.service';
import logger from '@/utils/errorLogger';
import { toggleProjectMemberDrawer } from '@/features/projects/singleProject/members/projectMembersSlice';
import useIsProjectManager from '@/hooks/useIsProjectManager';
import useProjectPermissions from '@/hooks/useProjectPermissions';
import useTabSearchParam from '@/hooks/useTabSearchParam';
import { addTaskCardToTheTop, fetchBoardTaskGroups } from '@/features/board/board-slice';
import { fetchPhasesByProjectId } from '@/features/projects/singleProject/phase/phases.slice';
import { fetchEnhancedKanbanGroups } from '@/features/enhanced-kanban/enhanced-kanban.slice';
import { fetchProjectReleases } from '@/features/projects/singleProject/releases/releases.slice';
import { fetchTasksV3, setLoading } from '@/features/task-management/task-management.slice';
import { fetchStatuses } from '@/features/taskAttributes/taskStatusSlice';
import { isFreeUser } from '@/utils/subscription-utils';
import useTaskCreationPermission from '@/hooks/useTaskCreationPermission';
import { isUserGuest } from '@/lib/project/project-view-guest';
import { getImportProgress } from '@/api/imports';
import { useIsPhone } from '@/hooks/useIsPhone';
import PhoneProjectBar, { PhoneProjectAction } from './phone/PhoneProjectBar';
import styles from './project-view-header.module.css';

/** Up to two letters for the project tile: the first letters of its first two words. */
const projectInitials = (name: string): string =>
  name
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(word => Array.from(word)[0]?.toUpperCase() ?? '')
    .join('');

const CSV_IMPORT_SOURCE = { key: 'csv', label: 'CSV', icon: null };
const ImportSourceModal = lazy(() => import('@/pages/settings/import-export/ImportSourceModal'));

const ProjectViewHeader = memo(() => {
  const navigate = useNavigate();
  const { t } = useTranslation('project-view/project-view-header');
  const dispatch = useAppDispatch();
  const { tab } = useTabSearchParam();
  const isPhone = useIsPhone();
  const isTaskListTab = tab === 'tasks-list';
  const { canCreateTask } = useTaskCreationPermission();
  const authService = useAuthService();
  const currentSession = useMemo(() => authService.getCurrentSession(), [authService]);
  const isOwnerOrAdmin = useMemo(() => authService.isOwnerOrAdmin(), [authService]);
  const isProjectManager = useIsProjectManager();
  const { permissions } = useProjectPermissions();

  const { socket } = useSocket();

  const selectedProject = useAppSelector(state => state.projectReducer.project);
  const projectId = useAppSelector(state => state.projectReducer.projectId);
  const groupBy = useAppSelector(state => state.taskReducer.groupBy);

  const isGuest = useMemo(() => isUserGuest(selectedProject), [selectedProject]);
  const isSoftwareProject = isSoftwareProjectType(selectedProject?.project_type);
  const createTaskLabel = isSoftwareProject
    ? t('createIssue', { defaultValue: 'Create work item' })
    : t('createTask', { defaultValue: 'Create task' });
  const createTaskTooltip = isSoftwareProject
    ? t('createIssueTooltip', { defaultValue: 'Create a new work item' })
    : t('createTaskTooltip', { defaultValue: 'Create a new task' });

  const [creatingTask, setCreatingTask] = useState(false);
  const [subscriptionLoading, setSubscriptionLoading] = useState(false);
  const [isCsvImportOpen, setIsCsvImportOpen] = useState(false);
  const [hasOpenedCsvImport, setHasOpenedCsvImport] = useState(false);
  const projectTasksFetching = useAppSelector(state => state.taskManagement.loading);

  const subscriptionTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const handleRefresh = useCallback(() => {
    if (!projectId) return;
    dispatch(setLoading(true));

    const run = async () => {
      try {
        const projectPromise = dispatch(getProject(projectId)).unwrap();
        switch (tab) {
          case 'tasks-list':
            await Promise.allSettled([
              projectPromise,
              dispatch(fetchStatuses(projectId)).unwrap(),
              dispatch(fetchTaskListColumns(projectId)).unwrap(),
              dispatch(fetchPhasesByProjectId(projectId)).unwrap(),
              dispatch(fetchTasksV3(projectId)).unwrap(),
            ]);
            dispatch(setRefreshTimestamp());
            break;
          case 'board':
            await Promise.allSettled([
              projectPromise,
              dispatch(fetchEnhancedKanbanGroups(projectId)).unwrap(),
            ]);
            break;
          case 'releases':
            await Promise.allSettled([
              projectPromise,
              dispatch(fetchProjectReleases(projectId)).unwrap(),
            ]);
            dispatch(setRefreshTimestamp());
            break;
          case 'workload':
          case 'roadmap':
          case 'finance':
          case 'reports':
          case 'project-insights-member-overview':
          case 'all-attachments':
          case 'members':
          case 'updates':
          case 'docs':
          case 'reference':
            await Promise.all([
              projectPromise,
              new Promise(resolve => setTimeout(resolve, 1000)), // minimum 1s spin
            ]);
            dispatch(setRefreshTimestamp());
            break;
        }
      } catch (error) {
        logger.error('Error refreshing project data:', error);
      } finally {
        dispatch(setLoading(false));
      }
    };

    run();
  }, [dispatch, projectId, tab]);
  const handleSubscribe = useCallback(() => {
    if (!selectedProject?.id || !socket || subscriptionLoading) return;

    try {
      setSubscriptionLoading(true);
      const newSubscriptionState = !selectedProject.subscribed;

      if (subscriptionTimeoutRef.current) {
        clearTimeout(subscriptionTimeoutRef.current);
      }

      socket.emit(SocketEvents.PROJECT_SUBSCRIBERS_CHANGE.toString(), {
        project_id: selectedProject.id,
        user_id: currentSession?.id,
        team_member_id: currentSession?.team_member_id,
        mode: newSubscriptionState ? 0 : 1,
      });

      const handleResponse = (response: any) => {
        try {
          dispatch(setProject({ ...selectedProject, subscribed: newSubscriptionState }));
        } catch (error) {
          logger.error('Error handling project subscription response:', error);
          dispatch(setProject({ ...selectedProject, subscribed: selectedProject.subscribed }));
        } finally {
          setSubscriptionLoading(false);
          if (subscriptionTimeoutRef.current) {
            clearTimeout(subscriptionTimeoutRef.current);
            subscriptionTimeoutRef.current = null;
          }
        }
      };

      socket.once(SocketEvents.PROJECT_SUBSCRIBERS_CHANGE.toString(), handleResponse);

      subscriptionTimeoutRef.current = setTimeout(() => {
        setSubscriptionLoading(false);
        logger.error('Project subscription timeout - no response from server');
        subscriptionTimeoutRef.current = null;
      }, 5000);
    } catch (error) {
      logger.error('Error updating project subscription:', error);
      setSubscriptionLoading(false);
    }
  }, [selectedProject, socket, subscriptionLoading, currentSession, dispatch]);

  const handleSettingsClick = useCallback(() => {
    if (selectedProject?.id) {
      dispatch(setProjectId(selectedProject.id));
      dispatch(fetchProjectData(selectedProject.id))
        .unwrap()
        .then(() => {
          dispatch(openProjectSettingsModal());
        })
        .catch(error => {
          logger.error('Failed to fetch project data from project view:', error);
          // Fall back to already-loaded project view data so members still see manager, etc.
          if (selectedProject) {
            dispatch(setProjectData(selectedProject));
          }
          dispatch(openProjectSettingsModal());
        });
    }
  }, [dispatch, selectedProject]);

  const handleCreateTask = useCallback(() => {
    if (isSoftwareProject) {
      dispatch(openCreateIssueModal());
      return;
    }
    if (!selectedProject?.id || !currentSession?.id || !socket) return;

    try {
      setCreatingTask(true);

      const body: Partial<ITaskCreateRequest> = {
        name: t('defaultTaskName', { defaultValue: 'Untitled Task' }),
        project_id: selectedProject.id,
        reporter_id: currentSession.id,
        team_id: currentSession.team_id,
      };

      const handleTaskCreated = (task: IProjectTask) => {
        if (task.id) {
          dispatch(setSelectedTaskId(task.id));
          dispatch(setShowTaskDrawer(true));

          const groupId = groupBy === IGroupBy.PHASE ? UNMAPPED : getGroupIdByGroupedColumn(task);
          if (groupId) {
            if (tab === 'board') {
              dispatch(addTaskCardToTheTop({ sectionId: groupId, task }));
            } else {
              dispatch(addTask({ task, groupId }));
            }
            socket.emit(SocketEvents.GET_TASK_PROGRESS.toString(), task.id);
          }
        }
        setCreatingTask(false);
      };

      socket.once(SocketEvents.QUICK_TASK.toString(), handleTaskCreated);
      socket.emit(SocketEvents.QUICK_TASK.toString(), JSON.stringify(body));
    } catch (error) {
      logger.error('Error creating task', error);
      setCreatingTask(false);
    }
  }, [
    isSoftwareProject,
    selectedProject?.id,
    currentSession,
    socket,
    dispatch,
    groupBy,
    tab,
    t,
  ]);

  const handleImportTaskTemplate = useCallback(() => {
    if (isFreeUser(currentSession)) {
      dispatch(toggleUpgradeModal());
    } else {
      dispatch(setImportTaskTemplateDrawerOpen(true));
    }
  }, [dispatch, currentSession]);

  const handleImportTasksFromCsv = useCallback(() => {
    setHasOpenedCsvImport(true);
    setIsCsvImportOpen(true);
  }, []);

  const handleCsvImportRefresh = useCallback(() => {
    if (!projectId) return;
    dispatch(setLoading(true));

    const run = async () => {
      try {
        const projectPromise = dispatch(getProject(projectId)).unwrap();
        switch (tab) {
          case 'tasks-list': {
            await Promise.allSettled([
              projectPromise,
              dispatch(fetchStatuses(projectId)).unwrap(),
              dispatch(fetchTaskListColumns(projectId)).unwrap(),
              dispatch(fetchPhasesByProjectId(projectId)).unwrap(),
              dispatch(fetchTasksV3(projectId)).unwrap(),
            ]);
            dispatch(setRefreshTimestamp());
            break;
          }
          case 'board': {
            await Promise.allSettled([
              projectPromise,
              dispatch(fetchEnhancedKanbanGroups(projectId)).unwrap(),
            ]);
            break;
          }
          default:
            await Promise.all([
              projectPromise,
              new Promise(resolve => setTimeout(resolve, 1000)),
            ]);
            dispatch(setRefreshTimestamp());
            break;
        }
      } catch (error) {
        logger.error('Error refreshing project data after CSV import:', error);
      } finally {
        dispatch(setLoading(false));
      }
    };

    run();
  }, [dispatch, projectId, tab]);

  const handleNavigateToProjects = useCallback(() => {
    releaseDocsEditors();
    navigate('/worklenz/projects');
  }, [navigate]);

  const handleSaveAsTemplate = useCallback(() => {
    if (isFreeUser(currentSession)) {
      dispatch(toggleUpgradeModal());
    } else {
      dispatch(openSaveAsTemplateDrawer());
    }
  }, [dispatch, currentSession]);

  const handleInvite = useCallback(() => {
    dispatch(toggleProjectMemberDrawer());
  }, [dispatch]);

  const dropdownItems = useMemo(
    () => [
      {
        key: 'import',
        label: (
          <div
            style={{ width: '100%', margin: 0, padding: 0 }}
            onClick={handleImportTaskTemplate}
            title={t('importTaskTooltip', { defaultValue: 'Import task from template' })}
          >
            <ImportOutlined /> {t('importTask', { defaultValue: 'Import task' })}
          </div>
        ),
      },
      {
        key: 'import-csv',
        label: (
          <div
            style={{ width: '100%', margin: 0, padding: 0 }}
            onClick={handleImportTasksFromCsv}
            title={t('importTasksFromCsvTooltip', { defaultValue: 'Import tasks from a CSV file' })}
          >
            <ImportOutlined /> {t('importTasksFromCsv', { defaultValue: 'Import tasks from CSV' })}
          </div>
        ),
      },
    ],
    [handleImportTaskTemplate, handleImportTasksFromCsv, t]
  );

  const memberCount = selectedProject?.names?.length ?? 0;
  const totalTasks = Number(selectedProject?.all_tasks_count) || 0;
  const doneTasks = Number(selectedProject?.completed_tasks_count) || 0;
  const donePercent = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0;

  /** The line under the project name: type, category, status, dates, members and progress. */
  const projectDetails = useMemo(() => {
    if (!selectedProject) return null;
    const statusColor =
      getProjectStatusDotColor(selectedProject.status, selectedProject.status_color) || '#8a94a3';
    const shortDate = (value: string) =>
      new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

    return (
      <div className={styles.details}>
        {isSoftwareProjectType(selectedProject.project_type) && (
          <Tooltip
            title={t('softwareProjectTooltip', {
              defaultValue: 'Software project — issues, backlog, and sprints',
            })}
          >
            <span className={styles.softPill} style={{ '--pill': '#1677ff' } as React.CSSProperties}>
              {t('softwareProjectTag', { defaultValue: 'Software' })}
            </span>
          </Tooltip>
        )}
        {selectedProject.category_id && (
          <Tooltip
            title={`${t('projectCategoryTooltip', { defaultValue: 'Project category' })}: ${decodeHtmlEntities(selectedProject.category_name)}`}
          >
            <span
              className={styles.softPill}
              style={{ '--pill': selectedProject.category_color || colors.vibrantOrange } as React.CSSProperties}
            >
              {decodeHtmlEntities(selectedProject.category_name)}
            </span>
          </Tooltip>
        )}
        {selectedProject.status && (
          <Tooltip
            title={`${t('projectStatusTooltip', { defaultValue: 'Project status' })}: ${selectedProject.status}`}
          >
            <span className={styles.statusPill} style={{ '--pill': statusColor } as React.CSSProperties}>
              {selectedProject.status}
            </span>
          </Tooltip>
        )}
        {(selectedProject.start_date || selectedProject.end_date) && (
          <Tooltip
            title={
              <span>
                {t('projectDatesInfo', { defaultValue: 'Project timeline information' })}
                <br />
                {selectedProject.start_date &&
                  `${t('startDate', { defaultValue: 'Start date' })}: ${formatDate(new Date(selectedProject.start_date))}`}
                {selectedProject.end_date && (
                  <>
                    <br />
                    {`${t('endDate', { defaultValue: 'End date' })}: ${formatDate(new Date(selectedProject.end_date))}`}
                  </>
                )}
              </span>
            }
          >
            <span className={`${styles.detailItem} ${styles.dates}`}>
              <CalendarDays size={13} aria-hidden />
              {selectedProject.start_date ? shortDate(selectedProject.start_date) : '…'}
              {' → '}
              {selectedProject.end_date ? shortDate(selectedProject.end_date) : '…'}
            </span>
          </Tooltip>
        )}
        {memberCount > 0 && (
          <span className={`${styles.detailItem} ${styles.members}`}>
            <span className={styles.avatarStack} aria-hidden>
              {(selectedProject.names || []).slice(0, 3).map((member, index) => (
                <Avatar
                  key={`${member.name}-${index}`}
                  src={member.avatar_url || undefined}
                  name={member.name}
                  size={20}
                  className={styles.stackedAvatar}
                />
              ))}
            </span>
            <span className={styles.membersText}>
              {t('membersCount', {
                count: memberCount,
                defaultValue_one: '{{count}} member',
                defaultValue_other: '{{count}} members',
                defaultValue: '{{count}} members',
              })}
            </span>
          </span>
        )}
        {totalTasks > 0 && (
          <Tooltip
            title={t('tasksDoneTooltip', {
              done: doneTasks,
              total: totalTasks,
              defaultValue: '{{done}} of {{total}} tasks done',
            })}
          >
            <span className={`${styles.detailItem} ${styles.progress}`}>
              <span className={styles.progressTrack} aria-hidden>
                <i style={{ width: `${donePercent}%` }} />
              </span>
              {t('percentDone', { percent: donePercent, defaultValue: '{{percent}}% done' })}
            </span>
          </Tooltip>
        )}
      </div>
    );
  }, [selectedProject, t, memberCount, totalTasks, doneTasks, donePercent]);

  // One poll timer per import job so concurrent CSV imports don't cancel each
  // other's polling and every terminal job can trigger its own refresh.
  const importRefreshTimersRef = useRef<Map<string, NodeJS.Timeout>>(new Map());
  const handleCsvImportRefreshRef = useRef(handleCsvImportRefresh);

  useEffect(() => {
    handleCsvImportRefreshRef.current = handleCsvImportRefresh;
  }, [handleCsvImportRefresh]);

  const readPendingImportJobs = (): string[] => {
    try {
      const raw = localStorage.getItem('worklenz.imports.pending_jobs');
      const parsed = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((id): id is string => typeof id === 'string' && id.trim().length > 0);
    } catch {
      return [];
    }
  };

  const stopImportPolling = useCallback((jobId: string) => {
    const timer = importRefreshTimersRef.current.get(jobId);
    if (timer) {
      clearTimeout(timer);
    }
    importRefreshTimersRef.current.delete(jobId);
  }, []);

  const pollImportJob = useCallback(
    (jobId: string, targetProjectId: string) => {
      const poll = async (): Promise<void> => {
        try {
          const progress = await getImportProgress(jobId);
          const status = progress?.job?.status;
          const jobProjectId = progress?.job?.target_project_id;

          if (status === 'success' || status === 'failed') {
            stopImportPolling(jobId);
            // Refresh the project this job targeted. Each terminal job refreshes
            // independently, so a job finishing early can't stop the polling of
            // another in-flight import.
            if (jobProjectId === targetProjectId) {
              handleCsvImportRefreshRef.current();
            }
            return;
          }
        } catch {
          // transient error: keep polling this job
        }

        // Reschedule only while this job is still being tracked (i.e. not
        // terminal and the component hasn't unmounted).
        if (importRefreshTimersRef.current.has(jobId)) {
          importRefreshTimersRef.current.set(jobId, setTimeout(poll, 2000));
        }
      };

      // Register the job before the first tick so unmount cleanup can cancel it.
      importRefreshTimersRef.current.set(jobId, setTimeout(poll, 0));
    },
    [stopImportPolling]
  );

  const waitForImportAndRefresh = useCallback(
    (targetProjectId: string) => {
      setIsCsvImportOpen(false);

      for (const jobId of readPendingImportJobs()) {
        // Skip jobs that already have an active poll so starting a second import
        // can't restart or cancel the first job's polling.
        if (importRefreshTimersRef.current.has(jobId)) continue;
        pollImportJob(jobId, targetProjectId);
      }
    },
    [pollImportJob]
  );

  const canCopyProject = !!selectedProject?.id && !isGuest && (isOwnerOrAdmin || isProjectManager);
  const canManageIntegrations = !!selectedProject?.id && !isGuest && (isOwnerOrAdmin || isProjectManager);
  const [copyProjectOpen, setCopyProjectOpen] = useState(false);

  const handleOpenIntegrations = useCallback(() => {
    dispatch(setActiveSettingsSection('integrations'));
    handleSettingsClick();
  }, [dispatch, handleSettingsClick]);

  /** Less-used actions behind the "⋯" button. */
  const moreMenuItems = useMemo(() => {
    const items: { key: string; icon: React.ReactNode; label: string; onClick: () => void }[] = [
      {
        key: 'refresh',
        icon: <RotateCw size={14} className={projectTasksFetching ? styles.spinning : undefined} />,
        label: t('refreshTooltip', { defaultValue: 'Refresh project data' }),
        onClick: handleRefresh,
      },
    ];
    if (permissions.saveAsTemplate && !isGuest) {
      items.push({
        key: 'template',
        icon: <LayoutTemplate size={14} />,
        label: t('saveAsTemplateTooltip', { defaultValue: 'Save this project as a template' }),
        onClick: handleSaveAsTemplate,
      });
    }
    if (canCopyProject) {
      items.push({
        key: 'copy',
        icon: <Copy size={14} />,
        label: t('copyProject', { defaultValue: 'Copy project' }),
        onClick: () => setCopyProjectOpen(true),
      });
    }
    if (canManageIntegrations) {
      items.push({
        key: 'integrations',
        icon: <Plug size={14} />,
        label: t('integrations', { defaultValue: 'Integrations' }),
        onClick: handleOpenIntegrations,
      });
    }
    return items;
  }, [
    t,
    projectTasksFetching,
    handleRefresh,
    permissions.saveAsTemplate,
    isGuest,
    handleSaveAsTemplate,
    canCopyProject,
    canManageIntegrations,
    handleOpenIntegrations,
  ]);

  const headerActions = useMemo(() => {
    const actions = [];

    if (permissions.members.add && !isGuest) {
      actions.push(
        <Tooltip
          key="invite-tooltip"
          title={t('inviteTooltip', { defaultValue: 'Invite team members to this project' })}
        >
          <Button
            key="invite"
            className={styles.outlineButton}
            icon={<UserPlus size={15} />}
            onClick={handleInvite}
            aria-label={t('invite', { defaultValue: 'Invite' })}
          >
            <span className={styles.buttonLabel}>{t('invite', { defaultValue: 'Invite' })}</span>
          </Button>
        </Tooltip>
      );
    }

    actions.push(
      <Tooltip
        key="subscribe"
        title={
          selectedProject?.subscribed
            ? t('unsubscribeTooltip', { defaultValue: 'Unsubscribe from project notifications' })
            : t('subscribeTooltip', { defaultValue: 'Subscribe to project notifications' })
        }
      >
        <Button
          className={`${styles.iconButton}${selectedProject?.subscribed ? ` ${styles.iconButtonOn}` : ''}`}
          loading={subscriptionLoading}
          icon={<Bell size={15} fill={selectedProject?.subscribed ? 'currentColor' : 'none'} />}
          onClick={handleSubscribe}
          aria-pressed={!!selectedProject?.subscribed}
          aria-label={
            selectedProject?.subscribed
              ? t('unsubscribe', { defaultValue: 'Unsubscribe' })
              : t('subscribe', { defaultValue: 'Subscribe' })
          }
        />
      </Tooltip>
    );

    actions.push(
      <Tooltip
        key="settings"
        title={
          isGuest
            ? t('settingsDisabledForGuest', { defaultValue: 'Project settings are not accessible for guest users' })
            : t('settingsTooltip', { defaultValue: 'Open project settings' })
        }
      >
        <Button
          className={styles.iconButton}
          icon={<Settings size={15} />}
          onClick={handleSettingsClick}
          disabled={isGuest}
          aria-label={t('settingsTooltip', { defaultValue: 'Open project settings' })}
        />
      </Tooltip>
    );

    actions.push(
      <Dropdown
        key="more"
        trigger={['click']}
        placement="bottomRight"
        menu={{
          items: moreMenuItems.map(({ key, icon, label }) => ({ key, icon, label })),
          onClick: ({ key }) => moreMenuItems.find(item => item.key === key)?.onClick(),
        }}
      >
        <Button
          className={styles.iconButton}
          icon={<MoreHorizontal size={16} />}
          aria-label={t('moreActions', { defaultValue: 'More actions' })}
        />
      </Dropdown>
    );

    if (isOwnerOrAdmin) {
      actions.push(
        <Tooltip key="create-task-tooltip" title={createTaskTooltip}>
          <Dropdown.Button
            key="create-task-dropdown"
            className={styles.createTaskButton}
            loading={creatingTask}
            type="primary"
            icon={<ChevronDown size={15} />}
            menu={{ items: dropdownItems }}
            trigger={['click']}
            onClick={handleCreateTask}
          >
            <Plus size={16} aria-hidden /> <span className={styles.buttonLabel}>{createTaskLabel}</span>
          </Dropdown.Button>
        </Tooltip>
      );
    } else if (canCreateTask && !isGuest) {
      actions.push(
        <Tooltip key="create-task-tooltip" title={createTaskTooltip}>
          <Button
            key="create-task"
            className={styles.createTaskSingle}
            loading={creatingTask}
            type="primary"
            icon={<Plus size={16} />}
            onClick={handleCreateTask}
          >
            <span className={styles.buttonLabel}>{createTaskLabel}</span>
          </Button>
        </Tooltip>
      );
    }

    return <div className={styles.actionsContainer}>{actions}</div>;
  }, [
    isOwnerOrAdmin,
    handleSettingsClick,
    t,
    subscriptionLoading,
    selectedProject?.subscribed,
    handleSubscribe,
    permissions.members.add,
    handleInvite,
    creatingTask,
    dropdownItems,
    handleCreateTask,
    canCreateTask,
    isGuest,
    createTaskLabel,
    createTaskTooltip,
    moreMenuItems,
  ]);

  // Header buttons for the project links. The API returns the WhatsApp link only to Owner/Admin and
  // this project's PMs, so the button simply does not render for anyone else.
  const projectLinkButtons = useMemo(() => {
    const interactiveTourUrl = toSafeExternalUrl(selectedProject?.interactive_tour_url);
    const whatsappGroupUrl = toSafeExternalUrl(selectedProject?.whatsapp_group_url);
    if (!interactiveTourUrl && !whatsappGroupUrl) return null;

    return (
      <div className={styles.projectLinks}>
        {interactiveTourUrl ? (
          <a
            href={interactiveTourUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.linkButton}
            aria-label={t('interactiveTourButton', { defaultValue: 'Live project' })}
            title={t('interactiveTourButton', { defaultValue: 'Live project' })}
          >
            <Radio size={15} aria-hidden />
            <span className={styles.buttonLabel}>
              {t('interactiveTourButton', { defaultValue: 'Live project' })}
            </span>
          </a>
        ) : null}
        {whatsappGroupUrl ? (
          <a
            href={whatsappGroupUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.linkButton}
            aria-label={t('whatsappGroupButton', { defaultValue: 'Client WhatsApp group' })}
            title={t('whatsappGroupButton', { defaultValue: 'Client WhatsApp group' })}
          >
            <WhatsAppOutlined className={styles.linkButtonIcon} aria-hidden />
            <span className={styles.buttonLabel}>
              {t('whatsappGroupButton', { defaultValue: 'Client WhatsApp group' })}
            </span>
          </a>
        ) : null}
      </div>
    );
  }, [selectedProject?.interactive_tour_url, selectedProject?.whatsapp_group_url, t]);

  const pageHeaderTitle = useMemo(
    () => (
      <div className={styles.identity}>
        <Tooltip title={t('navigateBackTooltip', { defaultValue: 'Go back to projects list' })}>
          <button
            type="button"
            className={styles.backButton}
            onClick={handleNavigateToProjects}
            aria-label={t('navigateBackTooltip', { defaultValue: 'Go back to projects list' })}
          >
            <ChevronLeft size={18} aria-hidden />
          </button>
        </Tooltip>
        <span
          className={styles.projectTile}
          style={{ background: selectedProject?.color_code || '#3b82f6' }}
          aria-hidden
        >
          {projectInitials(decodeHtmlEntities(selectedProject?.name) || '')}
        </span>
        <div className={styles.identityText}>
          <Tooltip title={decodeHtmlEntities(selectedProject?.name)}>
            <h1 className={styles.projectTitle}>{decodeHtmlEntities(selectedProject?.name)}</h1>
          </Tooltip>
          {projectDetails}
        </div>
      </div>
    ),
    [handleNavigateToProjects, selectedProject?.name, selectedProject?.color_code, projectDetails, t]
  );

  useEffect(() => {
    return () => {
      if (subscriptionTimeoutRef.current) {
        clearTimeout(subscriptionTimeoutRef.current);
      }
      for (const timer of importRefreshTimersRef.current.values()) {
        clearTimeout(timer);
      }
      importRefreshTimersRef.current.clear();
    };
  }, []);

  const actionControls = (
    <div className={styles.actionsSection}>
      {projectLinkButtons}
      {headerActions}
    </div>
  );

  const phoneBar = () => {
    const tourUrl = toSafeExternalUrl(selectedProject?.interactive_tour_url);
    const whatsappUrl = toSafeExternalUrl(selectedProject?.whatsapp_group_url);
    const actions: PhoneProjectAction[] = [];
    if (tourUrl) {
      actions.push({
        key: 'tour',
        icon: <Radio />,
        label: t('interactiveTourButton', { defaultValue: 'Live project' }),
        href: tourUrl,
      });
    }
    if (whatsappUrl) {
      actions.push({
        key: 'whatsapp',
        icon: <MessageCircle />,
        label: t('whatsappGroupButton', { defaultValue: 'Client WhatsApp group' }),
        href: whatsappUrl,
      });
    }
    if (permissions.members.add && !isGuest) {
      actions.push({
        key: 'invite',
        icon: <UserPlus />,
        label: t('invite', { defaultValue: 'Invite' }),
        onClick: handleInvite,
      });
    }
    // Other tabs have no "Add a task" bar
    if (!isTaskListTab && tab !== 'board' && (isOwnerOrAdmin || (canCreateTask && !isGuest))) {
      actions.push({
        key: 'create',
        icon: <Plus />,
        label: createTaskLabel,
        onClick: handleCreateTask,
        disabled: creatingTask,
      });
    }
    if (isOwnerOrAdmin) {
      actions.push(
        {
          key: 'import',
          icon: <Import />,
          label: t('importTask', { defaultValue: 'Import task' }),
          onClick: handleImportTaskTemplate,
        },
        {
          key: 'import-csv',
          icon: <Import />,
          label: t('importTasksFromCsv', { defaultValue: 'Import tasks from CSV' }),
          onClick: handleImportTasksFromCsv,
        }
      );
    }
    actions.push({
      key: 'subscribe',
      icon: <Bell fill={selectedProject?.subscribed ? 'currentColor' : 'none'} />,
      label: selectedProject?.subscribed
        ? t('unsubscribeTooltip', { defaultValue: 'Unsubscribe from project notifications' })
        : t('subscribeTooltip', { defaultValue: 'Subscribe to project notifications' }),
      onClick: handleSubscribe,
      disabled: subscriptionLoading,
    });
    if (!isGuest) {
      actions.push({
        key: 'settings',
        icon: <Settings />,
        label: t('settingsTooltip', { defaultValue: 'Open project settings' }),
        onClick: handleSettingsClick,
      });
    }
    actions.push(...moreMenuItems);

    return (
      <PhoneProjectBar
        name={decodeHtmlEntities(selectedProject?.name) || ''}
        status={selectedProject?.status}
        statusColor={
          getProjectStatusDotColor(selectedProject?.status, selectedProject?.status_color) ||
          '#8a94a3'
        }
        dueDate={
          selectedProject?.end_date
            ? new Date(selectedProject.end_date).toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
              })
            : undefined
        }
        donePercent={donePercent}
        actions={actions}
        showSearch={isTaskListTab || tab === 'board'}
        onBack={handleNavigateToProjects}
      />
    );
  };

  return (
    <>
      {isPhone ? phoneBar() : (
      <div className={`site-page-header ${styles.headerContainer}`}>
        <div className={styles.headerContent}>
          <div className={styles.titleSection}>{isTaskListProfilingEnabled ? (
            <Profiler id="project-identity" onRender={recordTaskListRender}>{pageHeaderTitle}</Profiler>
          ) : pageHeaderTitle}</div>
          {isTaskListProfilingEnabled ? (
            <Profiler id="project-actions" onRender={recordTaskListRender}>{actionControls}</Profiler>
          ) : actionControls}
        </div>
      </div>
      )}
      {canCopyProject && selectedProject?.id && (
        <CopyProjectModal
          open={copyProjectOpen}
          projectId={selectedProject.id}
          projectName={decodeHtmlEntities(selectedProject.name) || ''}
          onClose={() => setCopyProjectOpen(false)}
        />
      )}
      {hasOpenedCsvImport && createPortal(<Suspense fallback={null}><ImportSourceModal
        open={isCsvImportOpen}
        onClose={() => setIsCsvImportOpen(false)}
        source={CSV_IMPORT_SOURCE}
        createTargetProject={async () => {
          if (!selectedProject?.id) {
            throw new Error('No project selected');
          }
          return selectedProject.id;
        }}
        initialProjectName={selectedProject?.name || ''}
        hideProjectSetup
        onImportStarted={(projectId) => {
          waitForImportAndRefresh(projectId);
        }}
      /></Suspense>, document.body, 'import-source-modal')}
    </>
  );
});

ProjectViewHeader.displayName = 'ProjectViewHeader';

const ProfiledProjectViewHeader = () => (
  <Profiler id="project-header" onRender={recordTaskListRender}><ProjectViewHeader /></Profiler>
);

export default isTaskListProfilingEnabled ? ProfiledProjectViewHeader : ProjectViewHeader;
