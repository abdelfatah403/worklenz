import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Building2,
  CalendarOff,
  Clock,
  FolderKanban,
  Plus,
  ReceiptText,
  SquareCheckBig,
  ListTodo,
  UserPlus,
  Users,
  type LucideIcon,
} from 'lucide-react';
import MobileSheet from '@/components/mobile-nav/MobileSheet';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAuthService } from '@/hooks/useAuth';
import { useOrganizationPermission } from '@/hooks/useOrganizationPermission';
import { ORGANIZATION_PERMISSIONS } from '@/types/admin-center/permission-schemes.types';
import { useMixpanelTracking } from '@/hooks/useMixpanelTracking';
import { useTranslation } from 'react-i18next';
import { toggleInviteMemberDrawer } from '../../settings/member/memberSlice';
import { toggleAddClientDrawer } from '@/features/clients-portal/clients/clients-slice';
import { evt_projects_create_click } from '@/shared/worklenz-analytics-events';
import { LogTimeModal } from '@/components/time-entries/LogTimeModal';
import { AddExpenseModal } from '@/components/expenses/AddExpenseModal';
import { CreateProjectModal } from '@/components/projects/create-project-modal/create-project-modal';
import HomeAddTaskModal from '@/pages/home/task-list/HomeAddTaskModal';
import { openQuickTodo } from '@/pages/home/todo-list/TodoQuickCapture';
import AddGuestModal from '@/components/common/add-guest/AddGuestModal';
import TimeOffCalendar from '@/components/schedule/task-timeline/TimeOffCalendar';
import { IMyTask } from '@/types/home/my-tasks.types';
import {
  setSelectedTaskId,
  setShowTaskDrawer,
  fetchTask,
} from '@/features/task-drawer/task-drawer.slice';
import { setProjectId } from '@/features/project/project.slice';
import useIsProjectManager from '@/hooks/useIsProjectManager';
import '../header.css';

const ICONS: Record<string, LucideIcon> = {
  'new-task': SquareCheckBig,
  'new-todo': ListTodo,
  'log-time': Clock,
  'mark-time-off': CalendarOff,
  'new-project': FolderKanban,
  'new-client': Building2,
  'add-expense': ReceiptText,
  'add-guest': Users,
  'invite-member': UserPlus,
};

interface QuickActionItem {
  key: string;
  label: string;
  disabled?: boolean;
}

interface QuickActionButtonProps {
  canInviteMembers?: boolean;
  isInviteRestricted?: boolean;
  isGuest?: boolean;
  /** Phones: a plain plus button whose actions slide up from the bottom. */
  asSheet?: boolean;
}

const QuickActionButton: React.FC<QuickActionButtonProps> = ({
  canInviteMembers = false,
  isInviteRestricted = false,
  isGuest = false,
  asSheet = false,
}) => {
  const { t } = useTranslation('navbar');
  const dispatch = useAppDispatch();
  const authService = useAuthService();
  const { trackMixpanelEvent } = useMixpanelTracking();
  const isOwnerOrAdmin = authService.isOwnerOrAdmin();
  const { hasPermission: hasCreateProjectsPermission } = useOrganizationPermission(
    ORGANIZATION_PERMISSIONS.CREATE_PROJECTS
  );
  const isProjectManager = useIsProjectManager();

  const [open, setOpen] = useState(false);
  const [logTimeOpen, setLogTimeOpen] = useState(false);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [createProjectOpen, setCreateProjectOpen] = useState(false);
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [guestModalOpen, setGuestModalOpen] = useState(false);
  const [timeOffOpen, setTimeOffOpen] = useState(false);
  const currentSession = authService.getCurrentSession();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (asSheet) return; // the sheet closes itself, and isn't inside `ref`
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [asSheet]);

  const ALL_ITEMS = useMemo<QuickActionItem[]>(() => [
    { key: 'new-task',      label: t('quickActions.task', { defaultValue: 'New Task' }) },
    { key: 'new-todo',      label: t('quickActions.todo') },
    { key: 'log-time',      label: t('quickActions.logTime', { defaultValue: 'Log Time' }) },
    { key: 'mark-time-off', label: t('quickActions.markTimeOff', { defaultValue: 'Mark Time Off' }) },
    { key: 'new-project',   label: t('quickActions.project', { defaultValue: 'New Project' }) },
    { key: 'new-client',    label: t('quickActions.client', { defaultValue: 'New Client' }) },
    { key: 'add-expense',   label: t('quickActions.addExpense', { defaultValue: 'Add Expense' }) },
    { key: 'add-guest',     label: t('quickActions.addGuest', { defaultValue: 'Add Guest' }) },
  ], [t]);

  const MEMBER_ITEMS = useMemo<QuickActionItem[]>(() => [
    { key: 'new-task',      label: t('quickActions.task', { defaultValue: 'New Task' }) },
    { key: 'new-todo',      label: t('quickActions.todo') },
    { key: 'log-time',      label: t('quickActions.logTime', { defaultValue: 'Log Time' }) },
    { key: 'mark-time-off', label: t('quickActions.markTimeOff', { defaultValue: 'Mark Time Off' }) },
  ], [t]);

  const PM_ITEMS = useMemo<QuickActionItem[]>(
    () => [
      ...MEMBER_ITEMS,
      {
        key: 'add-guest',
        label: t('quickActions.addGuest', { defaultValue: 'Add Guest' }),
      },
    ],
    [MEMBER_ITEMS, t]
  );

  // Hide the New button for guest users after all hooks have run.
  if (isGuest) {
    return null;
  }

  const handleAction = (key: string) => {
    setOpen(false);
    switch (key) {
      case 'new-project':
        trackMixpanelEvent(evt_projects_create_click);
        setCreateProjectOpen(true);
        break;
      case 'new-task':
        setTaskModalOpen(true);
        break;
      case 'new-todo':
        openQuickTodo();
        break;
      case 'new-client':
        dispatch(toggleAddClientDrawer());
        break;
      case 'log-time':
        setLogTimeOpen(true);
        break;
      case 'mark-time-off':
        setTimeOffOpen(true);
        break;
      case 'add-expense':
        setExpenseOpen(true);
        break;
      case 'add-guest':
        setGuestModalOpen(true);
        break;
      case 'invite-member':
        if (isInviteRestricted) return;
        dispatch(toggleInviteMemberDrawer());
        break;
    }
  };

  // Mirrors TasksList.tsx's handleTaskCreated — after the modal creates a task, open the drawer for it
  const handleTaskCreated = (task: IMyTask) => {
    if (!task?.id) return;
    dispatch(setSelectedTaskId(task.id));
    dispatch(fetchTask({ taskId: task.id, projectId: task.project_id || '' }));
    dispatch(setProjectId(task.project_id || ''));
    dispatch(setShowTaskDrawer(true));
  };

  const baseItems = isOwnerOrAdmin ? ALL_ITEMS : isProjectManager ? PM_ITEMS : MEMBER_ITEMS;
  const items =
    !isOwnerOrAdmin && hasCreateProjectsPermission
      ? [
          ...baseItems,
          {
            key: 'new-project',
            label: t('quickActions.project', { defaultValue: 'New Project' }),
          },
        ]
      : baseItems;
  const allItems: QuickActionItem[] = canInviteMembers
    ? [
        ...items,
        {
          key: 'invite-member',
          label: t('quickActions.inviteMember', { defaultValue: 'Invite Member' }),
          disabled: isInviteRestricted,
        },
      ]
    : items;

  const newLabel = t('quickActions.new', { defaultValue: 'New' });

  const row = (item: QuickActionItem, className: string, labelClassName: string) => {
    const Icon = ICONS[item.key];
    return (
      <button
        key={item.key}
        type="button"
        className={className}
        disabled={item.disabled}
        onClick={() => handleAction(item.key)}
      >
        <Icon />
        <span className={labelClassName}>{item.label}</span>
      </button>
    );
  };

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      {asSheet ? (
        <>
          <button
            type="button"
            className="mobile-header__new"
            aria-label={newLabel}
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => setOpen(true)}
          >
            <span>
              <Plus size={19} strokeWidth={2.4} />
            </span>
          </button>
          <MobileSheet open={open} title={newLabel} onClose={() => setOpen(false)}>
            {allItems.map(item =>
              row(item, 'mobile-nav-sheet__row', 'mobile-nav-sheet__label')
            )}
          </MobileSheet>
        </>
      ) : (
        <>
          <button
            type="button"
            className="header-new"
            aria-label={newLabel}
            aria-expanded={open}
            onClick={() => setOpen(value => !value)}
          >
            <Plus size={17} strokeWidth={2.4} />
            <span>{newLabel}</span>
          </button>
          {open && (
            <div className="header-menu header-menu--new">
              {allItems.map(item => (
                <React.Fragment key={item.key}>
                  {item.key === 'invite-member' && <hr />}
                  {row(item, 'header-menu__row', 'header-menu__label')}
                </React.Fragment>
              ))}
            </div>
          )}
        </>
      )}

      <LogTimeModal
        open={logTimeOpen}
        onClose={() => setLogTimeOpen(false)}
        onSuccess={() => {}}
      />

      <AddExpenseModal
        open={expenseOpen}
        onClose={() => setExpenseOpen(false)}
        onSuccess={() => {}}
      />

      <CreateProjectModal
        open={createProjectOpen}
        onClose={() => setCreateProjectOpen(false)}
      />

      <HomeAddTaskModal
        open={taskModalOpen}
        defaultDate={null}
        onClose={() => setTaskModalOpen(false)}
        onTaskCreated={handleTaskCreated}
      />

      <AddGuestModal
        open={guestModalOpen}
        onClose={() => setGuestModalOpen(false)}
      />

      <TimeOffCalendar
        members={[
          {
            id: currentSession?.team_member_id || '',
            name: currentSession?.name || '',
            email: currentSession?.email,
          },
        ].filter(m => !!m.id)}
        visible={timeOffOpen}
        onClose={() => setTimeOffOpen(false)}
        preselectedMemberId={currentSession?.team_member_id || null}
      />
    </div>
  );
};

export default QuickActionButton;
