import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAuthService } from '@/hooks/useAuth';
import { clearSelection } from '@/features/task-management/selection.slice';
import { fetchTasksV3 } from '@/features/task-management/task-management.slice';
import { fetchPhasesByProjectId } from '@/features/projects/singleProject/phase/phases.slice';
import {
  clipboardApiService,
  IPastePhaseResult,
  IPasteTasksRequest,
  IPasteTasksResult,
  PasteGroupType,
} from '@/api/clipboard/clipboard.api.service';
import { useProjectUndo } from '@/features/undo/useProjectUndo';
import { UndoEntry } from '@/features/undo/undo-stack';
import {
  ClipboardMode,
  clearClipboard,
  clipboardForTeam,
  selectClipboardEntry,
  setClipboard,
} from './clipboard.slice';
import { describeClipboardError, describeSkipped, showError, showInfo, showSuccess } from './clipboard-feedback';

export interface PasteTarget {
  phaseId?: string | null;
  group?: { type: PasteGroupType; id: string } | null;
}

/** Where a task-list group puts pasted tasks. Groups that are not a place to paste return null. */
export const pasteTargetForGroup = (
  grouping: string | null | undefined,
  groupId: string | null | undefined,
  unmappedGroupIds: string[] = ['Unmapped', 'unmapped']
): PasteTarget | null => {
  if (!grouping || !groupId || unmappedGroupIds.includes(groupId)) return null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(groupId)) return null;
  if (grouping === 'phase') return { phaseId: groupId };
  if (grouping === 'status') return { group: { type: 'status', id: groupId } };
  if (grouping === 'priority') return { group: { type: 'priority', id: groupId } };
  return null;
};

/**
 * Copy / cut / paste for the tasks and phases of the open project. Paste asks the server to do the
 * work, refreshes the list, reports what was pasted and what had to be left out, and records how
 * to undo it.
 */
export const useTaskClipboard = (projectId: string | undefined) => {
  const { t } = useTranslation('clipboard');
  const dispatch = useAppDispatch();
  const teamId = useAuthService().getCurrentSession()?.team_id;
  const rawEntry = useAppSelector(selectClipboardEntry);
  const entry = useMemo(() => clipboardForTeam(rawEntry, teamId), [rawEntry, teamId]);
  const projectName = useAppSelector(state => state.projectReducer.project?.name);
  const taskEntities = useAppSelector(state => state.taskManagement.entities);
  const { push, undo } = useProjectUndo(projectId);

  const refresh = useCallback(() => {
    if (!projectId) return;
    dispatch(fetchTasksV3(projectId));
    dispatch(fetchPhasesByProjectId(projectId));
  }, [dispatch, projectId]);

  const copyTasks = useCallback(
    (taskIds: string[], mode: ClipboardMode) => {
      if (!projectId || !teamId || !taskIds.length) return;
      const tasks = taskIds.map(id => {
        const task = taskEntities[id];
        return { id, name: task?.title || task?.name || '' };
      });
      dispatch(setClipboard({ kind: 'tasks', mode, teamId, projectId, projectName, tasks, at: Date.now() }));
      showInfo(
        mode === 'cut'
          ? t('toast.tasksCut', {
              count: tasks.length,
              defaultValue_one: '{{count}} task cut. Paste it where it should go.',
              defaultValue_other: '{{count}} tasks cut. Paste them where they should go.',
            })
          : t('toast.tasksCopied', {
              count: tasks.length,
              defaultValue_one: '{{count}} task copied',
              defaultValue_other: '{{count}} tasks copied',
            })
      );
    },
    [dispatch, projectId, projectName, taskEntities, teamId, t]
  );

  const copyPhase = useCallback(
    (phaseId: string, phaseName: string, mode: ClipboardMode) => {
      if (!projectId || !teamId) return;
      dispatch(setClipboard({ kind: 'phase', mode, teamId, projectId, projectName, phaseId, phaseName, at: Date.now() }));
      showInfo(
        mode === 'cut'
          ? t('toast.phaseCut', { name: phaseName, defaultValue: 'Phase "{{name}}" cut. Paste it in the project it should move to.' })
          : t('toast.phaseCopied', { name: phaseName, defaultValue: 'Phase "{{name}}" copied' })
      );
    },
    [dispatch, projectId, projectName, teamId, t]
  );

  const clear = useCallback(() => {
    dispatch(clearClipboard());
  }, [dispatch]);

  // Redo runs the same paste again: the callbacks reach themselves through these refs.
  const runPasteTasksRef = useRef<(request: IPasteTasksRequest, options?: { duplicate?: boolean }) => Promise<IPasteTasksResult | null>>(
    async () => null
  );
  const runPastePhaseRef = useRef<(request: { mode: ClipboardMode; phase_id: string; target_project_id: string }) => Promise<IPastePhaseResult | null>>(
    async () => null
  );

  const runPasteTasks = useCallback(
    async (request: IPasteTasksRequest, options: { duplicate?: boolean } = {}): Promise<IPasteTasksResult | null> => {
      try {
        const response = await clipboardApiService.pasteTasks(request);
        const result = response.body;
        if (!response.done || !result) throw new Error('paste failed');
        if (result.noop) {
          showInfo(t('toast.alreadyHere', { defaultValue: 'These tasks are already here. Paste them into another phase, group or project.' }));
          return result;
        }
        refresh();

        const title = options.duplicate
          ? t('toast.duplicated', { count: result.count, defaultValue_one: '{{count}} task duplicated', defaultValue_other: '{{count}} tasks duplicated' })
          : request.mode === 'cut'
            ? t('toast.tasksMoved', { count: result.count, defaultValue_one: '{{count}} task moved', defaultValue_other: '{{count}} tasks moved' })
            : t('toast.tasksPasted', { count: result.count, defaultValue_one: '{{count}} task pasted', defaultValue_other: '{{count}} tasks pasted' });
        const lines = describeSkipped(result.skipped, t);
        const subtasks = result.total_count - result.count;
        if (subtasks > 0) {
          lines.unshift(t('toast.withSubtasks', { count: subtasks, defaultValue_one: 'With {{count}} subtask.', defaultValue_other: 'With {{count}} subtasks.' }));
        }

        let undoEntry: UndoEntry | undefined;
        const token = result.undo_token;
        if (token) {
          undoEntry = {
            label: title,
            undo: async () => {
              await clipboardApiService.undoPaste(token);
            },
            redo: async () => {
              await runPasteTasksRef.current(request, options);
            },
          };
          push(undoEntry);
        }
        showSuccess({ title, lines, projectId, undoEntry, onUndo: undo, t });
        return result;
      } catch (error) {
        showError(t('toast.pasteFailed', { defaultValue: 'Could not paste' }), describeClipboardError(error, t));
        return null;
      }
    },
    [projectId, push, refresh, t, undo]
  );

  useEffect(() => {
    runPasteTasksRef.current = runPasteTasks;
  }, [runPasteTasks]);

  /** Pastes the copied / cut tasks into the open project. */
  const pasteTasks = useCallback(
    async (target: PasteTarget = {}) => {
      if (!projectId || !entry || entry.kind !== 'tasks') return null;
      const result = await runPasteTasks({
        mode: entry.mode,
        task_ids: entry.tasks.map(task => task.id),
        target_project_id: projectId,
        target_phase_id: target.phaseId ?? null,
        target_group: target.group ?? null,
      });
      // A cut is used up once it is pasted. A copy stays, to paste again elsewhere.
      if (result && !result.noop && entry.mode === 'cut') {
        dispatch(clearClipboard());
        dispatch(clearSelection());
      }
      return result;
    },
    [dispatch, entry, projectId, runPasteTasks]
  );

  /** Ctrl+D: copy + paste in place, without touching the clipboard. */
  const duplicateTasks = useCallback(
    async (taskIds: string[]) => {
      if (!projectId || !taskIds.length) return null;
      return runPasteTasks(
        { mode: 'copy', task_ids: taskIds, target_project_id: projectId, target_phase_id: null, target_group: null },
        { duplicate: true }
      );
    },
    [projectId, runPasteTasks]
  );

  const runPastePhase = useCallback(
    async (request: { mode: ClipboardMode; phase_id: string; target_project_id: string }): Promise<IPastePhaseResult | null> => {
      try {
        const response = await clipboardApiService.pastePhase(request);
        const result = response.body;
        if (!response.done || !result) throw new Error('paste failed');
        if (result.noop) {
          showInfo(t('toast.phaseAlreadyHere', { defaultValue: 'This phase is already in this project. Open another project to move it there.' }));
          return result;
        }
        refresh();
        const taskCount = result.tasks?.total_count ?? 0;
        const title =
          request.mode === 'cut'
            ? t('toast.phaseMoved', { name: result.phase_name, defaultValue: 'Phase "{{name}}" moved here' })
            : t('toast.phasePasted', { name: result.phase_name, defaultValue: 'Phase "{{name}}" pasted' });
        const lines = [
          t('toast.phaseTasks', { count: taskCount, defaultValue_one: 'With {{count}} task.', defaultValue_other: 'With {{count}} tasks.' }),
          ...describeSkipped(result.tasks?.skipped, t),
        ];
        if (result.phase_assignees_removed > 0) {
          lines.push(
            t('skipped.phaseAssignees', {
              count: result.phase_assignees_removed,
              defaultValue_one: '{{count}} phase assignee was not kept: this project does not use phase assignees.',
              defaultValue_other: '{{count}} phase assignees were not kept: this project does not use phase assignees.',
            })
          );
        }
        let undoEntry: UndoEntry | undefined;
        const token = result.undo_token;
        if (token) {
          undoEntry = {
            label: title,
            undo: async () => {
              await clipboardApiService.undoPaste(token);
            },
            redo: async () => {
              await runPastePhaseRef.current(request);
            },
          };
          push(undoEntry);
        }
        showSuccess({ title, lines, projectId, undoEntry, onUndo: undo, t });
        return result;
      } catch (error) {
        showError(t('toast.pasteFailed', { defaultValue: 'Could not paste' }), describeClipboardError(error, t));
        return null;
      }
    },
    [projectId, push, refresh, t, undo]
  );

  useEffect(() => {
    runPastePhaseRef.current = runPastePhase;
  }, [runPastePhase]);

  const pastePhase = useCallback(async () => {
    if (!projectId || !entry || entry.kind !== 'phase') return null;
    const result = await runPastePhase({ mode: entry.mode, phase_id: entry.phaseId, target_project_id: projectId });
    if (result && !result.noop && entry.mode === 'cut') dispatch(clearClipboard());
    return result;
  }, [dispatch, entry, projectId, runPastePhase]);

  /** Ctrl+V: whatever is on the clipboard goes to the right place. */
  const paste = useCallback(
    async (target: PasteTarget = {}) => {
      if (!entry) {
        showInfo(t('toast.empty', { defaultValue: 'Nothing to paste. Copy or cut tasks first.' }));
        return;
      }
      if (entry.kind === 'tasks') await pasteTasks(target);
      else if (entry.kind === 'phase') await pastePhase();
    },
    [entry, pastePhase, pasteTasks, t]
  );

  return { entry, copyTasks, copyPhase, clear, paste, pasteTasks, pastePhase, duplicateTasks };
};
