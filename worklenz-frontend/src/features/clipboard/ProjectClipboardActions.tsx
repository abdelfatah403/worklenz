import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SnippetsOutlined } from '@ant-design/icons';
import { Copy, Scissors } from 'lucide-react';
import { Button, Tooltip } from '@/shared/antd-imports';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAuthService } from '@/hooks/useAuth';
import { clipboardApiService } from '@/api/clipboard/clipboard.api.service';
import CopyProjectModal, { PROJECTS_CHANGED_EVENT } from './CopyProjectModal';
import { clearClipboard, clipboardForTeam, selectClipboardEntry, setClipboard } from './clipboard.slice';
import { describeClipboardError, showError, showInfo, showSuccess } from './clipboard-feedback';

interface ProjectLike {
  id?: string;
  name?: string;
  category_id?: string | null;
  is_guest?: boolean;
  is_project_manager?: boolean;
  permissions?: { settings?: boolean } | null;
}

interface ProjectClipboardActionsProps {
  project: ProjectLike;
  /** Cut only makes sense where the project can be pasted into another category (the projects list). */
  allowCut?: boolean;
  buttonClassName?: string;
  shape?: 'circle' | 'default';
}

/**
 * "Copy project" (opens the copy dialog) and, in the projects list, "Cut project" (then "Paste
 * project here" on a category group moves it there). Shown only to people who may do it; the server
 * checks again.
 */
export const ProjectClipboardActions: React.FC<ProjectClipboardActionsProps> = ({
  project,
  allowCut = false,
  buttonClassName,
  shape = 'default',
}) => {
  const { t } = useTranslation('clipboard');
  const dispatch = useAppDispatch();
  const authService = useAuthService();
  const teamId = authService.getCurrentSession()?.team_id;
  const isOwnerOrAdmin = authService.isOwnerOrAdmin();
  const [open, setOpen] = useState(false);

  if (!project.id || project.is_guest) return null;
  const canCopy = isOwnerOrAdmin || project.is_project_manager === true;
  const canCut = allowCut && (project.permissions?.settings ?? isOwnerOrAdmin);
  if (!canCopy && !canCut) return null;

  const cut = () => {
    if (!teamId || !project.id) return;
    dispatch(
      setClipboard({
        kind: 'project',
        mode: 'cut',
        teamId,
        projectId: project.id,
        projectName: project.name,
        categoryId: project.category_id ?? null,
        at: Date.now(),
      })
    );
    showInfo(
      t('toast.projectCut', { name: project.name, defaultValue: 'Project "{{name}}" cut' }),
      t('toast.projectCutHint', {
        defaultValue: 'Group the projects list by category, then use "Paste project here" on the category it should move to.',
      })
    );
  };

  const isText = shape === 'default';
  return (
    <>
      {canCopy && (
        <Tooltip title={t('actions.copyProject', { defaultValue: 'Copy project' })}>
          <Button
            className={buttonClassName}
            type={isText ? 'text' : 'default'}
            size={isText ? 'small' : 'middle'}
            shape={isText ? undefined : 'circle'}
            icon={<Copy size={15} aria-hidden />}
            aria-label={t('actions.copyProject', { defaultValue: 'Copy project' })}
            data-testid="copy-project-button"
            onClick={e => {
              e.stopPropagation();
              setOpen(true);
            }}
          />
        </Tooltip>
      )}
      {canCut && (
        <Tooltip title={t('actions.cutProject', { defaultValue: 'Cut project (move to another category)' })}>
          <Button
            className={buttonClassName}
            type="text"
            size="small"
            icon={<Scissors size={15} aria-hidden />}
            aria-label={t('actions.cutProject', { defaultValue: 'Cut project (move to another category)' })}
            data-testid="cut-project-button"
            onClick={e => {
              e.stopPropagation();
              cut();
            }}
          />
        </Tooltip>
      )}
      {canCopy && (
        <CopyProjectModal
          open={open}
          projectId={project.id}
          projectName={project.name || ''}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
};

interface PasteProjectHereProps {
  /** Group key of the projects list: a category id, or "uncategorized". */
  groupKey: string;
  groupName: string;
  groupBy: string | undefined;
}

/** On a category group of the projects list: moves the cut project into that category. */
export const PasteProjectHere: React.FC<PasteProjectHereProps> = ({ groupKey, groupName, groupBy }) => {
  const { t } = useTranslation('clipboard');
  const dispatch = useAppDispatch();
  const teamId = useAuthService().getCurrentSession()?.team_id;
  const entry = clipboardForTeam(useAppSelector(selectClipboardEntry), teamId);
  const [saving, setSaving] = useState(false);

  if (!entry || entry.kind !== 'project' || groupBy !== 'category') return null;
  const categoryId = groupKey === 'uncategorized' ? null : groupKey;
  if ((entry.categoryId ?? null) === categoryId) return null;

  const paste = async (event: React.MouseEvent) => {
    event.stopPropagation();
    setSaving(true);
    try {
      await clipboardApiService.moveProjectToCategory(entry.projectId, categoryId);
      dispatch(clearClipboard());
      window.dispatchEvent(new CustomEvent(PROJECTS_CHANGED_EVENT));
      showSuccess({
        title: t('toast.projectMoved', {
          name: entry.projectName,
          category: groupName,
          defaultValue: 'Project "{{name}}" moved to "{{category}}"',
        }),
        t,
      });
    } catch (error) {
      showError(t('toast.pasteFailed', { defaultValue: 'Could not paste' }), describeClipboardError(error, t));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Button size="small" type="dashed" icon={<SnippetsOutlined />} loading={saving} onClick={paste} data-testid="paste-project-here">
      {t('actions.pasteProjectNamed', { name: entry.projectName, defaultValue: 'Paste "{{name}}" here' })}
    </Button>
  );
};

export default ProjectClipboardActions;
