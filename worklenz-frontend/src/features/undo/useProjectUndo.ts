import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { fetchTasksV3 } from '@/features/task-management/task-management.slice';
import { fetchPhasesByProjectId } from '@/features/projects/singleProject/phase/phases.slice';
import { describeClipboardError, showError, showInfo, showSuccess } from '@/features/clipboard/clipboard-feedback';
import { getUndoStack, UndoEntry, useUndoSnapshot } from './undo-stack';

/**
 * Undo / redo of the current project: runs the top entry (or a given one), refreshes the task
 * list, and tells the user what happened. A failed undo is reported and its entry dropped.
 */
export const useProjectUndo = (projectId: string | undefined) => {
  const { t } = useTranslation('clipboard');
  const dispatch = useAppDispatch();
  const snapshot = useUndoSnapshot(projectId);

  const refresh = useCallback(() => {
    if (!projectId) return;
    dispatch(fetchTasksV3(projectId));
    dispatch(fetchPhasesByProjectId(projectId));
  }, [dispatch, projectId]);

  const undo = useCallback(
    async (entry?: UndoEntry) => {
      if (!projectId) return;
      const result = await getUndoStack(projectId).undo(entry);
      if (result.status === 'empty') {
        showInfo(t('undo.nothing', { defaultValue: 'Nothing to undo' }));
      } else if (result.status === 'done') {
        refresh();
        showSuccess({ title: t('undo.done', { action: result.label, defaultValue: 'Undone: {{action}}' }), t });
      } else if (result.status === 'failed') {
        refresh();
        showError(
          t('undo.failed', { action: result.label, defaultValue: 'Could not undo: {{action}}' }),
          describeClipboardError(result.error, t)
        );
      }
    },
    [projectId, refresh, t]
  );

  const redo = useCallback(async () => {
    if (!projectId) return;
    const result = await getUndoStack(projectId).redo();
    if (result.status === 'empty') {
      showInfo(t('undo.nothingToRedo', { defaultValue: 'Nothing to redo' }));
    } else if (result.status === 'failed') {
      refresh();
      showError(
        t('undo.redoFailed', { action: result.label, defaultValue: 'Could not redo: {{action}}' }),
        describeClipboardError(result.error, t)
      );
    }
  }, [projectId, refresh, t]);

  const push = useCallback(
    (entry: UndoEntry) => {
      if (projectId) getUndoStack(projectId).push(entry);
    },
    [projectId]
  );

  return { undo, redo, push, ...snapshot };
};
