import type { TFunction } from 'i18next';
import { Button, notification } from '@/shared/antd-imports';
import type { IPasteSkipped } from '@/api/clipboard/clipboard.api.service';
import { formatShortcut } from '@/features/shortcuts/shortcuts-registry';
import { getUndoStack, UndoEntry } from '@/features/undo/undo-stack';

/** Toasts of the clipboard and of undo, in one place so every action reads the same way. */

interface ApiErrorShape {
  response?: { status?: number; data?: { message?: string; body?: { code?: string } | null } };
}

export const getApiErrorCode = (error: unknown): string | null =>
  (error as ApiErrorShape)?.response?.data?.body?.code ?? null;

/** Translated reason for a refused clipboard / undo call. */
export const describeClipboardError = (error: unknown, t: TFunction): string => {
  const response = (error as ApiErrorShape)?.response;
  switch (getApiErrorCode(error)) {
    case 'UNDO_STALE':
      return t('errors.undoStale', {
        defaultValue: 'This can no longer be undone: the items were changed or deleted in the meantime. Nothing was changed.',
      });
    case 'UNDO_EXPIRED':
      return t('errors.undoExpired', { defaultValue: 'This action can no longer be undone.' });
    case 'PHASE_GUARD':
      return t('errors.phaseGuard', {
        defaultValue: 'Only the phase assignee can complete tasks in this phase.',
      });
    case 'NAME_TAKEN':
      return t('errors.nameTaken', { defaultValue: 'A project with this name already exists.' });
    case 'TASKS_GONE':
    case 'TASKS_CHANGED':
      return t('errors.tasksGone', {
        defaultValue: 'Some of the tasks no longer exist or were changed. Copy them again.',
      });
    case 'PHASE_GONE':
      return t('errors.phaseGone', { defaultValue: 'The phase no longer exists. Copy it again.' });
    case 'DEPENDENCIES':
      return t('errors.dependencies', {
        defaultValue: 'Some tasks cannot move to this status until their dependencies are completed.',
      });
    case 'PROJECT_LIMIT':
      return t('errors.projectLimit', { defaultValue: 'Your plan does not allow more projects.' });
    default:
      break;
  }
  if (response?.status === 403) {
    return t('errors.forbidden', { defaultValue: 'You do not have permission to do this here.' });
  }
  if (response?.status === 404) {
    return t('errors.notFound', { defaultValue: 'The destination or the copied items no longer exist.' });
  }
  return t('errors.generic', { defaultValue: 'Something went wrong. Nothing was changed.' });
};

/** One line per kind of thing that could not be carried over. */
export const describeSkipped = (skipped: IPasteSkipped | null | undefined, t: TFunction): string[] => {
  if (!skipped) return [];
  const lines: string[] = [];
  if (skipped.assignees_removed > 0) {
    lines.push(
      t('skipped.assignees', {
        count: skipped.assignees_removed,
        defaultValue_one: '{{count}} assignee who is not in this project was removed.',
        defaultValue_other: '{{count}} assignees who are not in this project were removed.',
      })
    );
  }
  if (skipped.custom_columns_skipped > 0) {
    lines.push(
      t('skipped.customColumns', {
        count: skipped.custom_columns_skipped,
        defaultValue_one: '{{count}} custom column does not exist here, so its values were left out.',
        defaultValue_other: '{{count}} custom columns do not exist here, so their values were left out.',
      })
    );
  }
  if (skipped.dependencies_removed > 0) {
    lines.push(
      t('skipped.dependencies', {
        count: skipped.dependencies_removed,
        defaultValue_one: '{{count}} dependency on a task of the other project was removed.',
        defaultValue_other: '{{count}} dependencies on tasks of the other project were removed.',
      })
    );
  }
  if (skipped.statuses_reset > 0) {
    lines.push(
      t('skipped.statusesReset', {
        count: skipped.statuses_reset,
        defaultValue_one: '{{count}} completed task was pasted as To Do: only the phase assignee completes tasks in this phase.',
        defaultValue_other: '{{count}} completed tasks were pasted as To Do: only the phase assignee completes tasks in this phase.',
      })
    );
  }
  return lines;
};

export const showError = (title: string, description?: string) => {
  notification.error({ message: title, description, placement: 'bottomRight', duration: 6 });
};

export const showInfo = (title: string, description?: string) => {
  notification.info({ message: title, description, placement: 'bottomRight', duration: 4 });
};

interface SuccessToastOptions {
  title: string;
  lines?: string[];
  /** Adds an "Undo" button for this entry of the project's undo stack. */
  projectId?: string;
  undoEntry?: UndoEntry;
  onUndo?: (entry: UndoEntry) => void;
  t: TFunction;
}

let toastSeq = 0;

export const showSuccess = ({ title, lines = [], projectId, undoEntry, onUndo, t }: SuccessToastOptions) => {
  const key = `clipboard-toast-${(toastSeq += 1)}`;
  const canUndo = !!(projectId && undoEntry && onUndo && getUndoStack(projectId).has(undoEntry));
  notification.success({
    key,
    message: title,
    description: lines.length ? (
      <div>
        {lines.map(line => (
          <div key={line}>{line}</div>
        ))}
      </div>
    ) : undefined,
    placement: 'bottomRight',
    duration: canUndo ? 8 : 4,
    btn: canUndo ? (
      <Button
        size="small"
        type="link"
        data-testid="toast-undo"
        onClick={() => {
          notification.destroy(key);
          onUndo?.(undoEntry as UndoEntry);
        }}
      >
        {t('undo.button', { defaultValue: 'Undo' })} ({formatShortcut('undo')})
      </Button>
    ) : undefined,
  });
};
