import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Checkbox, Form, Input, Modal, Typography } from '@/shared/antd-imports';
import { clipboardApiService, ICopyProjectOptions, ICopyProjectResult } from '@/api/clipboard/clipboard.api.service';
import { describeClipboardError, describeSkipped, showSuccess } from './clipboard-feedback';

export const PROJECTS_CHANGED_EVENT = 'worklenz:projects-changed';
export const PROJECT_NAME_MAX_LENGTH = 100;

export const DEFAULT_COPY_OPTIONS: ICopyProjectOptions = {
  tasks: true,
  phases: true,
  statuses: true,
  labels: true,
  custom_columns: true,
  members: true,
  phase_assignees: true,
  reference_board: false,
  waymark: true,
};

/** "<name> (copy)", shortened so the result still fits a project name. */
export const defaultCopyName = (name: string, suffix: string): string => {
  const base = name.trim().slice(0, Math.max(1, PROJECT_NAME_MAX_LENGTH - suffix.length - 1)).trimEnd();
  return `${base} ${suffix}`;
};

interface CopyProjectModalProps {
  open: boolean;
  projectId: string;
  projectName: string;
  onClose: () => void;
  onCopied?: (result: ICopyProjectResult) => void;
}

const OPTION_KEYS: Array<keyof ICopyProjectOptions> = [
  'tasks',
  'phases',
  'statuses',
  'labels',
  'custom_columns',
  'members',
  'phase_assignees',
  'reference_board',
  'waymark',
];

const OPTION_DEFAULTS: Record<keyof ICopyProjectOptions, string> = {
  tasks: 'Tasks and subtasks',
  phases: 'Phases',
  statuses: 'Statuses',
  labels: 'Labels on tasks',
  custom_columns: 'Custom columns and their values',
  members: 'Project members',
  phase_assignees: 'Phase assignees',
  reference_board: 'Reference board',
  waymark: 'Waymark boards',
};

/** "Copy project": new name and what to bring along. The copy is made by the server in one go. */
export const CopyProjectModal: React.FC<CopyProjectModalProps> = ({ open, projectId, projectName, onClose, onCopied }) => {
  const { t } = useTranslation('clipboard');
  const [name, setName] = useState('');
  const [options, setOptions] = useState<ICopyProjectOptions>(DEFAULT_COPY_OPTIONS);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(defaultCopyName(projectName, t('copyProject.copySuffix', { defaultValue: '(copy)' })));
    setOptions(DEFAULT_COPY_OPTIONS);
    setError(null);
  }, [open, projectName, t]);

  const trimmed = name.trim();
  const nameError = !trimmed
    ? t('copyProject.nameRequired', { defaultValue: 'Enter a name for the new project.' })
    : trimmed.length > PROJECT_NAME_MAX_LENGTH
      ? t('copyProject.nameTooLong', { max: PROJECT_NAME_MAX_LENGTH, defaultValue: 'Use at most {{max}} characters.' })
      : null;

  const toggle = (key: keyof ICopyProjectOptions, checked: boolean) => {
    setOptions(prev => {
      const next = { ...prev, [key]: checked };
      // Phase assignees belong to phases.
      if (key === 'phases' && !checked) next.phase_assignees = false;
      return next;
    });
  };

  const handleOk = async () => {
    if (nameError) return;
    setSaving(true);
    setError(null);
    try {
      const response = await clipboardApiService.copyProject(projectId, { name: trimmed, options });
      const result = response.body;
      if (!response.done || !result) throw new Error('copy failed');
      showSuccess({
        title: t('copyProject.done', { name: result.name, defaultValue: 'Project "{{name}}" created' }),
        lines: [
          t('copyProject.doneTasks', {
            count: result.tasks_copied,
            defaultValue_one: '{{count}} task copied.',
            defaultValue_other: '{{count}} tasks copied.',
          }),
          ...describeSkipped(result.skipped, t),
          t('copyProject.notUndoable', {
            defaultValue: 'Copying a project cannot be undone with Ctrl+Z: delete the new project if you do not want it.',
          }),
        ],
        t,
      });
      window.dispatchEvent(new CustomEvent(PROJECTS_CHANGED_EVENT));
      onCopied?.(result);
      onClose();
    } catch (caught) {
      setError(describeClipboardError(caught, t));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title={t('copyProject.title', { defaultValue: 'Copy project' })}
      okText={t('copyProject.ok', { defaultValue: 'Create copy' })}
      cancelText={t('copyProject.cancel', { defaultValue: 'Cancel' })}
      onOk={handleOk}
      onCancel={onClose}
      confirmLoading={saving}
      okButtonProps={{ disabled: !!nameError, 'data-testid': 'copy-project-ok' } as never}
      destroyOnHidden
    >
      <div onClick={e => e.stopPropagation()} data-testid="copy-project-modal">
        <Form layout="vertical">
          <Form.Item
            label={t('copyProject.nameLabel', { defaultValue: 'Name of the new project' })}
            required
            validateStatus={nameError ? 'error' : undefined}
            help={nameError || undefined}
          >
            <Input
              value={name}
              maxLength={PROJECT_NAME_MAX_LENGTH + 20}
              onChange={e => setName(e.target.value)}
              onPressEnter={handleOk}
              autoFocus
              data-testid="copy-project-name"
            />
          </Form.Item>
          <Form.Item label={t('copyProject.include', { defaultValue: 'Copy into the new project' })} style={{ marginBottom: 8 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8 }}>
              {OPTION_KEYS.map(key => (
                <Checkbox
                  key={key}
                  checked={options[key]}
                  disabled={key === 'phase_assignees' && !options.phases}
                  onChange={e => toggle(key, e.target.checked)}
                  data-testid={`copy-project-option-${key}`}
                >
                  {t(`copyProject.options.${key}`, { defaultValue: OPTION_DEFAULTS[key] })}
                </Checkbox>
              ))}
            </div>
          </Form.Item>
        </Form>
        <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginBottom: error ? 12 : 0 }}>
          {t('copyProject.notCopied', {
            defaultValue:
              'Never copied: comments, time logs, activity history, files of the Files tab, finance and rate cards. Assignees are kept only when project members are copied too.',
          })}
        </Typography.Paragraph>
        {error && <Alert type="error" showIcon message={error} />}
      </div>
    </Modal>
  );
};

export default CopyProjectModal;
