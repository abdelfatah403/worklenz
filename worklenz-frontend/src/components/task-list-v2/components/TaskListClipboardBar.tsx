import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import { Keyboard, Redo2, Undo2 } from 'lucide-react';
import { Button, Tooltip } from '@/shared/antd-imports';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { CLIPBOARD_STORAGE_KEY, loadClipboard, syncClipboard } from '@/features/clipboard/clipboard.slice';
import useTaskCreationPermission from '@/hooks/useTaskCreationPermission';
import ClipboardChip from '@/features/clipboard/ClipboardChip';
import { useTaskClipboard } from '@/features/clipboard/useTaskClipboard';
import { withShortcutHint } from '@/features/shortcuts/shortcuts-registry';
import { taskListUi } from '@/features/shortcuts/task-list-ui.store';
import { useProjectUndo } from '@/features/undo/useProjectUndo';

/**
 * Right end of the task list toolbar: the clipboard chip ("3 tasks copied · Paste here · Clear"),
 * Undo / Redo, and the keyboard shortcuts button.
 */
export const TaskListClipboardBar: React.FC = () => {
  const { t } = useTranslation('clipboard');
  const { projectId } = useParams();
  const project = useAppSelector(state => state.projectReducer.project);
  const { canCreateTask } = useTaskCreationPermission();
  const { entry, paste, clear } = useTaskClipboard(projectId);
  const { undo, redo, canUndo, canRedo, undoLabel, redoLabel, busy } = useProjectUndo(projectId);
  const [isPasting, setIsPasting] = useState(false);
  const dispatch = useAppDispatch();

  // Copy in one browser tab, paste in another: follow the clipboard kept in localStorage.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === CLIPBOARD_STORAGE_KEY) dispatch(syncClipboard(loadClipboard()));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [dispatch]);

  const isGuest = project?.is_guest === true;
  const canManagePhases = !project?.permissions || project.permissions.phases === true;
  const canPaste =
    !isGuest &&
    !!entry &&
    (entry.kind === 'tasks' ? canCreateTask || (entry.mode === 'cut' && entry.projectId === projectId) : entry.kind === 'phase' && canManagePhases);

  const handlePaste = async () => {
    setIsPasting(true);
    try {
      await paste({});
    } finally {
      setIsPasting(false);
    }
  };

  return (
    <div className="flex items-center gap-1" data-testid="task-list-clipboard-bar">
      {entry && entry.kind !== 'project' && (
        <ClipboardChip entry={entry} canPaste={canPaste} isPasting={isPasting} onPaste={handlePaste} onClear={clear} />
      )}
      {!isGuest && (
        <>
          <Tooltip
            title={withShortcutHint(
              undoLabel
                ? t('undo.undoAction', { action: undoLabel, defaultValue: 'Undo: {{action}}' })
                : t('undo.button', { defaultValue: 'Undo' }),
              'undo'
            )}
          >
            <Button
              type="text"
              size="small"
              className="task-toolbar-icon"
              icon={<Undo2 size={16} />}
              disabled={!canUndo || busy}
              aria-label={t('undo.button', { defaultValue: 'Undo' })}
              onClick={() => void undo()}
              data-testid="undo-button"
            />
          </Tooltip>
          <Tooltip
            title={withShortcutHint(
              redoLabel
                ? t('undo.redoAction', { action: redoLabel, defaultValue: 'Redo: {{action}}' })
                : t('undo.redoButton', { defaultValue: 'Redo' }),
              'redo'
            )}
          >
            <Button
              type="text"
              size="small"
              className="task-toolbar-icon"
              icon={<Redo2 size={16} />}
              disabled={!canRedo || busy}
              aria-label={t('undo.redoButton', { defaultValue: 'Redo' })}
              onClick={() => void redo()}
              data-testid="redo-button"
            />
          </Tooltip>
        </>
      )}
      <Tooltip title={withShortcutHint(t('shortcuts.title', { defaultValue: 'Keyboard shortcuts' }), 'help')}>
        <Button
          type="text"
          size="small"
          className="task-toolbar-icon"
          icon={<Keyboard size={16} />}
          aria-label={t('shortcuts.title', { defaultValue: 'Keyboard shortcuts' })}
          onClick={() => taskListUi.setHelpOpen(true)}
          data-testid="shortcuts-button"
        />
      </Tooltip>
    </div>
  );
};

export default TaskListClipboardBar;
