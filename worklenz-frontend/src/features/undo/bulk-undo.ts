import {
  clipboardApiService,
  IRestoreValuesRequest,
  ITaskValuesSnapshot,
  RestorableField,
} from '@/api/clipboard/clipboard.api.service';
import type { UndoEntry } from './undo-stack';

/**
 * Undo of the bulk bar's changes. Right before a bulk change the list asks the server for the
 * current values of the tasks; undo sends those values back (the server checks permissions again
 * and applies all of them or none).
 */

/** The values before a bulk change, or null when they could not be read (then there is no undo). */
export const takeValuesSnapshot = async (taskIds: string[]): Promise<ITaskValuesSnapshot[] | null> => {
  if (!taskIds.length) return null;
  try {
    const response = await clipboardApiService.snapshotValues(taskIds);
    return response.done && Array.isArray(response.body) ? response.body : null;
  } catch {
    return null;
  }
};

/** Only the fields the action changed are put back, so unrelated later edits are left alone. */
export const buildRestoreRequest = (
  projectId: string,
  snapshot: ITaskValuesSnapshot[],
  fields: RestorableField[]
): IRestoreValuesRequest => ({
  project_id: projectId,
  tasks: snapshot.map(row => {
    const task: IRestoreValuesRequest['tasks'][number] = { id: row.id };
    for (const field of fields) {
      if (field === 'assignees') task.assignees = row.assignees ?? [];
      else if (field === 'status_id') task.status_id = row.status_id;
      else if (field === 'priority_id') task.priority_id = row.priority_id;
      else task[field] = row[field] ?? null;
    }
    return task;
  }),
});

export const buildRestoreEntry = (options: {
  label: string;
  projectId: string;
  snapshot: ITaskValuesSnapshot[];
  fields: RestorableField[];
  redo?: () => Promise<void>;
}): UndoEntry => ({
  label: options.label,
  undo: async () => {
    await clipboardApiService.restoreValues(
      buildRestoreRequest(options.projectId, options.snapshot, options.fields)
    );
  },
  redo: options.redo,
});
