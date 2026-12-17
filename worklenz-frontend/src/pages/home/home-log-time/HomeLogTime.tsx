import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import {
  Alert,
  Select,
  DatePicker,
  Input,
  Button,
  Dropdown,
  Modal,
  Skeleton,
  Tooltip,
  theme,
  notification,
} from '@/shared/antd-imports';
import type { InputRef } from 'antd';
import isoWeek from 'dayjs/plugin/isoWeek';
import { ArrowRight, MoreHorizontal, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { HomeTimerButton } from '../home-widgets/HomeTimerButton';
import '../home-overview.css';
import dayjs, { Dayjs } from 'dayjs';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useGetProjectsByTeamQuery } from '@/api/home-page/home-page.api.service';
import {
  taskTimeLogsApiService,
  IMySummary,
  IRecentTimeLog,
  IWeeklyBreakdownDay,
  ITaskInProject,
} from '@/api/tasks/task-time-logs.api.service';
import { IProject } from '@/types/project/project.types';
import HomeAddTaskModal from '../task-list/HomeAddTaskModal';
import {
  setSelectedTaskId,
  setShowTaskDrawer,
  fetchTask,
  setNavigationContext,
  setTargetDrawerTab,
} from '@/features/task-drawer/task-drawer.slice';
import { setProjectId } from '@/features/project/project.slice';
import { updateTask } from '@/features/task-management/task-management.slice';
import { Task } from '@/types/task-management.types';
import { fetchPriorities } from '@/features/taskAttributes/taskPrioritySlice';
import { useSocket } from '@/socket/socketContext';
import { SocketEvents } from '@/shared/socket-events';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { toSolidTagColor } from '@/utils/colorUtils';
import { computeTimeRangeSplits } from '@/utils/timeUtils';
import { store } from '@/app/store';
import { ITaskListStatusChangeResponse } from '@/types/tasks/task-list-status.types';
import { ITaskListPriorityChangeResponse } from '@/types/tasks/task-list-priority.types';
import { ITaskPriority } from '@/types/tasks/taskPriority.types';
import { ITaskStatus } from '@/types/tasks/taskStatus.types';
import './home-log-time.css';
import { parseTimeText } from './parseTimeText';

dayjs.extend(isoWeek);

const patchRecentLogsForTask = (
  setRecentLogs: React.Dispatch<React.SetStateAction<IRecentTimeLog[]>>,
  taskId: string,
  patch: Partial<IRecentTimeLog>
) => {
  setRecentLogs(prevLogs =>
    prevLogs.map(log => (log.task_id === taskId ? { ...log, ...patch } : log))
  );
};

const resolveStatusFields = (
  statusId: string | undefined,
  statuses: ITaskStatus[] | undefined,
  colorCode?: string,
  colorCodeDark?: string,
  isDone?: boolean,
  // The socket payload carries the status name; the cache lookup is only a
  // fallback (project-scoped statuses may not be loaded for this row).
  payloadName?: string
): Partial<IRecentTimeLog> => {
  const name = payloadName || statuses?.find(item => item.id === statusId)?.name;
  const statusColor = toSolidTagColor(colorCode);
  const statusColorDark = toSolidTagColor(colorCodeDark);

  return {
    ...(name ? { status_name: name } : {}),
    ...(statusColor ? { status_color: statusColor } : {}),
    ...(statusColorDark ? { status_color_dark: statusColorDark } : {}),
    ...(isDone !== undefined ? { is_done: isDone } : {}),
  };
};

const resolvePriorityFields = (
  priorityId: string | undefined,
  priorities: ITaskPriority[],
  // Prefer the name from the socket payload so this works before the priority
  // list has loaded.
  payloadName?: string
): Partial<IRecentTimeLog> => {
  const priority = priorities.find(item => item.id === priorityId);
  const name = payloadName || priority?.name;
  if (!name && !priority) return {};
  return {
    ...(name ? { priority_name: name } : {}),
    ...(priority?.color_code ? { priority_color: priority.color_code } : {}),
    ...(priority?.color_code_dark ? { priority_color_dark: priority.color_code_dark } : {}),
  };
};
// Lower rank = higher priority. Unknown/missing priorities sort last.
/** The working day and week the bars and totals are measured against. */
const DAY_TARGET_SECONDS = 8 * 3600;
const WEEK_TARGET_SECONDS = 40 * 3600;

/** "1h 30m", "45m", "2h". */
const formatMinutes = (minutes: number) => {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest}m`;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
};

const HomeLogTime: React.FC = () => {
  const { token } = theme.useToken();
  const quickEntryDropdownStyle = {
    '--rc-virtual-list-scrollbar-bg': token.colorTextSecondary,
  } as React.CSSProperties;
  const navigate = useNavigate();
  const { t, i18n } = useTranslation('home');
  const locale = i18n?.language;
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const dispatch = useAppDispatch();
  const { socket } = useSocket();

  const { data: projectListData } = useGetProjectsByTeamQuery();
  const projects = useMemo(() => projectListData?.body || [], [projectListData]);
  const priorities = useAppSelector(state => state.priorityReducer.priorities);
  const backdateLimitDays = useAppSelector(
    state => state.orgConfigReducer?.timelog_backdate_limit_days
  );
  const minLogDate = useMemo(() => {
    if (!backdateLimitDays || backdateLimitDays <= 0) return null;
    return dayjs().startOf('day').subtract(backdateLimitDays, 'day');
  }, [backdateLimitDays]);

  const [selProjectId, setSelProjectId] = useState<string | undefined>(undefined);
  const [selTaskId, setSelTaskId] = useState<string | undefined>(undefined);

  const selectedProject = useMemo(
    () => (selProjectId ? projects.find((p: IProject) => p.id === selProjectId) || null : null),
    [projects, selProjectId]
  );

  const isDateDisabled = useCallback(
    (current: Dayjs) => {
      if (!current) return false;
      if (minLogDate && current.isBefore(minLogDate, 'day')) return true;
      if (
        selectedProject?.start_date &&
        current.isBefore(dayjs(selectedProject.start_date).startOf('day'), 'day')
      ) {
        return true;
      }
      return false;
    },
    [minLogDate, selectedProject]
  );

  useEffect(() => {
    dispatch(fetchPriorities());
  }, [dispatch]);

  const [tasks, setTasks] = useState<ITaskInProject[]>([]);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [taskSearch, setTaskSearch] = useState('');
  const [tasksRefreshKey, setTasksRefreshKey] = useState(0);
  const [addTaskOpen, setAddTaskOpen] = useState(false);
  const quickEntryRef = useRef<HTMLDivElement>(null);

  const [inputMode, setInputMode] = useState<'Duration' | 'Time Range'>('Duration');
  const [date, setDate] = useState<Dayjs>(dayjs());
  const [timeHours, setTimeHours] = useState<number>(0);
  const [timeMinutes, setTimeMinutes] = useState<number>(30);
  const minutesAutoClearedRef = useRef(false);
  const [startTime, setStartTime] = useState<Dayjs | null>(null);
  const [endTime, setEndTime] = useState<Dayjs | null>(null);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [summary, setSummary] = useState<IMySummary | null>(null);
  const [weekly, setWeekly] = useState<IWeeklyBreakdownDay[]>([]);
  const [recentLogs, setRecentLogs] = useState<IRecentTimeLog[]>([]);
  const [recentLogsLoading, setRecentLogsLoading] = useState(false);


  // Store original task names to restore if drawer closes without saving
  const originalTaskNamesRef = useRef<Map<string, string>>(new Map());

  // Only the latest request may update the rows or clear loading.
  const recentLogsRequestId = useRef(0);

  const refreshRecentLogs = useCallback(async () => {
    const requestId = ++recentLogsRequestId.current;
    setRecentLogsLoading(true);

    try {
      const res = await taskTimeLogsApiService.getRecentTimeLogs(100);

      if (requestId === recentLogsRequestId.current && res.done) {
        setRecentLogs(res.body as IRecentTimeLog[]);
      }
    } catch {
      // Keep the existing rows if the refresh fails.
    } finally {
      if (requestId === recentLogsRequestId.current) {
        setRecentLogsLoading(false);
      }
    }
  }, []);

  const refreshData = useCallback(() => {
    taskTimeLogsApiService.getMySummary()
      .then(res => {
        if (res.done) setSummary(res.body as IMySummary);
      })
      .catch(() => {});

    taskTimeLogsApiService.getMyWeeklyBreakdown()
      .then(res => {
        if (res.done) setWeekly(res.body as IWeeklyBreakdownDay[]);
      })
      .catch(() => setWeekly([]));

    void refreshRecentLogs();
  }, [refreshRecentLogs]);

  useEffect(() => { refreshData(); }, [refreshData]);

  // Real-time task field updates via socket (status, priority, billable, name)
  useEffect(() => {
    if (!socket) return;

    const getLookupData = () => {
      const state = store.getState();
      return {
        statuses: state.taskDrawerReducer.taskFormViewModel?.statuses,
        priorities: state.priorityReducer.priorities,
        drawerPriorities: state.taskDrawerReducer.taskFormViewModel?.priorities,
      };
    };

    const handleTaskNameChange = (data: { id: string; name: string }) => {
      if (!data?.id || !data.name) return;
      patchRecentLogsForTask(setRecentLogs, data.id, {
        task_name: decodeHtmlEntities(data.name),
      });
    };

    const handleTaskStatusChange = (data: ITaskListStatusChangeResponse) => {
      if (!data?.id || data.completed_deps === false || data.phase_guard_blocked) return;
      const { statuses } = getLookupData();
      patchRecentLogsForTask(
        setRecentLogs,
        data.id,
        resolveStatusFields(
          data.status_id,
          statuses,
          data.color_code,
          data.color_code_dark,
          data.statusCategory?.is_done,
          data.status_name
        )
      );
    };

    const handleTaskPriorityChange = (data: ITaskListPriorityChangeResponse) => {
      if (!data?.id) return;
      const { priorities: globalPriorities, drawerPriorities } = getLookupData();
      const priorityList = globalPriorities?.length ? globalPriorities : drawerPriorities || [];
      patchRecentLogsForTask(setRecentLogs, data.id, {
        ...resolvePriorityFields(data.priority_id, priorityList, data.priority_name),
        ...(data.color_code ? { priority_color: data.color_code } : {}),
        ...(data.color_code_dark ? { priority_color_dark: data.color_code_dark } : {}),
      });
    };

    const handleTaskBillableChange = (data: { id: string; billable: boolean; error?: string }) => {
      if (!data?.id || data.error) return;
      patchRecentLogsForTask(setRecentLogs, data.id, { billable: data.billable });
    };

    socket.on(SocketEvents.TASK_NAME_CHANGE.toString(), handleTaskNameChange);
    socket.on(SocketEvents.TASK_STATUS_CHANGE.toString(), handleTaskStatusChange);
    socket.on(SocketEvents.TASK_PRIORITY_CHANGE.toString(), handleTaskPriorityChange);
    socket.on(SocketEvents.TASK_BILLABLE_CHANGE.toString(), handleTaskBillableChange);

    return () => {
      socket.off(SocketEvents.TASK_NAME_CHANGE.toString(), handleTaskNameChange);
      socket.off(SocketEvents.TASK_STATUS_CHANGE.toString(), handleTaskStatusChange);
      socket.off(SocketEvents.TASK_PRIORITY_CHANGE.toString(), handleTaskPriorityChange);
      socket.off(SocketEvents.TASK_BILLABLE_CHANGE.toString(), handleTaskBillableChange);
    };
  }, [socket]);

  // Real-time task field updates: sync with Redux while the Task Drawer is open
  const selectedTaskId = useAppSelector(state => state.taskDrawerReducer.selectedTaskId);
  const showTaskDrawer = useAppSelector(state => state.taskDrawerReducer.showTaskDrawer);
  const taskFormViewModel = useAppSelector(state => state.taskDrawerReducer.taskFormViewModel);
  const taskManagementEntities = useAppSelector(state => state.taskManagement.entities);

  // Capture original task name when drawer opens
  useEffect(() => {
    if (showTaskDrawer && selectedTaskId) {
      // Find the original task name from our local state
      const logInList = recentLogs.find(l => l.task_id === selectedTaskId);
      const originalName = logInList?.task_name;
      
      if (originalName && !originalTaskNamesRef.current.has(selectedTaskId)) {
        originalTaskNamesRef.current.set(selectedTaskId, originalName);
      }
    } else if (!showTaskDrawer && selectedTaskId) {
      // Drawer closed - restore original name if current name is empty or invalid
      const originalName = originalTaskNamesRef.current.get(selectedTaskId);
      if (originalName) {
        const currentTask = taskManagementEntities[selectedTaskId];
        const currentName = taskFormViewModel?.task?.name || currentTask?.title;
        
        // If current name is empty or whitespace-only, restore the original
        if (!currentName || !currentName.trim()) {
          setRecentLogs(prevLogs =>
            prevLogs.map(log =>
              log.task_id === selectedTaskId ? { ...log, task_name: originalName } : log
            )
          );
        }
        
        // Clean up the stored original name
        originalTaskNamesRef.current.delete(selectedTaskId);
      }
    }
  }, [showTaskDrawer, selectedTaskId, recentLogs, taskFormViewModel, taskManagementEntities]);

  // Real-time sync: Update list as user types, but show original name if empty
  const currentTaskName = useMemo(() => {
    if (!selectedTaskId || !showTaskDrawer) return null;
    
    const drawerTaskName = taskFormViewModel?.task?.name;
    const taskEntity = taskManagementEntities[selectedTaskId];
    const taskName = drawerTaskName !== undefined ? drawerTaskName : (taskEntity?.title || null);
    
    // If the name is empty or whitespace-only, return a special marker
    if (!taskName || !taskName.trim()) {
      return '__EMPTY__';
    }
    
    return taskName;
  }, [selectedTaskId, showTaskDrawer, taskFormViewModel?.task?.name, taskManagementEntities]);

  useEffect(() => {
    if (!selectedTaskId || !currentTaskName) return;

    // If name is empty, show the original name
    if (currentTaskName === '__EMPTY__') {
      const originalName = originalTaskNamesRef.current.get(selectedTaskId);
      if (originalName) {
        setRecentLogs(prevLogs =>
          prevLogs.map(log =>
            log.task_id === selectedTaskId ? { ...log, task_name: originalName } : log
          )
        );
      }
      return;
    }

    // Normal case: update with the current name
    const decodedName = decodeHtmlEntities(currentTaskName);

    setRecentLogs(prevLogs =>
      prevLogs.map(log =>
        log.task_id === selectedTaskId ? { ...log, task_name: decodedName } : log
      )
    );
  }, [selectedTaskId, currentTaskName]);

  // Sync status, priority, and billable from the open Task Drawer
  const drawerTask = showTaskDrawer ? taskFormViewModel?.task : null;
  const drawerStatuses = taskFormViewModel?.statuses;
  const drawerPriorities = taskFormViewModel?.priorities;

  useEffect(() => {
    if (!showTaskDrawer || !selectedTaskId || !drawerTask || drawerTask.id !== selectedTaskId) return;

    const status = drawerStatuses?.find(item => item.id === drawerTask.status_id);
    const priorityId = drawerTask.priority_id;
    const priority =
      priorities.find(item => item.id === priorityId) ||
      drawerPriorities?.find(item => item.id === priorityId);

    patchRecentLogsForTask(setRecentLogs, selectedTaskId, {
      ...(status?.name ? { status_name: status.name } : {}),
      ...(drawerTask.status_color ? { status_color: toSolidTagColor(drawerTask.status_color) } : {}),
      ...(drawerTask.status_color_dark ? { status_color_dark: toSolidTagColor(drawerTask.status_color_dark) } : {}),
      ...(priority?.name ? { priority_name: priority.name } : {}),
      ...(priority?.color_code ? { priority_color: priority.color_code } : {}),
      ...(priority?.color_code_dark ? { priority_color_dark: priority.color_code_dark } : {}),
      ...(drawerTask.billable !== undefined ? { billable: drawerTask.billable } : {}),
    });
  }, [
    showTaskDrawer,
    selectedTaskId,
    drawerTask?.status_id,
    drawerTask?.status_color,
    drawerTask?.status_color_dark,
    drawerTask?.priority_id,
    drawerTask?.billable,
    drawerStatuses,
    drawerPriorities,
    priorities,
  ]);

  useEffect(() => {
    let cancelled = false;
    setTasks([]);
    if (!selProjectId) {
      setTasksLoading(false);
      return;
    }
    setTasksLoading(true);
    taskTimeLogsApiService
      .getMyTasksInProject(selProjectId, taskSearch || undefined)
      .then(res => { if (!cancelled && res.done) setTasks(res.body as ITaskInProject[]); })
      .catch(() => { if (!cancelled) setTasks([]); })
      .finally(() => { if (!cancelled) setTasksLoading(false); });
    return () => { cancelled = true; };
  }, [selProjectId, taskSearch, tasksRefreshKey]);

  const projectOptions = projects.map((p: IProject) => ({
    value: p.id,
    label: decodeHtmlEntities(p.name),
  }));
  const taskOptions = tasks.map(t => ({ value: t.id, label: decodeHtmlEntities(t.name) }));

  const overnightSplitInfo = useMemo(() => {
    if (inputMode !== 'Time Range' || !startTime || !endTime || !date) return null;
    return computeTimeRangeSplits(date, startTime, endTime);
  }, [inputMode, startTime, endTime, date]);

  const loggedSeconds = useMemo(() => {
    if (inputMode === 'Duration') {
      return Math.max(0, timeHours) * 3600 + Math.max(0, Math.min(59, timeMinutes)) * 60;
    }
    if (!startTime || !endTime || !date) return 0;
    return overnightSplitInfo ? overnightSplitInfo.totalSeconds : 0;
  }, [inputMode, timeHours, timeMinutes, startTime, endTime, date, overnightSplitInfo]);

  const isFormValid = useMemo(() => {
    if (!selProjectId || !selTaskId || !date || loggedSeconds <= 0) return false;
    if (selectedProject?.start_date && date.isBefore(dayjs(selectedProject.start_date).startOf('day'), 'day')) return false;
    if (inputMode === 'Time Range' && (!startTime || !endTime)) return false;
    return true;
  }, [selProjectId, selTaskId, date, loggedSeconds, inputMode, startTime, endTime, selectedProject]);

  const handleProjectChange = (projectId: string) => {
    setSelProjectId(projectId);
    setSelTaskId(undefined);
    setTaskSearch('');
  };

  const handleSubmit = async () => {
    if (!isFormValid || !selTaskId) return;

    if (
      selectedProject?.start_date &&
      date.isBefore(dayjs(selectedProject.start_date).startOf('day'), 'day')
    ) {
      notification.warning({
        key: 'home-log-time-project-start-date',
        message: t('logTime.projectStartDateError', {
          date: dayjs(selectedProject.start_date).format('MMM DD, YYYY'),
          defaultValue: 'Time cannot be logged before the project start date ({{date}})',
        }),
      });
      return;
    }
    setSubmitting(true);
    try {
      if (
        inputMode === 'Time Range' &&
        startTime &&
        endTime &&
        overnightSplitInfo &&
        overnightSplitInfo.splits.length > 0
      ) {
        if (overnightSplitInfo.splits.length > 1) {
          await taskTimeLogsApiService.create({
            id: selTaskId,
            entries: overnightSplitInfo.splits.map(split => ({
              id: selTaskId,
              project_id: selProjectId,
              formatted_start: split.formatted_start,
              seconds_spent: split.seconds_spent,
              description: notes || undefined,
            })),
          });
        } else {
          await taskTimeLogsApiService.create({
            id: selTaskId,
            project_id: selProjectId,
            formatted_start: overnightSplitInfo.splits[0].formatted_start,
            seconds_spent: overnightSplitInfo.splits[0].seconds_spent,
            description: notes || undefined,
          });
        }
      } else {
        const now = dayjs().second(0).millisecond(0);
        const formattedStart = dayjs(date)
          .hour(now.hour())
          .minute(now.minute())
          .second(0)
          .millisecond(0)
          .toISOString();

        await taskTimeLogsApiService.create({
          id: selTaskId,
          project_id: selProjectId,
          formatted_start: formattedStart,
          seconds_spent: loggedSeconds,
          description: notes || undefined,
        });
      }

      setTimeHours(0);
      setTimeMinutes(30);
      minutesAutoClearedRef.current = false;
      setStartTime(null);
      setEndTime(null);
      setNotes('');
      refreshData();
     } catch {
      // The API client interceptor already toasted the error message via alertService.
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenTask = useCallback(
    (record: IRecentTimeLog) => {
      if (!record.task_id) return;
      const allTaskIds = Array.from(new Set(recentLogs.map(l => l.task_id).filter(Boolean)));
      const currentIndex = allTaskIds.indexOf(record.task_id);

      // Pre-populate Redux with available task data to prevent loading flash
      dispatch(updateTask({
        id: record.task_id,
        title: decodeHtmlEntities(record.task_name),
        projectId: record.project_id,
      } as Partial<Task> as Task));

      dispatch(
        setNavigationContext({
          taskIds: allTaskIds,
          currentIndex: currentIndex >= 0 ? currentIndex : 0,
          sourceView: 'home',
          projectId: record.project_id || null,
        })
      );

      dispatch(setSelectedTaskId(record.task_id));
      dispatch(fetchTask({ taskId: record.task_id, projectId: record.project_id }));
      dispatch(setProjectId(record.project_id));
      dispatch(setTargetDrawerTab('timeLog'));
      dispatch(setShowTaskDrawer(true));
    },
    [dispatch, recentLogs]
  );

  // ---- The one time box: "1h30", "90m", "1.5", "1:30" (a length) or "9:00-10:30" (a range) ----
  const [timeText, setTimeText] = useState('30m');
  const timeInputRef = useRef<InputRef>(null);

  const applyTimeText = (text: string) => {
    setTimeText(text);
    const parsed = parseTimeText(text);
    if (!parsed) return;
    if (parsed.kind === 'range') {
      setInputMode('Time Range');
      setStartTime(date.hour(parsed.start[0]).minute(parsed.start[1]).second(0).millisecond(0));
      setEndTime(date.hour(parsed.end[0]).minute(parsed.end[1]).second(0).millisecond(0));
    } else {
      setInputMode('Duration');
      setTimeHours(Math.floor(parsed.minutes / 60));
      setTimeMinutes(parsed.minutes % 60);
    }
  };

  /** +15m / +30m / +1h: adds to what is there now (a range becomes its length). */
  const addMinutes = (minutes: number) => {
    const total = Math.floor(loggedSeconds / 60) + minutes;
    setInputMode('Duration');
    setTimeHours(Math.floor(total / 60));
    setTimeMinutes(total % 60);
    setTimeText(formatMinutes(total));
  };

  const timeHint = (() => {
    if (!timeText.trim()) return null;
    if (!parseTimeText(timeText)) return t('logTime.timeNotUnderstood', { defaultValue: 'Try 1h30, 90m or 9:00-10:30' });
    if (inputMode === 'Time Range' && startTime && endTime) {
      return `${startTime.format('HH:mm')} – ${endTime.format('HH:mm')} · ${formatMinutes(Math.floor(loggedSeconds / 60))}`;
    }
    return null;
  })();

  /** ▶ on an entry: the same task again, ready for a new time. */
  const logAgain = (log: IRecentTimeLog) => {
    setSelProjectId(log.project_id);
    setSelTaskId(log.task_id);
    setTaskSearch('');
    quickEntryRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    requestAnimationFrame(() => timeInputRef.current?.focus({ cursor: 'all' }));
  };

  const [modal, modalContextHolder] = Modal.useModal();
  const deleteLog = (log: IRecentTimeLog) =>
    modal.confirm({
      title: t('logTime.deleteEntry', { defaultValue: 'Delete this time entry?' }),
      okText: t('logTime.delete', { defaultValue: 'Delete' }),
      okButtonProps: { danger: true },
      cancelText: t('logTime.cancel', { defaultValue: 'Cancel' }),
      onOk: async () => {
        await taskTimeLogsApiService.delete(log.id, log.task_id);
        refreshData();
      },
    });

  // ---- Entries: this week, last week or all, grouped by day ----
  const [entryRange, setEntryRange] = useState<'week' | 'last' | 'all'>('week');
  const weekStart = dayjs().startOf('isoWeek');
  const entryDays = useMemo(() => {
    const from = entryRange === 'week' ? weekStart : entryRange === 'last' ? weekStart.subtract(1, 'week') : null;
    const to = entryRange === 'last' ? weekStart : null;
    const groups: { key: string; logs: IRecentTimeLog[]; seconds: number }[] = [];
    recentLogs.forEach(log => {
      const when = dayjs(log.created_at);
      if (from && when.isBefore(from)) return;
      if (to && !when.isBefore(to)) return;
      const key = when.format('YYYY-MM-DD');
      let group = groups.find(item => item.key === key);
      if (!group) {
        group = { key, logs: [], seconds: 0 };
        groups.push(group);
      }
      group.logs.push(log);
      group.seconds += Number(log.time_spent || 0);
    });
    return groups.sort((a, b) => (a.key < b.key ? 1 : -1));
    // weekStart is today's week; it only changes at midnight on Monday.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recentLogs, entryRange]);

  const dayLabel = (key: string) => {
    const day = dayjs(key);
    if (day.isSame(dayjs(), 'day')) return t('logTime.today', { defaultValue: 'Today' });
    if (day.isSame(dayjs().subtract(1, 'day'), 'day')) return t('logTime.yesterday', { defaultValue: 'Yesterday' });
    return new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric' }).format(day.toDate());
  };

  // ---- The week strip: Monday to Sunday, from the weekly breakdown ----
  const weekDays = useMemo(
    () =>
      Array.from({ length: 7 }, (_, index) => {
        const day = weekStart.add(index, 'day');
        const found =
          weekly.find(item => dayjs(item.day).isValid() && dayjs(item.day).isSame(day, 'day')) ??
          (weekly.length === 7 && !dayjs(weekly[index]?.day).isValid() ? weekly[index] : undefined);
        return {
          day,
          billable: Number(found?.billable || 0),
          nonBillable: Number(found?.non_billable || 0),
        };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [weekly]
  );
  const barMax = Math.max(DAY_TARGET_SECONDS * 1.25, ...weekDays.map(day => day.billable + day.nonBillable));

  const jumpToDay = (key: string) => {
    if (entryRange === 'last' || entryRange === 'all') setEntryRange('week');
    requestAnimationFrame(() =>
      document.getElementById(`log-day-${key}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    );
  };

  const projectStartsLater =
    selectedProject?.start_date && dayjs(selectedProject.start_date).isAfter(dayjs(), 'day');
  const todaySeconds = Number(summary?.today_total || 0);
  const weekSeconds = Number(summary?.week_total || 0);
  const weekBillable = Number(summary?.week_billable || 0);
  const weekNonBillable = Number(summary?.week_non_billable || 0);
  const pct = (part: number, whole: number) => `${Math.min(100, (part / whole) * 100)}%`;

  return (
    <div className={`home-page log-time${themeMode === 'dark' ? ' home-page--dark' : ''}`}>
      {modalContextHolder}
      <header className="log-time__head">
        <div>
          <h1 className="home-header__hello">{t('logTime.pageTitle', { defaultValue: 'Log Time' })}</h1>
          <p className="log-time__sub">
            {t('logTime.thisWeekSummary', { defaultValue: 'This week' })}{' '}
            <b>{formatMinutes(Math.floor(weekSeconds / 60))}</b>{' '}
            {t('logTime.ofTarget', { defaultValue: 'of {{target}}', target: formatMinutes(WEEK_TARGET_SECONDS / 60) })}
            {weekBillable > 0 &&
              ` · ${t('logTime.billableAmount', { defaultValue: '{{amount}} billable', amount: formatMinutes(Math.floor(weekBillable / 60)) })}`}
          </p>
        </div>
        <button type="button" className="log-time__btn" onClick={() => navigate('/worklenz/time-entries')}>
          {t('logTime.allEntries', { defaultValue: 'All time entries' })}
          <ArrowRight size={15} aria-hidden />
        </button>
      </header>

      {/* ---- The entry bar ---- */}
      <section ref={quickEntryRef} className="home-panel log-time__entry" aria-label={t('logTime.quickEntryTitle', { defaultValue: 'Quick Time Entry' })}>
        <div className="log-time__pick">
          <Select
            className="log-time__project"
            classNames={{ popup: { root: 'quick-entry-dropdown' } }}
            styles={{ popup: { root: quickEntryDropdownStyle } }}
            showSearch
            variant="borderless"
            popupMatchSelectWidth={260}
            placeholder={t('logTime.projectPlaceholder', { defaultValue: 'Select project' })}
            optionFilterProp="label"
            options={projectOptions}
            value={selProjectId}
            onChange={handleProjectChange}
            suffixIcon={null}
          />
          <Select
            className="log-time__task"
            showSearch
            variant="borderless"
            styles={{ popup: { root: quickEntryDropdownStyle } }}
            popupMatchSelectWidth={340}
            placeholder={
              selProjectId
                ? t('logTime.taskPlaceholder', { defaultValue: 'Select task' })
                : t('logTime.taskDisabledPlaceholder', { defaultValue: 'Select a project first' })
            }
            disabled={!selProjectId}
            loading={tasksLoading}
            filterOption={false}
            onSearch={setTaskSearch}
            options={taskOptions}
            value={selTaskId}
            onChange={setSelTaskId}
            notFoundContent={
              tasksLoading
                ? t('logTime.taskSearching', { defaultValue: 'Searching...' })
                : t('logTime.noTasksFound', { defaultValue: 'No tasks found' })
            }
            popupRender={menu => (
              <>
                {menu}
                <div style={{ borderTop: `1px solid ${token.colorBorderSecondary}`, padding: '6px 8px' }}>
                  <Button
                    type="link"
                    size="small"
                    disabled={!selProjectId}
                    onClick={() => setAddTaskOpen(true)}
                    style={{ padding: 0 }}
                  >
                    {t('logTime.addNewTask', { defaultValue: '+ Add New Task' })}
                  </Button>
                </div>
              </>
            )}
          />
        </div>

        <Input
          className="log-time__note"
          variant="borderless"
          placeholder={t('logTime.workDescriptionPlaceholder', { defaultValue: 'What did you work on?' })}
          value={notes}
          onChange={event => setNotes(event.target.value)}
          onPressEnter={() => isFormValid && handleSubmit()}
          aria-label={t('logTime.workDescriptionLabel', { defaultValue: 'Description' })}
        />

        <span className="log-time__sep" aria-hidden />

        <DatePicker
          className="log-time__date"
          variant="borderless"
          value={date}
          onChange={value => value && setDate(value)}
          disabledDate={isDateDisabled}
          allowClear={false}
          suffixIcon={null}
          format={value => (value.isSame(dayjs(), 'day') ? t('logTime.today', { defaultValue: 'Today' }) : value.format('ddd, MMM D'))}
          aria-label={t('logTime.dateLabel', { defaultValue: 'Date' })}
        />

        <span className="log-time__sep" aria-hidden />

        <div className="log-time__time">
          <Input
            ref={timeInputRef}
            className="log-time__time-input"
            variant="borderless"
            value={timeText}
            onChange={event => applyTimeText(event.target.value)}
            onPressEnter={() => isFormValid && handleSubmit()}
            placeholder="1h30"
            aria-label={t('logTime.timeLabel', { defaultValue: 'Time (length or range)' })}
          />
          <div className="log-time__quick">
            {[15, 30, 60].map(minutes => (
              <button key={minutes} type="button" onClick={() => addMinutes(minutes)}>
                +{formatMinutes(minutes)}
              </button>
            ))}
          </div>
        </div>

        <Button className="log-time__submit" type="primary" loading={submitting} disabled={!isFormValid} onClick={handleSubmit}>
          {t('logTime.submitButton', { defaultValue: 'Log Time' })}
        </Button>
        {socket && selTaskId && <HomeTimerButton taskId={selTaskId} variant="row" />}
      </section>

      <p className={`log-time__hint${timeHint && !parseTimeText(timeText) ? ' is-error' : ''}`}>
        {timeHint ??
          t('logTime.timeHint', {
            defaultValue: 'Type a length (1h30, 90m) or a range (9:00-10:30). Enter logs it.',
          })}
      </p>

      {projectStartsLater && (
        <Alert
          type="warning"
          showIcon
          className="log-time__alert"
          message={t('logTime.projectNotStartedWarningTitle', { defaultValue: 'Project has not started yet' })}
          description={t('logTime.projectNotStartedWarningDesc', {
            date: dayjs(selectedProject?.start_date).format('MMM DD, YYYY'),
            defaultValue:
              'This project is scheduled to start on {{date}}. Time cannot be logged before the project start date.',
          })}
        />
      )}

      {/* ---- This week ---- */}
      <div className="log-time__top">
        <section className="home-panel log-time__week" aria-label={t('logTime.thisWeek', { defaultValue: 'This Week' })}>
          {weekDays.map(({ day, billable, nonBillable }) => {
            const total = billable + nonBillable;
            const key = day.format('YYYY-MM-DD');
            const isToday = day.isSame(dayjs(), 'day');
            return (
              <button
                key={key}
                type="button"
                className={`log-time__day${isToday ? ' is-today' : ''}${day.isAfter(dayjs(), 'day') ? ' is-future' : ''}`}
                onClick={() => jumpToDay(key)}
                disabled={!total}
                aria-label={`${new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(day.toDate())}: ${formatMinutes(Math.floor(total / 60))}`}
              >
                <span>
                  {isToday
                    ? t('logTime.today', { defaultValue: 'Today' })
                    : new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(day.toDate())}
                </span>
                <span className="log-time__bar" aria-hidden>
                  <i className="log-time__goal" style={{ bottom: pct(DAY_TARGET_SECONDS, barMax) }} />
                  <i className="is-billable" style={{ height: pct(billable, barMax) }} />
                  <i className="is-other" style={{ height: pct(nonBillable, barMax) }} />
                </span>
                <b>{total ? formatMinutes(Math.floor(total / 60)) : '—'}</b>
              </button>
            );
          })}
        </section>

        <section className="home-panel log-time__stats">
          <div>
            <small>{t('logTime.today', { defaultValue: 'Today' })}</small>
            <b>
              {formatMinutes(Math.floor(todaySeconds / 60))}
              <em>{t('logTime.ofTarget', { defaultValue: 'of {{target}}', target: formatMinutes(DAY_TARGET_SECONDS / 60) })}</em>
            </b>
            <span className="log-time__track">
              <i className="is-billable" style={{ width: pct(todaySeconds, DAY_TARGET_SECONDS) }} />
            </span>
          </div>
          <div>
            <small>{t('logTime.thisWeek', { defaultValue: 'This Week' })}</small>
            <b>
              {formatMinutes(Math.floor(weekSeconds / 60))}
              <em>{t('logTime.ofTarget', { defaultValue: 'of {{target}}', target: formatMinutes(WEEK_TARGET_SECONDS / 60) })}</em>
            </b>
            <span className="log-time__track">
              <i className="is-billable" style={{ width: pct(weekBillable, WEEK_TARGET_SECONDS) }} />
              <i className="is-other" style={{ width: pct(weekNonBillable, WEEK_TARGET_SECONDS) }} />
            </span>
            <span className="log-time__legend">
              <span>
                <i className="is-billable" />
                {t('logTime.billableLegend', { defaultValue: 'Billable' })} {formatMinutes(Math.floor(weekBillable / 60))}
              </span>
              <span>
                <i className="is-other" />
                {t('logTime.nonBillableLegend', { defaultValue: 'Non-Billable' })} {formatMinutes(Math.floor(weekNonBillable / 60))}
              </span>
            </span>
          </div>
        </section>
      </div>

      {/* ---- Entries, by day ---- */}
      <section className="home-panel log-time__entries">
        <div className="log-time__entries-head">
          <h2>{t('logTime.entries', { defaultValue: 'Entries' })}</h2>
          <div className="log-time__range" role="group">
            {(['week', 'last', 'all'] as const).map(range => (
              <button key={range} type="button" aria-pressed={entryRange === range} onClick={() => setEntryRange(range)}>
                {range === 'week'
                  ? t('logTime.rangeThisWeek', { defaultValue: 'This week' })
                  : range === 'last'
                    ? t('logTime.rangeLastWeek', { defaultValue: 'Last week' })
                    : t('logTime.rangeAll', { defaultValue: 'All' })}
              </button>
            ))}
          </div>
        </div>

        {recentLogsLoading && recentLogs.length === 0 ? (
          <Skeleton active paragraph={{ rows: 4 }} title={false} />
        ) : entryDays.length === 0 ? (
          <div className="log-time__empty">
            <b>{t('logTime.emptyTitle', { defaultValue: 'No time logged yet' })}</b>
            <span>{t('logTime.emptyHint', { defaultValue: 'Log your first entry in the bar above.' })}</span>
          </div>
        ) : (
          entryDays.map(group => (
            <div key={group.key} id={`log-day-${group.key}`} className="log-time__group">
              <div className="log-time__day-head">
                <span>{dayLabel(group.key)}</span>
                <b>{formatMinutes(Math.floor(group.seconds / 60))}</b>
              </div>
              {group.logs.map(log => (
                <div key={log.id} className="log-time__row">
                  <Tooltip title={log.status_name}>
                    <span
                      className={`log-time__status${log.is_done ? ' is-done' : ''}`}
                      style={{ '--status': (themeMode === 'dark' ? log.status_color_dark : log.status_color) || undefined } as React.CSSProperties}
                      aria-label={log.status_name}
                    />
                  </Tooltip>
                  <button type="button" className="log-time__what" onClick={() => handleOpenTask(log)}>
                    <b>{decodeHtmlEntities(log.task_name)}</b>
                    {log.description && <span>{log.description}</span>}
                  </button>
                  <span className="log-time__project-name">
                    <i style={{ background: log.project_color || 'var(--home-accent)' }} />
                    {decodeHtmlEntities(log.project_name)}
                  </span>
                  <span className="log-time__at">{dayjs(log.created_at).format('HH:mm')}</span>
                  <span className={`log-time__bill${log.billable ? '' : ' is-no'}`}>
                    {log.billable
                      ? t('logTime.billableLegend', { defaultValue: 'Billable' })
                      : t('logTime.notBillable', { defaultValue: 'Not billable' })}
                  </span>
                  <span className="log-time__dur">{formatMinutes(Math.floor(Number(log.time_spent || 0) / 60))}</span>
                  <span className="log-time__acts">
                    <Tooltip title={t('logTime.logAgain', { defaultValue: 'Log this task again' })}>
                      <button type="button" onClick={() => logAgain(log)} aria-label={t('logTime.logAgain', { defaultValue: 'Log this task again' })}>
                        <RotateCcw size={14} aria-hidden />
                      </button>
                    </Tooltip>
                    <Dropdown
                      trigger={['click']}
                      placement="bottomRight"
                      menu={{
                        items: [
                          {
                            key: 'open',
                            icon: <Pencil size={14} aria-hidden />,
                            label: t('logTime.editInTask', { defaultValue: 'Edit in task' }),
                            onClick: () => handleOpenTask(log),
                          },
                          { type: 'divider' as const },
                          {
                            key: 'delete',
                            danger: true,
                            icon: <Trash2 size={14} aria-hidden />,
                            label: t('logTime.delete', { defaultValue: 'Delete' }),
                            onClick: () => deleteLog(log),
                          },
                        ],
                      }}
                    >
                      <button type="button" aria-label={t('logTime.moreActions', { defaultValue: 'More actions' })}>
                        <MoreHorizontal size={15} aria-hidden />
                      </button>
                    </Dropdown>
                  </span>
                </div>
              ))}
            </div>
          ))
        )}
      </section>

      <HomeAddTaskModal
        open={addTaskOpen}
        defaultDate={null}
        defaultProjectId={selProjectId}
        onTaskCreated={task => {
          if (task.project_id) handleProjectChange(task.project_id);
          if (task.id) setSelTaskId(task.id);
          setTaskSearch('');
          setTasksRefreshKey(value => value + 1);
        }}
        onClose={() => setAddTaskOpen(false)}
      />
    </div>
  );
};

export default HomeLogTime;
