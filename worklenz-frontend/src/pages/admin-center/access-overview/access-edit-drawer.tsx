import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Button,
  Checkbox,
  Drawer,
  Empty,
  Flex,
  Popconfirm,
  Radio,
  Select,
  Skeleton,
  Spin,
  Tag,
  Tooltip,
  Typography,
  message,
  theme,
} from '@/shared/antd-imports';
import { CloseOutlined, CrownFilled, LockOutlined } from '@/shared/antd-imports';
import SingleAvatar from '@/components/common/single-avatar/single-avatar';
import { accessOverviewApiService } from '@/api/admin-center/access-overview.api.service';
import {
  AccessOverrideLevel,
  IAccessOverrideDetails,
  IAccessOverridePayload,
  IAccessOverrideProjectOption,
  IAccessOverrideTask,
  IAccessOverviewMember,
} from '@/types/admin-center/access-overview.types';
import { formatDateTimeWithLocale } from '@/utils/format-date-time-with-locale';
import logger from '@/utils/errorLogger';
import { ACCESS_OVERVIEW_NAMESPACE, LevelBadge } from './access-badges';
import { describeAccessKind, Translate } from './access-overview-text';

/**
 * Access Overview > Edit: change what one person sees in one project, from the overview itself.
 * Visibility only: the server never changes phase or task assignments (backend
 * shared/project-access-overrides.ts). Opened from a project line's pencil (projectId set) or from a
 * person's "+ Add project" (projectId null: pick a project first). Mount it with a `key` per
 * (person, project) so its state starts fresh for every edit.
 */
export const AccessEditDrawer: React.FC<AccessEditDrawerProps> = ({
  open,
  member,
  projectId,
  existingProjectIds,
  onClose,
  onSaved,
}) => {
  const { t } = useTranslation(ACCESS_OVERVIEW_NAMESPACE);
  const { token } = theme.useToken();
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(projectId);
  const [details, setDetails] = useState<IAccessOverrideDetails | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [mode, setMode] = useState<EditMode>(AUTOMATIC);
  const [phaseIds, setPhaseIds] = useState<Set<string>>(new Set());
  const [selectedTasks, setSelectedTasks] = useState<IAccessOverrideTask[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const requestId = useRef(0);
  const isAddMode = projectId === null;

  const load = useCallback(async () => {
    if (!open || !member || !selectedProjectId) {
      setDetails(null);
      return;
    }
    const current = ++requestId.current;
    setIsLoading(true);
    setHasError(false);
    try {
      const response = await accessOverviewApiService.getProjectAccess(member.team_member_id, selectedProjectId);
      if (current !== requestId.current) return;
      if (!response.done || !response.body) {
        setHasError(true);
        return;
      }
      const loaded = response.body;
      setDetails(loaded);
      setMode(loaded.override?.level ?? (isAddMode ? 'whole_project' : AUTOMATIC));
      setPhaseIds(new Set(loaded.phases.filter(phase => phase.granted).map(phase => phase.id)));
      setSelectedTasks(loaded.granted_tasks);
    } catch (error) {
      if (current !== requestId.current) return;
      logger.error('Failed to load project access', error);
      setHasError(true);
    } finally {
      if (current === requestId.current) setIsLoading(false);
    }
  }, [open, member, selectedProjectId, isAddMode]);

  useEffect(() => {
    void load();
  }, [load]);

  const assignedPhaseIds = useMemo(
    () => new Set((details?.phases ?? []).filter(phase => phase.assigned).map(phase => phase.id)),
    [details]
  );
  const visiblePhaseCount = useMemo(
    () => new Set([...phaseIds, ...assignedPhaseIds]).size,
    [phaseIds, assignedPhaseIds]
  );
  const canSave =
    !!details &&
    !isSaving &&
    (mode !== 'phases' || visiblePhaseCount > 0) &&
    !(mode === AUTOMATIC && !details.override);

  const personName = member?.name || member?.email || '';
  const projectName = details?.project.name ?? '';

  const handleSave = async () => {
    if (!member || !details || !canSave) return;
    setIsSaving(true);
    try {
      const response =
        mode === AUTOMATIC
          ? await accessOverviewApiService.resetProjectAccess(member.team_member_id, details.project.id)
          : await accessOverviewApiService.setProjectAccess(
              member.team_member_id,
              details.project.id,
              buildPayload(mode, phaseIds, selectedTasks)
            );
      if (response.done) {
        message.success(t('saved', { defaultValue: 'Access saved' }));
        onSaved();
        onClose();
      } else {
        message.error(response.message || t('saveError', { defaultValue: 'The access could not be saved.' }));
      }
    } catch (error) {
      logger.error('Failed to save project access', error);
    } finally {
      setIsSaving(false);
    }
  };

  const handleReset = async () => {
    if (!member || !details) return;
    setIsSaving(true);
    try {
      const response = await accessOverviewApiService.resetProjectAccess(member.team_member_id, details.project.id);
      if (response.done) {
        message.success(t('resetDone', { defaultValue: 'Access is automatic again' }));
        onSaved();
        onClose();
      }
    } catch (error) {
      logger.error('Failed to reset project access', error);
    } finally {
      setIsSaving(false);
    }
  };

  const footer = details ? (
    <Flex justify="space-between" align="center" gap={8} wrap="wrap">
      {details.override ? (
        <Popconfirm
          title={t('resetConfirmTitle', { defaultValue: 'Reset to Automatic?' })}
          description={t('resetConfirmText', {
            defaultValue: 'Access of {{name}} to {{project}} will come from their membership again.',
            name: personName,
            project: projectName,
          })}
          okText={t('resetConfirmOk', { defaultValue: 'Reset' })}
          cancelText={t('cancel', { defaultValue: 'Cancel' })}
          onConfirm={() => void handleReset()}
        >
          <Button danger disabled={isSaving}>
            {t('resetToAutomatic', { defaultValue: 'Reset to Automatic' })}
          </Button>
        </Popconfirm>
      ) : (
        <span />
      )}
      <Flex gap={8}>
        <Button onClick={onClose} disabled={isSaving}>
          {t('cancel', { defaultValue: 'Cancel' })}
        </Button>
        <Button type="primary" onClick={() => void handleSave()} loading={isSaving} disabled={!canSave}>
          {t('save', { defaultValue: 'Save' })}
        </Button>
      </Flex>
    </Flex>
  ) : null;

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width={560}
      destroyOnClose
      title={
        isAddMode
          ? t('drawerTitleAdd', { defaultValue: 'Add access to a project' })
          : t('drawerTitleEdit', { defaultValue: 'Edit access' })
      }
      footer={footer}
      styles={{ body: { paddingTop: 16 } }}
    >
      {member && (
        <Flex vertical gap={16}>
          <Flex gap={12} align="center">
            <SingleAvatar
              avatarUrl={member.avatar_url ?? undefined}
              name={member.name ?? undefined}
              email={member.email ?? undefined}
            />
            <Flex vertical style={{ minWidth: 0 }}>
              <Typography.Text strong ellipsis>
                {personName}
              </Typography.Text>
              <Typography.Text type="secondary" style={{ fontSize: 12 }} ellipsis>
                {details?.project.name ?? member.email}
              </Typography.Text>
            </Flex>
          </Flex>

          {isAddMode && (
            <ProjectPicker
              value={selectedProjectId}
              excludedIds={existingProjectIds}
              onChange={setSelectedProjectId}
            />
          )}

          {!selectedProjectId ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description={t('chooseProjectFirst', { defaultValue: 'Choose a project to give access to.' })}
            />
          ) : hasError ? (
            <Alert
              type="error"
              showIcon
              message={t('detailsError', { defaultValue: 'The access of this person could not be loaded.' })}
              action={
                <Button size="small" onClick={() => void load()}>
                  {t('retry', { defaultValue: 'Retry' })}
                </Button>
              }
            />
          ) : isLoading || !details ? (
            <Skeleton active paragraph={{ rows: 6 }} />
          ) : (
            <>
              <CurrentAccess details={details} t={t} />

              <Flex vertical gap={8}>
                <Typography.Text strong>{t('accessLabel', { defaultValue: 'Access' })}</Typography.Text>
                <Radio.Group
                  value={mode}
                  onChange={event => setMode(event.target.value as EditMode)}
                  optionType="button"
                  buttonStyle="solid"
                  aria-label={t('accessLabel', { defaultValue: 'Access' })}
                  style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}
                  options={MODE_OPTIONS.map(option => ({
                    value: option.value,
                    label: t(option.labelKey, { defaultValue: option.defaultLabel }),
                  }))}
                />
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {modeHelp(t, mode)}
                </Typography.Text>
              </Flex>

              {mode === 'phases' && (
                <PhasePicker details={details} selected={phaseIds} onChange={setPhaseIds} />
              )}

              {mode === 'tasks' && (
                <TaskPicker
                  projectId={details.project.id}
                  selected={selectedTasks}
                  onChange={setSelectedTasks}
                  assignedTasks={details.assigned_tasks}
                  assignedCount={details.assigned_task_count}
                />
              )}

              {mode === 'phases' && visiblePhaseCount === 0 && (
                <Alert
                  type="warning"
                  showIcon
                  message={t('choosePhase', { defaultValue: 'Choose at least one phase.' })}
                />
              )}

              <div
                role="status"
                style={{
                  padding: '8px 12px',
                  borderRadius: token.borderRadius,
                  background: token.colorFillAlter,
                  border: `1px solid ${token.colorBorderSecondary}`,
                }}
              >
                <Typography.Text data-testid="access-preview">
                  {previewText(t, mode, {
                    name: personName,
                    project: projectName,
                    phases: visiblePhaseCount,
                    tasks: selectedTasks.length,
                    assigned: details.assigned_task_count,
                  })}
                </Typography.Text>
              </div>
            </>
          )}
        </Flex>
      )}
    </Drawer>
  );
};

const CurrentAccess: React.FC<{ details: IAccessOverrideDetails; t: Translate }> = ({ details, t }) => {
  const phaseNames = details.phases
    .filter(phase => details.current.phase_ids.includes(phase.id))
    .map(phase => phase.name);
  return (
    <Flex vertical gap={6}>
      <Typography.Text strong>{t('currentAccess', { defaultValue: 'Current access' })}</Typography.Text>
      <Flex gap={8} align="center" wrap="wrap">
        <LevelBadge level={details.current.level} />
        <Typography.Text>
          {describeAccessKind(t, details.current.kind, {
            phaseNames,
            grantedTaskCount: details.granted_tasks.length,
            isNoneOverride: details.override?.level === 'none',
          })}
        </Typography.Text>
      </Flex>
      {details.override ? (
        <OverrideMarker
          updatedBy={details.override.updated_by_name}
          updatedAt={details.override.updated_at}
        />
      ) : (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {t('automaticNote', { defaultValue: 'Automatic (from membership)' })}
        </Typography.Text>
      )}
    </Flex>
  );
};

/** "Set by admin" marker (lock icon + text) shown on overridden lines and in the drawer. */
export const OverrideMarker: React.FC<{ updatedBy?: string | null; updatedAt?: string | null }> = ({
  updatedBy,
  updatedAt,
}) => {
  const { t } = useTranslation(ACCESS_OVERVIEW_NAMESPACE);
  const tooltip =
    updatedBy && updatedAt
      ? t('setByAdminTooltip', {
          defaultValue: 'Set by {{name}} on {{time}}',
          name: updatedBy,
          time: formatDateTimeWithLocale(updatedAt),
        })
      : t('setByAdminTooltipNoName', { defaultValue: 'Set by an Owner or Admin from this page' });
  return (
    <Tooltip title={tooltip}>
      <Tag
        icon={<LockOutlined aria-hidden />}
        color="purple"
        bordered={false}
        style={{ marginInlineEnd: 0, alignSelf: 'flex-start' }}
        data-testid="override-marker"
      >
        {t('setByAdmin', { defaultValue: 'Set by admin' })}
      </Tag>
    </Tooltip>
  );
};

const PhasePicker: React.FC<{
  details: IAccessOverrideDetails;
  selected: Set<string>;
  onChange: (value: Set<string>) => void;
}> = ({ details, selected, onChange }) => {
  const { t } = useTranslation(ACCESS_OVERVIEW_NAMESPACE);
  const { token } = theme.useToken();
  if (details.phases.length === 0) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={t('noPhases', { defaultValue: 'This project has no phases yet.' })}
      />
    );
  }
  const toggle = (id: string, checked: boolean) => {
    const next = new Set(selected);
    if (checked) next.add(id);
    else next.delete(id);
    onChange(next);
  };
  return (
    <Flex vertical gap={6}>
      <Typography.Text strong>{t('phasesLabel', { defaultValue: 'Phases they see' })}</Typography.Text>
      <Flex
        vertical
        role="group"
        aria-label={t('phasesLabel', { defaultValue: 'Phases they see' })}
        style={{ border: `1px solid ${token.colorBorderSecondary}`, borderRadius: 8, padding: 8, gap: 4 }}
      >
        {details.phases.map(phase => (
          <Flex key={phase.id} align="center" justify="space-between" gap={8} style={{ padding: '2px 4px' }}>
            <Checkbox
              checked={phase.assigned || selected.has(phase.id)}
              disabled={phase.assigned}
              onChange={event => toggle(phase.id, event.target.checked)}
            >
              <Flex align="center" gap={8}>
                <span
                  aria-hidden
                  style={{
                    width: 10,
                    height: 10,
                    borderRadius: '50%',
                    background: phase.color_code || token.colorTextQuaternary,
                    display: 'inline-block',
                    flexShrink: 0,
                  }}
                />
                <span>{phase.name}</span>
              </Flex>
            </Checkbox>
            {phase.assigned && (
              <Tooltip
                title={
                  phase.is_owner
                    ? t('ownerOfPhaseTooltip', {
                        defaultValue: 'They are the owner of this phase (one of its assignees), so they always see it.',
                      })
                    : t('assigneeOfPhaseTooltip', {
                        defaultValue: 'They are an assignee of this phase, so they always see it.',
                      })
                }
              >
                {phase.is_owner ? (
                  <Tag color="gold" icon={<CrownFilled />} style={{ marginInlineEnd: 0 }}>
                    {t('ownerOfPhase', { defaultValue: 'Owner' })}
                  </Tag>
                ) : (
                  <Tag style={{ marginInlineEnd: 0 }}>{t('assigneeOfPhase', { defaultValue: 'Assignee' })}</Tag>
                )}
              </Tooltip>
            )}
          </Flex>
        ))}
      </Flex>
    </Flex>
  );
};

const TaskPicker: React.FC<{
  projectId: string;
  selected: IAccessOverrideTask[];
  onChange: (value: IAccessOverrideTask[]) => void;
  assignedTasks: IAccessOverrideTask[];
  assignedCount: number;
}> = ({ projectId, selected, onChange, assignedTasks, assignedCount }) => {
  const { t } = useTranslation(ACCESS_OVERVIEW_NAMESPACE);
  const { token } = theme.useToken();
  const [options, setOptions] = useState<IAccessOverrideTask[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [search, setSearch] = useState('');
  const requestId = useRef(0);

  useEffect(() => {
    const current = ++requestId.current;
    const timer = window.setTimeout(async () => {
      setIsSearching(true);
      try {
        const response = await accessOverviewApiService.searchProjectTasks(projectId, search, 1, 20);
        if (current === requestId.current && response.done && response.body) setOptions(response.body.data);
      } catch (error) {
        logger.error('Failed to search tasks', error);
      } finally {
        if (current === requestId.current) setIsSearching(false);
      }
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [projectId, search]);

  const selectedIds = selected.map(task => task.id);
  const known = useMemo(() => {
    const map = new Map<string, IAccessOverrideTask>();
    for (const task of [...options, ...selected]) map.set(task.id, task);
    return map;
  }, [options, selected]);

  return (
    <Flex vertical gap={8}>
      <Typography.Text strong>{t('tasksLabel', { defaultValue: 'Tasks they see' })}</Typography.Text>
      <Select
        mode="multiple"
        showSearch
        filterOption={false}
        value={selectedIds}
        onSearch={setSearch}
        onChange={(ids: string[]) =>
          onChange(ids.map(id => known.get(id)).filter((task): task is IAccessOverrideTask => !!task))
        }
        notFoundContent={isSearching ? <Spin size="small" /> : t('noTasksFound', { defaultValue: 'No tasks found' })}
        placeholder={t('searchTasks', { defaultValue: 'Search tasks by name or key' })}
        aria-label={t('searchTasks', { defaultValue: 'Search tasks by name or key' })}
        options={options.map(task => ({ value: task.id, label: `${task.task_key} ${task.name}` }))}
        optionRender={option => {
          const task = known.get(String(option.value));
          return task ? <TaskOptionLabel task={task} /> : option.label;
        }}
        tagRender={({ value, onClose: close }) => (
          <Tag closable onClose={close} style={{ marginInlineEnd: 4 }}>
            {known.get(String(value))?.task_key ?? ''}
          </Tag>
        )}
        style={{ width: '100%' }}
      />
      {selected.length > 0 && (
        <Flex
          vertical
          gap={4}
          style={{ border: `1px solid ${token.colorBorderSecondary}`, borderRadius: 8, padding: 8 }}
        >
          {selected.map(task => (
            <Flex key={task.id} align="center" justify="space-between" gap={8}>
              <TaskOptionLabel task={task} />
              <Button
                type="text"
                size="small"
                icon={<CloseOutlined />}
                aria-label={t('removeTask', { defaultValue: 'Remove {{task}}', task: task.task_key })}
                onClick={() => onChange(selected.filter(item => item.id !== task.id))}
              />
            </Flex>
          ))}
        </Flex>
      )}

      <Typography.Text strong style={{ marginTop: 4 }}>
        {t('assignedTasksLabel', { defaultValue: 'Already assigned to them ({{count}})', count: assignedCount })}
      </Typography.Text>
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        {t('assignedTasksNote', {
          defaultValue: 'They always see the tasks they are assigned to. Changing access never changes assignments.',
        })}
      </Typography.Text>
      {assignedTasks.length === 0 ? (
        <Typography.Text type="secondary">{t('noAssignedTasks', { defaultValue: 'No assigned tasks.' })}</Typography.Text>
      ) : (
        <Flex vertical gap={4} style={{ maxHeight: 180, overflowY: 'auto' }}>
          {assignedTasks.map(task => (
            <TaskOptionLabel key={task.id} task={task} />
          ))}
        </Flex>
      )}
    </Flex>
  );
};

const TaskOptionLabel: React.FC<{ task: IAccessOverrideTask }> = ({ task }) => {
  const { t } = useTranslation(ACCESS_OVERVIEW_NAMESPACE);
  return (
    <Flex align="center" gap={8} style={{ minWidth: 0, flex: 1 }}>
      <Typography.Text type="secondary" style={{ fontSize: 12, flexShrink: 0 }}>
        {task.task_key}
      </Typography.Text>
      <Typography.Text ellipsis style={{ flex: 1, minWidth: 0 }}>
        {task.name}
      </Typography.Text>
      <Tag style={{ marginInlineEnd: 0, flexShrink: 0 }} color={task.phase_color || undefined} bordered={false}>
        {task.phase_name || t('noPhase', { defaultValue: 'No phase' })}
      </Tag>
      {task.status_name && (
        <Typography.Text type="secondary" style={{ fontSize: 12, flexShrink: 0 }}>
          {task.status_name}
        </Typography.Text>
      )}
    </Flex>
  );
};

const ProjectPicker: React.FC<{
  value: string | null;
  excludedIds: string[];
  onChange: (value: string | null) => void;
}> = ({ value, excludedIds, onChange }) => {
  const { t } = useTranslation(ACCESS_OVERVIEW_NAMESPACE);
  const [options, setOptions] = useState<IAccessOverrideProjectOption[]>([]);
  const [search, setSearch] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const requestId = useRef(0);

  useEffect(() => {
    const current = ++requestId.current;
    const timer = window.setTimeout(async () => {
      setIsSearching(true);
      try {
        const response = await accessOverviewApiService.searchProjects(search);
        if (current === requestId.current && response.done && response.body) setOptions(response.body);
      } catch (error) {
        logger.error('Failed to search projects', error);
      } finally {
        if (current === requestId.current) setIsSearching(false);
      }
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [search]);

  const excluded = new Set(excludedIds);
  return (
    <Flex vertical gap={6}>
      <Typography.Text strong>{t('projectLabel', { defaultValue: 'Project' })}</Typography.Text>
      <Select
        showSearch
        filterOption={false}
        value={value ?? undefined}
        onSearch={setSearch}
        onChange={(id: string) => onChange(id)}
        placeholder={t('chooseProject', { defaultValue: 'Choose a project' })}
        aria-label={t('chooseProject', { defaultValue: 'Choose a project' })}
        notFoundContent={isSearching ? <Spin size="small" /> : t('noProjectsFound', { defaultValue: 'No projects found' })}
        options={options
          .filter(project => !excluded.has(project.id))
          .map(project => ({ value: project.id, label: project.name }))}
        style={{ width: '100%' }}
      />
    </Flex>
  );
};

const buildPayload = (
  level: AccessOverrideLevel,
  phaseIds: Set<string>,
  tasks: IAccessOverrideTask[]
): IAccessOverridePayload => {
  if (level === 'phases') return { level, phase_ids: [...phaseIds] };
  if (level === 'tasks') return { level, task_ids: tasks.map(task => task.id) };
  return { level };
};

const modeHelp = (t: Translate, mode: EditMode): string => {
  switch (mode) {
    case 'whole_project':
      return t('helpWholeProject', {
        defaultValue:
          'Sees every task of the project, even when the project shows members only their assigned tasks. Someone who is not a project member gets the rights of a plain Member.',
      });
    case 'phases':
      return t('helpPhases', {
        defaultValue: 'Sees only the tasks of the chosen phases, plus the phases they are an assignee of.',
      });
    case 'tasks':
      return t('helpTasks', {
        defaultValue: 'Sees only the chosen tasks (and their subtasks), plus the tasks they are assigned to.',
      });
    case 'none':
      return t('helpNone', {
        defaultValue: 'No access to this project at all, even as a project member, phase assignee or Team Lead.',
      });
    default:
      return t('helpAutomatic', {
        defaultValue: 'Access comes from project membership, role and phase assignments, as before.',
      });
  }
};

const previewText = (
  t: Translate,
  mode: EditMode,
  values: { name: string; project: string; phases: number; tasks: number; assigned: number }
): string => {
  switch (mode) {
    case 'whole_project':
      return t('previewWholeProject', {
        defaultValue: 'After saving: {{name}} will see the whole project {{project}}',
        name: values.name,
        project: values.project,
      });
    case 'phases':
      return t('previewPhases', {
        defaultValue: 'After saving: {{name}} will see {{count}} phases in {{project}}',
        defaultValue_one: 'After saving: {{name}} will see {{count}} phase in {{project}}',
        defaultValue_other: 'After saving: {{name}} will see {{count}} phases in {{project}}',
        count: values.phases,
        name: values.name,
        project: values.project,
      });
    case 'tasks':
      return t('previewTasks', {
        defaultValue: 'After saving: {{name}} will see {{count}} selected tasks and their {{assigned}} assigned tasks in {{project}}',
        count: values.tasks,
        assigned: values.assigned,
        name: values.name,
        project: values.project,
      });
    case 'none':
      return t('previewNone', {
        defaultValue: 'After saving: {{name}} will not see {{project}} at all',
        name: values.name,
        project: values.project,
      });
    default:
      return t('previewAutomatic', {
        defaultValue: 'After saving: access of {{name}} to {{project}} comes from their membership',
        name: values.name,
        project: values.project,
      });
  }
};

const AUTOMATIC = 'automatic';
const SEARCH_DEBOUNCE_MS = 250;

const MODE_OPTIONS: Array<{ value: EditMode; labelKey: string; defaultLabel: string }> = [
  { value: AUTOMATIC, labelKey: 'modeAutomatic', defaultLabel: 'Automatic' },
  { value: 'whole_project', labelKey: 'modeWholeProject', defaultLabel: 'Whole project' },
  { value: 'phases', labelKey: 'modePhases', defaultLabel: 'Phases' },
  { value: 'tasks', labelKey: 'modeTasks', defaultLabel: 'Tasks' },
  { value: 'none', labelKey: 'modeNone', defaultLabel: 'No access' },
];

type EditMode = AccessOverrideLevel | typeof AUTOMATIC;

interface AccessEditDrawerProps {
  open: boolean;
  member: IAccessOverviewMember | null;
  /** The project to edit; null for "+ Add project" (the drawer asks for a project). */
  projectId: string | null;
  /** Projects already listed for the person (left out of the "+ Add project" picker). */
  existingProjectIds: string[];
  onClose: () => void;
  /** Called after a change was saved (the overview reloads). */
  onSaved: () => void;
}
