import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppstoreAddOutlined, EditOutlined, SearchOutlined } from '@ant-design/icons';
import {
  Avatar,
  Button,
  Checkbox,
  DeleteOutlined,
  Empty,
  Flex,
  Input,
  Modal,
  Popconfirm,
  Radio,
  Skeleton,
  Tooltip,
  Typography,
  theme,
} from '@/shared/antd-imports';

import projectReferenceBoardApiService from '@/api/projects/project-reference-board.api.service';
import { IReferenceBoardTemplate } from '@/types/project/reference-board.types';
import logger from '@/utils/errorLogger';
import { TEMPLATE_DESCRIPTION_MAX, TEMPLATE_NAME_MAX } from './board-template-library';

export type TemplateScope = 'board' | 'selection';

export interface ISaveTemplateChoice {
  name: string;
  description: string;
  scope: TemplateScope;
  includeImages: boolean;
}

interface BoardSaveTemplateDialogProps {
  open: boolean;
  /** Items currently selected: "selected items only" needs at least one. */
  selectedCount: number;
  isSaving: boolean;
  onCancel: () => void;
  onSave: (choice: ISaveTemplateChoice) => void;
}

/** "Save as template": name, what to save and whether its pictures go with it. */
export const BoardSaveTemplateDialog = ({ open, selectedCount, isSaving, onCancel, onSave }: BoardSaveTemplateDialogProps) => {
  const { t } = useTranslation('project-view');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [scope, setScope] = useState<TemplateScope>('board');
  const [includeImages, setIncludeImages] = useState(true);

  // A fresh form each time it opens; with a selection, saving the selection is the likely wish.
  useEffect(() => {
    if (!open) return;
    setName('');
    setDescription('');
    setScope(selectedCount > 0 ? 'selection' : 'board');
    setIncludeImages(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const trimmedName = name.trim();
  const submit = () => {
    if (!trimmedName || isSaving) return;
    onSave({ name: trimmedName, description: description.trim(), scope, includeImages });
  };

  return (
    <Modal
      open={open}
      title={t('referenceTemplateSaveTitle', { defaultValue: 'Save as template' })}
      okText={t('referenceTemplateSave', { defaultValue: 'Save template' })}
      cancelText={t('referenceCancel', { defaultValue: 'Cancel' })}
      okButtonProps={{ disabled: !trimmedName, loading: isSaving }}
      onOk={submit}
      onCancel={onCancel}
      maskClosable={!isSaving}
      destroyOnClose
    >
      <Flex vertical gap={12}>
        <Typography.Text type="secondary">
          {t('referenceTemplateSaveHint', {
            defaultValue: 'The template is saved for your whole team and can be added to any project’s board.',
          })}
        </Typography.Text>
        <Flex vertical gap={4}>
          <label htmlFor="reference-template-name">
            <Typography.Text strong>{t('referenceTemplateName', { defaultValue: 'Name' })}</Typography.Text>
          </label>
          <Input
            id="reference-template-name"
            value={name}
            maxLength={TEMPLATE_NAME_MAX}
            autoFocus
            required
            aria-required
            placeholder={t('referenceTemplateNamePlaceholder', { defaultValue: 'For example: Exterior mood board' })}
            onChange={e => setName(e.target.value)}
            onPressEnter={submit}
          />
        </Flex>
        <Flex vertical gap={4}>
          <label htmlFor="reference-template-description">
            <Typography.Text strong>{t('referenceTemplateDescription', { defaultValue: 'Description (optional)' })}</Typography.Text>
          </label>
          <Input.TextArea
            id="reference-template-description"
            value={description}
            maxLength={TEMPLATE_DESCRIPTION_MAX}
            autoSize={{ minRows: 2, maxRows: 4 }}
            onChange={e => setDescription(e.target.value)}
          />
        </Flex>
        <Radio.Group
          value={scope}
          onChange={e => setScope(e.target.value as TemplateScope)}
          aria-label={t('referenceTemplateScope', { defaultValue: 'What to save' })}
        >
          <Flex vertical gap={4}>
            <Radio value="board">{t('referenceTemplateScopeBoard', { defaultValue: 'The whole board' })}</Radio>
            <Radio value="selection" disabled={selectedCount === 0}>
              {t('referenceTemplateScopeSelection', {
                defaultValue: 'Selected items only ({{count}} selected; frames are saved with what is inside them)',
                count: selectedCount,
              })}
            </Radio>
          </Flex>
        </Radio.Group>
        <Flex vertical gap={2}>
          <Checkbox checked={includeImages} onChange={e => setIncludeImages(e.target.checked)}>
            {t('referenceTemplateIncludeImages', { defaultValue: 'Include images and videos' })}
          </Checkbox>
          <Typography.Text type="secondary" style={{ fontSize: 12, paddingInlineStart: 24 }}>
            {includeImages
              ? t('referenceTemplateIncludeImagesOn', {
                  defaultValue: 'They are copied, so the template keeps them even if this board is deleted (up to 500 MB).',
                })
              : t('referenceTemplateIncludeImagesOff', {
                  defaultValue: 'Images, videos and layout slots are saved as empty placeholders.',
                })}
          </Typography.Text>
        </Flex>
      </Flex>
    </Modal>
  );
};

interface BoardTemplatesDialogProps {
  open: boolean;
  projectId: string;
  /** Bumped by the board after it saved a template, so the open list reloads. */
  reloadKey: number;
  /** Id of the template being added right now (its button shows progress). */
  insertingId: string | null;
  onClose: () => void;
  onInsertBuiltIn: () => void;
  onInsert: (template: IReferenceBoardTemplate) => void;
}

/** "Add template": the built-in board sections and the team's saved templates, with search. */
export const BoardTemplatesDialog = ({ open, projectId, reloadKey, insertingId, onClose, onInsertBuiltIn, onInsert }: BoardTemplatesDialogProps) => {
  const { t, i18n } = useTranslation('project-view');
  const { token } = theme.useToken();
  const [templates, setTemplates] = useState<IReferenceBoardTemplate[]>([]);
  const [search, setSearch] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [renaming, setRenaming] = useState<IReferenceBoardTemplate | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const requestRef = useRef(0);

  const load = useCallback(
    async (term: string) => {
      const request = (requestRef.current += 1);
      setIsLoading(true);
      setHasError(false);
      try {
        const res = await projectReferenceBoardApiService.listTemplates(projectId, term.trim());
        if (request !== requestRef.current) return;
        if (!res.done) throw new Error(res.message || 'Failed to load templates');
        setTemplates(res.body ?? []);
      } catch (error) {
        if (request !== requestRef.current) return;
        logger.error('Reference board templates failed to load', error);
        setHasError(true);
      } finally {
        if (request === requestRef.current) setIsLoading(false);
      }
    },
    [projectId]
  );

  // Loads when opened, and again a moment after the search text stops changing.
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => void load(search), search ? 250 : 0);
    return () => clearTimeout(timer);
  }, [open, search, load, reloadKey]);

  const rename = async () => {
    const name = renameValue.trim();
    if (!renaming || !name || isBusy) return;
    setIsBusy(true);
    try {
      const res = await projectReferenceBoardApiService.updateTemplate(projectId, renaming.id, {
        name,
        description: renaming.description ?? '',
      });
      if (!res.done) throw new Error(res.message || 'Rename failed');
      setTemplates(prev => prev.map(template => (template.id === renaming.id ? { ...template, ...res.body } : template)));
      setRenaming(null);
    } catch (error) {
      logger.error('Reference board template rename failed', error);
    } finally {
      setIsBusy(false);
    }
  };

  const remove = async (template: IReferenceBoardTemplate) => {
    try {
      const res = await projectReferenceBoardApiService.deleteTemplate(projectId, template.id);
      if (!res.done) throw new Error(res.message || 'Delete failed');
      setTemplates(prev => prev.filter(existing => existing.id !== template.id));
    } catch (error) {
      logger.error('Reference board template delete failed', error);
    }
  };

  const formatDate = (value: string) => {
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? ''
      : new Intl.DateTimeFormat(i18n?.language || undefined, { dateStyle: 'medium' }).format(date);
  };

  const cardStyle = {
    width: 220,
    borderRadius: 8,
    border: `1px solid ${token.colorBorderSecondary}`,
    background: token.colorBgContainer,
    overflow: 'hidden',
  } as const;
  const thumbStyle = {
    height: 124,
    background: token.colorFillTertiary,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: token.colorTextQuaternary,
    fontSize: 32,
  } as const;
  const addLabel = t('referenceTemplateAdd', { defaultValue: 'Add to board' });
  const heading = (text: string) => (
    <Typography.Title level={5} style={{ margin: '4px 0 8px', fontSize: 14 }}>
      {text}
    </Typography.Title>
  );

  return (
    <Modal
      open={open}
      title={t('referenceTemplate', { defaultValue: 'Add template' })}
      width={760}
      footer={null}
      onCancel={onClose}
      destroyOnClose
    >
      <Flex vertical gap={8} data-board-templates>
        {heading(t('referenceTemplatesBuiltIn', { defaultValue: 'Built-in' }))}
        <div style={cardStyle}>
          <div style={thumbStyle} aria-hidden>
            <AppstoreAddOutlined />
          </div>
          <Flex vertical gap={6} style={{ padding: 10 }}>
            <Typography.Text strong>{t('referenceTemplateStandard', { defaultValue: 'Standard sections' })}</Typography.Text>
            <Typography.Paragraph type="secondary" style={{ margin: 0, fontSize: 12 }} ellipsis={{ rows: 2 }}>
              {t('referenceTemplateStandardHint', {
                defaultValue: 'References, aerials, panoramas, stills, animation and post production.',
              })}
            </Typography.Paragraph>
            <Button size="small" type="primary" onClick={onInsertBuiltIn}>
              {addLabel}
            </Button>
          </Flex>
        </div>

        <Flex align="center" justify="space-between" gap={12} wrap="wrap" style={{ marginTop: 8 }}>
          {heading(t('referenceTemplatesTeam', { defaultValue: 'Team templates' }))}
          <Input
            allowClear
            size="small"
            style={{ width: 240 }}
            prefix={<SearchOutlined />}
            value={search}
            placeholder={t('referenceTemplateSearch', { defaultValue: 'Search templates' })}
            aria-label={t('referenceTemplateSearch', { defaultValue: 'Search templates' })}
            onChange={e => setSearch(e.target.value)}
          />
        </Flex>

        {isLoading && !templates.length ? (
          <Skeleton active paragraph={{ rows: 3 }} />
        ) : hasError ? (
          <Flex vertical align="center" gap={8} style={{ padding: 16 }}>
            <Typography.Text type="danger">
              {t('referenceTemplatesLoadError', { defaultValue: 'Could not load the team templates.' })}
            </Typography.Text>
            <Button size="small" onClick={() => void load(search)}>
              {t('referenceRetry', { defaultValue: 'Retry' })}
            </Button>
          </Flex>
        ) : !templates.length ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              search.trim()
                ? t('referenceTemplatesNoMatch', { defaultValue: 'No template matches your search.' })
                : t('referenceTemplatesEmpty', {
                    defaultValue: 'No team templates yet. Open the board Menu and choose “Save as template”.',
                  })
            }
          />
        ) : (
          <Flex gap={12} wrap="wrap" style={{ maxHeight: '50vh', overflowY: 'auto', paddingBottom: 4 }}>
            {templates.map(template => (
              <div key={template.id} style={cardStyle} data-template-id={template.id}>
                <div style={thumbStyle}>
                  {template.has_thumbnail ? (
                    <img
                      src={projectReferenceBoardApiService.getTemplateThumbnailUrl(projectId, template.id)}
                      alt={t('referenceTemplateThumbnailAlt', { defaultValue: 'Preview of {{name}}', name: template.name })}
                      loading="lazy"
                      style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                    />
                  ) : (
                    <AppstoreAddOutlined aria-hidden />
                  )}
                </div>
                <Flex vertical gap={4} style={{ padding: 10 }}>
                  <Typography.Text strong ellipsis={{ tooltip: template.name }}>
                    {template.name}
                  </Typography.Text>
                  {template.description && (
                    <Typography.Paragraph type="secondary" style={{ margin: 0, fontSize: 12 }} ellipsis={{ rows: 2 }}>
                      {template.description}
                    </Typography.Paragraph>
                  )}
                  <Flex align="center" gap={6} style={{ minWidth: 0 }}>
                    <Avatar size={18} src={template.created_by_avatar || undefined}>
                      {(template.created_by_name ?? '?').charAt(0).toUpperCase()}
                    </Avatar>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }} ellipsis>
                      {template.created_by_name ?? t('referenceUploaderUnknown', { defaultValue: 'Unknown user' })}
                      {' · '}
                      {formatDate(template.created_at)}
                    </Typography.Text>
                  </Flex>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {t('referenceTemplateItemCount', { defaultValue: '{{count}} items', count: template.item_count })}
                    {!template.has_media && ` · ${t('referenceTemplateNoImages', { defaultValue: 'no images' })}`}
                  </Typography.Text>
                  <Flex gap={4} align="center">
                    <Button
                      size="small"
                      type="primary"
                      style={{ flex: 1 }}
                      loading={insertingId === template.id}
                      disabled={Boolean(insertingId) && insertingId !== template.id}
                      onClick={() => onInsert(template)}
                    >
                      {addLabel}
                    </Button>
                    {template.can_manage && (
                      <>
                        <Tooltip title={t('referenceTemplateRename', { defaultValue: 'Rename' })}>
                          <Button
                            size="small"
                            type="text"
                            icon={<EditOutlined />}
                            aria-label={t('referenceTemplateRename', { defaultValue: 'Rename' })}
                            onClick={() => {
                              setRenameValue(template.name);
                              setRenaming(template);
                            }}
                          />
                        </Tooltip>
                        <Popconfirm
                          title={t('referenceTemplateDeleteConfirm', { defaultValue: 'Delete this template for the whole team?' })}
                          okText={t('referenceDelete', { defaultValue: 'Delete' })}
                          cancelText={t('referenceCancel', { defaultValue: 'Cancel' })}
                          okButtonProps={{ danger: true }}
                          onConfirm={() => remove(template)}
                        >
                          <Button
                            size="small"
                            type="text"
                            danger
                            icon={<DeleteOutlined />}
                            aria-label={t('referenceTemplateDelete', { defaultValue: 'Delete template' })}
                          />
                        </Popconfirm>
                      </>
                    )}
                  </Flex>
                </Flex>
              </div>
            ))}
          </Flex>
        )}
      </Flex>

      <Modal
        open={Boolean(renaming)}
        title={t('referenceTemplateRenameTitle', { defaultValue: 'Rename template' })}
        okText={t('referenceTemplateRename', { defaultValue: 'Rename' })}
        cancelText={t('referenceCancel', { defaultValue: 'Cancel' })}
        okButtonProps={{ disabled: !renameValue.trim(), loading: isBusy }}
        onOk={() => void rename()}
        onCancel={() => setRenaming(null)}
        destroyOnClose
      >
        <Input
          value={renameValue}
          maxLength={TEMPLATE_NAME_MAX}
          autoFocus
          aria-label={t('referenceTemplateName', { defaultValue: 'Name' })}
          onChange={e => setRenameValue(e.target.value)}
          onPressEnter={() => void rename()}
        />
      </Modal>
    </Modal>
  );
};
