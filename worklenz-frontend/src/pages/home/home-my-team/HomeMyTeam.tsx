import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import dayjs from 'dayjs';
import {
  AlertCircle,
  CalendarClock,
  Download,
  Mail,
  MoreHorizontal,
  Play,
  Plus,
  Search,
  Sun,
  Users,
} from 'lucide-react';
import {
  Dropdown,
  Input,
  Popconfirm,
  MenuProps,
  message,
  Segmented,
  Skeleton,
  EditOutlined,
  DeleteOutlined,
  UserSwitchOutlined,
  ExclamationCircleFilled,
} from '@/shared/antd-imports';
import apiClient from '@/api/api-client';
import { API_BASE_URL } from '@/shared/constants';
import { teamMembersApiService } from '@/api/team-members/teamMembers.api.service';
import { useGetHomeTeamTodayQuery } from '@/api/home-page/home-page.api.service';
import { ITeamMemberViewModel } from '@/types/teamMembers/teamMembersGetResponse.types';
import type { IHomeTeammate } from '@/types/home/home-page.types';
import CustomAvatar from '@/components/CustomAvatar';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import {
  toggleInviteMemberDrawer,
  toggleUpdateMemberDrawer,
} from '@/features/settings/member/memberSlice';
import UpdateMemberDrawer from '@/components/settings/update-member-drawer';
import { useAuthService } from '@/hooks/useAuth';
import { ROLE_DEFINITIONS, ROLE_NAMES } from '@/types/roles/role.types';
import { canManageUserRole, getSessionRoleName } from '@/utils/role-permissions.utils';
import { fetchBillingInfo } from '@/features/admin-center/admin-center.slice';
import { HOME_TIME_ZONE } from '../home-widgets/homeDates';
import { formatElapsed } from './formatElapsed';
import LateTasks from './LateTasks';
import MemberProjects from './MemberProjects';
import '../home-overview.css';
import './home-my-team.css';

type Filter = 'all' | 'working' | 'late' | 'off' | 'pending' | 'inactive';
type View = 'cards' | 'table';

const VIEW_KEY = 'worklenz.myTeam.view';
/** Big enough for any real team; the page filters and searches on the client. */
const PAGE_SIZE = 500;

const readView = (): View => {
  try {
    return localStorage.getItem(VIEW_KEY) === 'table' ? 'table' : 'cards';
  } catch {
    return 'cards';
  }
};

const roleKind = (role?: string) => {
  const r = (role || '').toLowerCase();
  if (r === 'owner') return 'owner';
  if (r === 'admin') return 'admin';
  if (r === 'team lead') return 'lead';
  return null;
};

const HomeMyTeam: React.FC = () => {
  const dispatch = useAppDispatch();
  const auth = useAuthService();
  const { t } = useTranslation('home');
  const themeMode = useAppSelector(state => state.themeReducer.mode);

  const [members, setMembers] = useState<ITeamMemberViewModel[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [view, setView] = useState<View>(readView);
  const [now, setNow] = useState(() => Date.now());
  const [resending, setResending] = useState<string | null>(null);

  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [selectedMemberRole, setSelectedMemberRole] = useState<string | null>(null);
  const [selectedMemberName, setSelectedMemberName] = useState<string | null>(null);

  const { data: todayData, isLoading: todayLoading } = useGetHomeTeamTodayQuery(
    { time_zone: HOME_TIME_ZONE, scope: 'team' },
    { pollingInterval: 60_000, refetchOnFocus: true }
  );

  const fetchMembers = useCallback(() => {
    return teamMembersApiService
      .get(1, PAGE_SIZE, null, null, null, false, true)
      .then(res => {
        if (res.done) setMembers(res.body?.data || []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    void fetchMembers();
  }, [fetchMembers]);

  const live = useMemo(() => {
    const map = new Map<string, IHomeTeammate>();
    (todayData?.body ?? []).forEach(p => map.set(p.team_member_id, p));
    return map;
  }, [todayData]);

  // Running timers tick once a second, only while someone has one.
  const anyTimer = useMemo(() => [...live.values()].some(p => p.timer), [live]);
  useEffect(() => {
    if (!anyTimer) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [anyTimer]);

  useEffect(() => {
    try {
      localStorage.setItem(VIEW_KEY, view);
    } catch {
      // private mode: the choice just isn't remembered
    }
  }, [view]);

  const currentUser = auth.getCurrentSession();
  const effectiveRole = getSessionRoleName(currentUser);
  const isPrivilegedUser = effectiveRole === ROLE_NAMES.OWNER || effectiveRole === ROLE_NAMES.ADMIN;
  // The invite window is only mounted (navbar) for roles that may invite, and not on an expired plan;
  // Team Leads can open this page but not invite, so the button would do nothing for them.
  const canInvite =
    !!(ROLE_DEFINITIONS as Record<string, { canInviteMembers?: boolean }>)[effectiveRole]?.canInviteMembers &&
    !currentUser?.is_expired;
  const canManageUser = useCallback(
    (targetRole: string | undefined) => {
      if (effectiveRole === ROLE_NAMES.ADMIN) {
        return targetRole?.toLowerCase() !== 'owner';
      }
      return canManageUserRole(effectiveRole, targetRole, currentUser?.owner);
    },
    [effectiveRole, currentUser?.owner]
  );

  const isMe = useCallback(
    (m: ITeamMemberViewModel) => currentUser?.team_member_id === m.id || currentUser?.email === m.email,
    [currentUser?.team_member_id, currentUser?.email]
  );

  const permissions = (m: ITeamMemberViewModel) => {
    const me = isMe(m);
    const isTargetOwner = m.role_name?.toLowerCase() === 'owner';
    const canManage = canManageUser(m.role_name);
    const canEdit = me || effectiveRole === ROLE_NAMES.OWNER || (canManage && !isTargetOwner);
    return { me, canEdit, canManage: canManage && !isTargetOwner && !me };
  };

  /* ---- actions (same as before) ---- */

  const handleExportEmployees = async () => {
    if (!isPrivilegedUser || exporting) return;
    setExporting(true);
    try {
      const response = await apiClient.get(`${API_BASE_URL}/worklenz-report/export-employees`, {
        responseType: 'blob',
      });
      const blob = new Blob([response.data], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'worklenz_employees.xlsx';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      message.error(t('myTeam.exportEmployeesError', { defaultValue: 'Failed to export employees' }));
    } finally {
      setExporting(false);
    }
  };

  const handleStatusChange = async (record: ITeamMemberViewModel) => {
    const res = await teamMembersApiService.toggleMemberActiveStatus(
      record.id || '',
      record.active as boolean,
      record.email || ''
    );
    if (res.done) {
      await fetchMembers();
      dispatch(fetchBillingInfo());
    } else {
      message.error(res.message || t('myTeam.updateStatusError'));
    }
  };

  const handleDeleteMember = async (record: ITeamMemberViewModel) => {
    if (!record.id) return;
    const res = await teamMembersApiService.delete(record.id);
    if (res.done) {
      setMembers(prev => prev.filter(m => m.id !== record.id));
      dispatch(fetchBillingInfo());
    }
  };

  const handleResend = async (record: ITeamMemberViewModel) => {
    if (!record.id || resending) return;
    setResending(record.id);
    try {
      const res = await teamMembersApiService.resendInvitation(record.id);
      if (res.done) message.success(t('myTeam.inviteResent'));
      else message.error(res.message || t('myTeam.inviteResendFailed'));
    } catch {
      message.error(t('myTeam.inviteResendFailed'));
    } finally {
      setResending(null);
    }
  };

  const handleEditClick = (record: ITeamMemberViewModel) => {
    setSelectedMemberId(record.id || null);
    setSelectedMemberRole(record.role_name || null);
    setSelectedMemberName(record.name || null);
    dispatch(toggleUpdateMemberDrawer());
  };

  const handleNameUpdate = useCallback((memberId: string, newName: string) => {
    setMembers(prev => prev.map(m => (m.id === memberId ? { ...m, name: newName } : m)));
  }, []);

  const handleRoleUpdate = useCallback((memberId: string, newRoleName: string) => {
    setMembers(prev => prev.map(m => (m.id === memberId ? { ...m, role_name: newRoleName } : m)));
  }, []);

  const handleJobTitleUpdate = useCallback((memberId: string, newJobTitle: string) => {
    setMembers(prev => prev.map(m => (m.id === memberId ? { ...m, job_title: newJobTitle } : m)));
  }, []);

  const handleTeamLeadUpdate = useCallback(
    (memberId: string, teamLeadId: string | null, teamLeadName: string | null) => {
      setMembers(prev =>
        prev.map(m =>
          m.id === memberId
            ? { ...m, reports_to_member_id: teamLeadId || undefined, current_team_lead_name: teamLeadName || undefined }
            : m
        )
      );
    },
    []
  );

  const getActionMenuItems = (record: ITeamMemberViewModel): MenuProps['items'] => {
    const { canEdit, canManage } = permissions(record);
    return [
      {
        key: 'edit',
        label: t('myTeam.actionEdit', { defaultValue: 'Edit' }),
        icon: <EditOutlined />,
        disabled: !canEdit,
        onClick: () => canEdit && handleEditClick(record),
      },
      ...(canManage && !record.pending_invitation
        ? [
            {
              key: 'status',
              label: (
                <Popconfirm
                  title={
                    record.active
                      ? t('myTeam.statusToggleConfirmDeactivate', { defaultValue: 'Are you sure you want to deactivate this member?' })
                      : t('myTeam.statusToggleConfirmActivate', { defaultValue: 'Are you sure you want to activate this member?' })
                  }
                  icon={<ExclamationCircleFilled style={{ color: '#faad14' }} />}
                  okText={t('myTeam.statusToggleOk', { defaultValue: 'Yes' })}
                  cancelText={t('myTeam.statusToggleCancel', { defaultValue: 'Cancel' })}
                  onConfirm={() => handleStatusChange(record)}
                >
                  <div className="my-team__menu-row">
                    <UserSwitchOutlined />
                    {record.active
                      ? t('myTeam.statusToggleLabelDeactivate', { defaultValue: 'Deactivate' })
                      : t('myTeam.statusToggleLabelActivate', { defaultValue: 'Activate' })}
                  </div>
                </Popconfirm>
              ),
            },
          ]
        : []),
      ...(canManage
        ? [
            {
              key: 'delete',
              danger: true,
              label: (
                <Popconfirm
                  title={t('myTeam.deleteConfirmTitle', { defaultValue: 'Are you sure you want to remove this member?' })}
                  icon={<ExclamationCircleFilled style={{ color: '#ff4d4f' }} />}
                  okText={t('myTeam.deleteOk', { defaultValue: 'Yes' })}
                  cancelText={t('myTeam.deleteCancel', { defaultValue: 'Cancel' })}
                  onConfirm={() => handleDeleteMember(record)}
                >
                  <div className="my-team__menu-row">
                    <DeleteOutlined /> {t('myTeam.deleteLabel', { defaultValue: 'Remove' })}
                  </div>
                </Popconfirm>
              ),
            },
          ]
        : []),
    ];
  };

  /* ---- derived ---- */

  const leadsCount = useMemo(() => {
    const counts = new Map<string, number>();
    members.forEach(m => {
      if (m.reports_to_member_id && m.active !== false && !m.pending_invitation) {
        counts.set(m.reports_to_member_id, (counts.get(m.reports_to_member_id) ?? 0) + 1);
      }
    });
    return counts;
  }, [members]);

  const byId = useMemo(() => new Map(members.map(m => [m.id, m])), [members]);

  const statusOf = (m: ITeamMemberViewModel) => {
    if (m.pending_invitation) return 'pending' as const;
    if (m.active === false) return 'inactive' as const;
    const p = m.id ? live.get(m.id) : undefined;
    if (p?.timer) return 'working' as const;
    if (p?.off_until) return 'off' as const;
    return 'idle' as const;
  };

  const people = members.filter(m => !m.pending_invitation && m.active !== false);
  const counts = {
    all: members.length,
    working: members.filter(m => statusOf(m) === 'working').length,
    off: members.filter(m => statusOf(m) === 'off').length,
    pending: members.filter(m => m.pending_invitation).length,
    inactive: members.filter(m => !m.pending_invitation && m.active === false).length,
    late: people.filter(m => (m.id && live.get(m.id)?.late) || 0).length,
  };
  const dueToday = people.reduce((sum, m) => sum + ((m.id && live.get(m.id)?.due_today) || 0), 0);
  const lateKnown = people.some(m => m.id && live.get(m.id)?.late !== null && live.get(m.id)?.late !== undefined);
  const lateTotal = people.reduce((sum, m) => sum + ((m.id && live.get(m.id)?.late) || 0), 0);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members
      .filter(m => {
        const s = statusOf(m);
        if (filter === 'working' && s !== 'working') return false;
        if (filter === 'off' && s !== 'off') return false;
        if (filter === 'pending' && s !== 'pending') return false;
        if (filter === 'inactive' && s !== 'inactive') return false;
        if (filter === 'late' && !((m.id && live.get(m.id)?.late) || 0)) return false;
        if (q && !`${m.name ?? ''} ${m.email ?? ''} ${m.job_title ?? ''}`.toLowerCase().includes(q)) return false;
        return true;
      })
      .sort((a, b) => {
        // You first, then working now, the rest of the team, off today, pending, deactivated.
        const rank = (m: ITeamMemberViewModel) =>
          isMe(m) ? 0 : ({ working: 1, idle: 2, off: 3, pending: 4, inactive: 5 } as const)[statusOf(m)];
        return rank(a) - rank(b) || (a.name || a.email || '').localeCompare(b.name || b.email || '');
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [members, live, filter, search, isMe]);

  const toggleFilter = (f: Filter) => setFilter(prev => (prev === f ? 'all' : f));

  /* ---- render helpers ---- */

  const renderNow = (m: ITeamMemberViewModel, compact = false) => {
    const p = m.id ? live.get(m.id) : undefined;
    if (p?.timer) {
      return (
        <div className={`my-team__now is-working${compact ? ' is-compact' : ''}`} title={p.timer.task_name}>
          <Play size={12} fill="currentColor" />
          <b>{p.timer.task_name}</b>
          <span className="my-team__clock">{formatElapsed(p.timer.started_at, now)}</span>
        </div>
      );
    }
    if (p?.off_until) {
      return (
        <div className={`my-team__now is-off${compact ? ' is-compact' : ''}`}>
          <Sun size={13} />
          <span>{t('myTeam.offUntil', { date: dayjs(p.off_until).format('ddd, MMM D') })}</span>
        </div>
      );
    }
    return (
      <div className={`my-team__now${compact ? ' is-compact' : ''}`}>
        <span>{t('myTeam.noTimer')}</span>
      </div>
    );
  };

  const renderLead = (m: ITeamMemberViewModel) => {
    const leads = m.id ? leadsCount.get(m.id) ?? 0 : 0;
    if (leads) return <div className="my-team__lead">{t('myTeam.leadsPeople', { count: leads })}</div>;
    const lead = m.reports_to_member_id ? byId.get(m.reports_to_member_id) : undefined;
    const leadName = lead?.name || m.current_team_lead_name;
    // Owners, admins and team leads don't report to anyone here; "No team lead" would only be noise.
    if (!leadName && roleKind(m.role_name)) return <div className="my-team__lead" />;
    if (!leadName) return <div className="my-team__lead is-empty">{t('myTeam.noTeamLead', { defaultValue: 'No team lead' })}</div>;
    return (
      <div className="my-team__lead">
        <CustomAvatar avatarName={leadName} avatarUrl={lead?.avatar_url} size={18} />
        <span>{t('myTeam.teamLeadIs', { name: leadName })}</span>
      </div>
    );
  };

  const renderRole = (m: ITeamMemberViewModel) => {
    const kind = roleKind(m.role_name);
    return kind ? <span className={`my-team__role my-team__role--${kind}`}>{m.role_name}</span> : null;
  };

  const renderActions = (m: ITeamMemberViewModel) => {
    const { canEdit, canManage } = permissions(m);
    const hasMenu = isPrivilegedUser && (canEdit || canManage);
    return (
      <div className="my-team__acts" onClick={e => e.stopPropagation()}>
        {m.email && !m.pending_invitation ? (
          <a className="my-team__act" href={`mailto:${m.email}`} aria-label={t('myTeam.sendEmail', { name: m.name || m.email })} title={m.email}>
            <Mail size={14} />
          </a>
        ) : null}
        {hasMenu ? (
          <Dropdown menu={{ items: getActionMenuItems(m) }} trigger={['click']} placement="bottomRight">
            <button type="button" className="my-team__act" aria-label={t('myTeam.moreActions', { name: m.name || m.email })}>
              <MoreHorizontal size={15} />
            </button>
          </Dropdown>
        ) : null}
      </div>
    );
  };

  const renderCard = (m: ITeamMemberViewModel) => {
    const status = statusOf(m);
    const { me, canEdit, canManage } = permissions(m);
    const p = m.id ? live.get(m.id) : undefined;

    if (status === 'pending') {
      return (
        <div key={m.id} className="my-team__card is-pending">
          <div className="my-team__top">
            <CustomAvatar avatarName={m.email || '?'} size={44} />
            <div className="my-team__who">
              <div className="my-team__name">{m.email}</div>
              <div className="my-team__title">{t('myTeam.pendingInvitation', { defaultValue: 'Pending invitation' })}</div>
            </div>
          </div>
          {canManage || isPrivilegedUser ? (
            <div className="my-team__invite">
              <button type="button" className="is-primary" disabled={resending === m.id} onClick={() => void handleResend(m)}>
                {t('myTeam.resendInvite')}
              </button>
              {canManage ? (
                <Popconfirm
                  title={t('myTeam.cancelInviteConfirm')}
                  okText={t('myTeam.deleteOk', { defaultValue: 'Yes' })}
                  cancelText={t('myTeam.deleteCancel', { defaultValue: 'Cancel' })}
                  onConfirm={() => handleDeleteMember(m)}
                >
                  <button type="button">{t('myTeam.cancelInvite')}</button>
                </Popconfirm>
              ) : null}
            </div>
          ) : null}
        </div>
      );
    }

    return (
      <div
        key={m.id}
        className={`my-team__card${status === 'inactive' ? ' is-inactive' : ''}${canEdit ? ' is-clickable' : ''}`}
        role={canEdit ? 'button' : undefined}
        tabIndex={canEdit ? 0 : undefined}
        onClick={() => canEdit && handleEditClick(m)}
        onKeyDown={e => {
          if (canEdit && (e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
            e.preventDefault();
            handleEditClick(m);
          }
        }}
      >
        <div className="my-team__top">
          <span className={`my-team__avatar is-${status}`}>
            <CustomAvatar avatarName={m.name || m.email || '?'} avatarUrl={m.avatar_url} size={44} />
          </span>
          <div className="my-team__who">
            <div className="my-team__name">
              {m.name || m.email}
              {me ? <span className="my-team__you"> {t('myTeam.you')}</span> : null}
            </div>
            <div className="my-team__title">
              {status === 'inactive' ? t('myTeam.deactivated', { defaultValue: 'Deactivated' }) : m.job_title || m.email}
            </div>
          </div>
          {renderRole(m)}
          {renderActions(m)}
        </div>
        {status === 'inactive' ? null : renderNow(m)}
        <div className="my-team__nums">
          <div>
            <b>{p?.due_today ?? 0}</b>
            {t('myTeam.dueToday')}
          </div>
          <LateTasks tasks={p?.late_tasks ?? []} count={p?.late ?? 0} className={p?.late ? 'is-late' : ''}>
            <b>{p?.late ?? '–'}</b>
            {t('myTeam.late')}
          </LateTasks>
          <MemberProjects teamMemberId={m.id} count={m.projects_count ?? 0}>
            <b>{m.projects_count ?? 0}</b>
            {t('myTeam.projects', { count: m.projects_count ?? 0 })}
          </MemberProjects>
        </div>
        {renderLead(m)}
      </div>
    );
  };

  const renderTable = () => (
    <div className="home-panel my-team__table-wrap">
      <table className="my-team__table">
        <thead>
          <tr>
            <th>{t('myTeam.columnMember', { defaultValue: 'Member' })}</th>
            <th>{t('myTeam.columnNow')}</th>
            <th>{t('myTeam.columnJobTitle', { defaultValue: 'Job Title' })}</th>
            <th>{t('myTeam.columnTeamAccess', { defaultValue: 'Team Access' })}</th>
            <th>{t('myTeam.columnTeamLead', { defaultValue: 'Team Lead' })}</th>
            <th className="is-num">{t('myTeam.columnDueToday')}</th>
            <th className="is-num">{t('myTeam.columnLate')}</th>
            <th className="is-num">{t('myTeam.columnActiveProjects', { defaultValue: 'Active Projects' })}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {visible.map(m => {
            const status = statusOf(m);
            const { me, canEdit } = permissions(m);
            const p = m.id ? live.get(m.id) : undefined;
            return (
              <tr key={m.id} className={status === 'inactive' || status === 'pending' ? 'is-muted' : ''}>
                <td>
                  <div className="my-team__cell-who">
                    <span className={`my-team__avatar is-${status} is-small`}>
                      <CustomAvatar avatarName={m.name || m.email || '?'} avatarUrl={m.avatar_url} size={28} />
                    </span>
                    <div>
                      <div className="my-team__cell-name">
                        {m.name || m.email}
                        {me ? <span className="my-team__you"> {t('myTeam.you')}</span> : null}
                      </div>
                      <div className="my-team__cell-sub">
                        {status === 'pending'
                          ? t('myTeam.pendingInvitation', { defaultValue: 'Pending invitation' })
                          : status === 'inactive'
                            ? t('myTeam.deactivated', { defaultValue: 'Deactivated' })
                            : m.email}
                      </div>
                    </div>
                  </div>
                </td>
                <td className="my-team__cell-now">{status === 'pending' || status === 'inactive' ? '—' : renderNow(m, true)}</td>
                <td
                  className={canEdit ? 'is-link' : ''}
                  onClick={() => canEdit && handleEditClick(m)}
                >
                  {m.job_title || '—'}
                </td>
                <td>{renderRole(m) ?? <span className="my-team__muted">{m.role_name || t('myTeam.defaultRole', { defaultValue: 'Member' })}</span>}</td>
                <td className="my-team__muted">
                  {roleKind(m.role_name) ? '—' : m.current_team_lead_name || t('myTeam.noTeamLead', { defaultValue: 'No team lead' })}
                </td>
                <td className="is-num">{p?.due_today ?? '—'}</td>
                <td className={`is-num${p?.late ? ' is-late' : ''}`}>
                  <LateTasks tasks={p?.late_tasks ?? []} count={p?.late ?? 0}>
                    {p?.late ?? '—'}
                  </LateTasks>
                </td>
                <td className="is-num">
                  <MemberProjects teamMemberId={m.id} count={m.projects_count ?? 0}>
                    {m.projects_count ?? 0}
                  </MemberProjects>
                </td>
                <td className="is-acts">{renderActions(m)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  const chips: { key: Filter; label: string; count: number; hide?: boolean }[] = [
    { key: 'all', label: t('myTeam.filterAll'), count: counts.all },
    { key: 'working', label: t('myTeam.filterWorking'), count: counts.working },
    { key: 'late', label: t('myTeam.filterLate'), count: counts.late, hide: !lateKnown },
    { key: 'off', label: t('myTeam.filterOff'), count: counts.off },
    { key: 'pending', label: t('myTeam.filterPending'), count: counts.pending, hide: !counts.pending },
    { key: 'inactive', label: t('myTeam.filterInactive'), count: counts.inactive, hide: !counts.inactive },
  ];

  const summaryLoading = todayLoading && !todayData;
  const stats = [
    { key: 'working' as Filter, icon: <Play size={16} fill="currentColor" />, value: counts.working, label: t('myTeam.statWorking'), tone: 'done' },
    { key: null, icon: <CalendarClock size={17} />, value: dueToday, label: t('myTeam.statDueToday', { count: dueToday }), tone: 'accent' },
    ...(lateKnown
      ? [{ key: 'late' as Filter, icon: <AlertCircle size={17} />, value: lateTotal, label: t('myTeam.statLate', { count: lateTotal }), tone: 'late' }]
      : []),
    { key: 'off' as Filter, icon: <Sun size={17} />, value: counts.off, label: t('myTeam.statOff'), tone: 'warn' },
  ];

  return (
    <div className={`home-page my-team${themeMode === 'dark' ? ' home-page--dark' : ''}`}>
      <header className="my-team__head">
        <div>
          <h1 className="my-team__h1">{t('myTeam.pageTitle', { defaultValue: 'My Team' })}</h1>
          <p className="my-team__sub">
            {loading ? (
              t('myTeam.pageSubtitle', { defaultValue: 'Manage your team members and their roles.' })
            ) : (
              <>
                <b>{people.length}</b> {t('myTeam.peopleCount', { count: people.length })}
                {counts.working ? (
                  <>
                    {' · '}
                    <span className="is-working">{t('myTeam.workingNowCount', { count: counts.working })}</span>
                  </>
                ) : null}
                {counts.off ? ` · ${t('myTeam.offTodayCount', { count: counts.off })}` : ''}
                {counts.pending ? ` · ${t('myTeam.pendingCount', { count: counts.pending })}` : ''}
              </>
            )}
          </p>
        </div>
        <div className="my-team__head-actions">
          {isPrivilegedUser ? (
            <button type="button" className="my-team__btn" disabled={exporting} onClick={() => void handleExportEmployees()}>
              <Download size={15} /> {t('myTeam.export')}
            </button>
          ) : null}
          {canInvite ? (
            <button type="button" className="my-team__btn is-primary" onClick={() => dispatch(toggleInviteMemberDrawer())}>
              <Plus size={15} /> {t('myTeam.invite')}
            </button>
          ) : null}
        </div>
      </header>

      <div className={`my-team__stats my-team__stats--${stats.length}`}>
        {stats.map(s => {
          const content = (
            <>
              <i className={`my-team__stat-icon is-${s.tone}`}>{s.icon}</i>
              <div>
                <b>{summaryLoading ? '·' : s.value}</b>
                <span>{s.label}</span>
              </div>
            </>
          );
          return s.key ? (
            <button
              key={s.label}
              type="button"
              className={`home-panel my-team__stat${filter === s.key ? ' is-on' : ''}`}
              aria-pressed={filter === s.key}
              onClick={() => toggleFilter(s.key as Filter)}
            >
              {content}
            </button>
          ) : (
            <div key={s.label} className="home-panel my-team__stat">
              {content}
            </div>
          );
        })}
      </div>

      <div className="my-team__bar">
        <div className="my-team__chips" role="tablist" aria-label={t('myTeam.filters')}>
          {chips
            .filter(c => !c.hide)
            .map(c => (
              <button
                key={c.key}
                type="button"
                role="tab"
                aria-selected={filter === c.key}
                className={`my-team__chip${filter === c.key ? ' is-on' : ''}`}
                onClick={() => setFilter(c.key)}
              >
                {c.label} <em>{c.count}</em>
              </button>
            ))}
        </div>
        <Input
          className="my-team__search"
          allowClear
          value={search}
          prefix={<Search size={14} />}
          placeholder={t('myTeam.searchPlaceholder')}
          aria-label={t('myTeam.searchPlaceholder')}
          onChange={e => setSearch(e.target.value)}
        />
        <Segmented
          className="my-team__view"
          value={view}
          onChange={v => setView(v as View)}
          options={[
            { value: 'cards', label: t('myTeam.viewCards') },
            { value: 'table', label: t('myTeam.viewTable') },
          ]}
        />
      </div>

      {loading ? (
        <div className="my-team__grid">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="my-team__card">
              <Skeleton avatar={{ size: 44 }} active paragraph={{ rows: 3 }} title={{ width: '60%' }} />
            </div>
          ))}
        </div>
      ) : !members.length ? (
        <div className="home-panel my-team__empty">
          <span className="my-team__empty-icon">
            <Users size={24} />
          </span>
          <h2>{t('myTeam.emptyTitle', { defaultValue: 'No team members yet' })}</h2>
          <p>{t('myTeam.emptySubtitle', { defaultValue: 'Get started by inviting your first team member.' })}</p>
          {canInvite ? (
            <button type="button" className="my-team__btn is-primary" onClick={() => dispatch(toggleInviteMemberDrawer())}>
              <Plus size={15} /> {t('myTeam.invite')}
            </button>
          ) : null}
        </div>
      ) : !visible.length ? (
        <div className="home-panel my-team__empty is-small">
          <p>{t('myTeam.noMatches')}</p>
          <button type="button" className="my-team__btn" onClick={() => { setFilter('all'); setSearch(''); }}>
            {t('myTeam.showEveryone')}
          </button>
        </div>
      ) : view === 'table' ? (
        renderTable()
      ) : (
        <div className="my-team__grid">{visible.map(renderCard)}</div>
      )}

      {createPortal(
        <UpdateMemberDrawer
          selectedMemberId={selectedMemberId}
          selectedMemberName={selectedMemberName}
          initialRoleName={selectedMemberRole || undefined}
          onNameUpdate={handleNameUpdate}
          onRoleUpdate={handleRoleUpdate}
          onJobTitleUpdate={handleJobTitleUpdate}
          onTeamLeadUpdate={handleTeamLeadUpdate}
        />,
        document.body
      )}
    </div>
  );
};

export default HomeMyTeam;
