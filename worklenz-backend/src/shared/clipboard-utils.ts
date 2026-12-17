import { isValidUuid } from "./validation-helpers";

/**
 * Pure helpers of the Worklenz clipboard (copy / cut / paste of tasks, phases and projects).
 * No database access here: everything is unit-tested directly.
 */

export const CLIPBOARD_MODES = ["copy", "cut"] as const;
export type ClipboardMode = (typeof CLIPBOARD_MODES)[number];

export const PASTE_GROUP_TYPES = ["status", "priority", "phase"] as const;
export type PasteGroupType = (typeof PASTE_GROUP_TYPES)[number];

/** Upper bounds that keep one paste inside one reasonable transaction. */
export const MAX_PASTE_ROOT_TASKS = 500;
export const MAX_PASTE_TOTAL_TASKS = 5000;
export const PROJECT_NAME_MAX_LENGTH = 100;

export interface IPasteTargetGroup {
  type: PasteGroupType;
  id: string;
}

export interface IPasteTasksPayload {
  mode: ClipboardMode;
  task_ids: string[];
  target_project_id: string;
  target_phase_id: string | null;
  target_group: IPasteTargetGroup | null;
}

export interface IPastePhasePayload {
  mode: ClipboardMode;
  phase_id: string;
  target_project_id: string;
}

export interface ICopyProjectOptions {
  tasks: boolean;
  phases: boolean;
  statuses: boolean;
  labels: boolean;
  custom_columns: boolean;
  members: boolean;
  phase_assignees: boolean;
  reference_board: boolean;
  /** Waymark boards with their images, files and website copies. */
  waymark: boolean;
}

export interface ICopyProjectPayload {
  name: string;
  options: ICopyProjectOptions;
}

export const DEFAULT_COPY_PROJECT_OPTIONS: ICopyProjectOptions = {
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

export type ParseResult<T> = { ok: true; value: T } | { ok: false; message: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isMode = (value: unknown): value is ClipboardMode =>
  typeof value === "string" && (CLIPBOARD_MODES as readonly string[]).includes(value);

const isGroupType = (value: unknown): value is PasteGroupType =>
  typeof value === "string" && (PASTE_GROUP_TYPES as readonly string[]).includes(value);

/** Validates POST /tasks/paste. A phase group and target_phase_id mean the same thing. */
export const parsePasteTasksPayload = (body: unknown): ParseResult<IPasteTasksPayload> => {
  if (!isRecord(body)) return { ok: false, message: "Invalid request" };
  if (!isMode(body.mode)) return { ok: false, message: "mode must be copy or cut" };

  const ids = body.task_ids;
  if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => typeof id === "string" && isValidUuid(id))) {
    return { ok: false, message: "task_ids must be a non-empty list of task IDs" };
  }
  const taskIds = [...new Set(ids as string[])];
  if (taskIds.length > MAX_PASTE_ROOT_TASKS) {
    return { ok: false, message: `You can paste at most ${MAX_PASTE_ROOT_TASKS} tasks at once` };
  }

  if (typeof body.target_project_id !== "string" || !isValidUuid(body.target_project_id)) {
    return { ok: false, message: "target_project_id is required" };
  }

  let targetPhaseId: string | null = null;
  if (body.target_phase_id !== undefined && body.target_phase_id !== null && body.target_phase_id !== "") {
    if (typeof body.target_phase_id !== "string" || !isValidUuid(body.target_phase_id)) {
      return { ok: false, message: "target_phase_id is invalid" };
    }
    targetPhaseId = body.target_phase_id;
  }

  let targetGroup: IPasteTargetGroup | null = null;
  if (body.target_group !== undefined && body.target_group !== null) {
    const group = body.target_group;
    if (!isRecord(group) || !isGroupType(group.type) || typeof group.id !== "string" || !isValidUuid(group.id)) {
      return { ok: false, message: "target_group is invalid" };
    }
    if (group.type === "phase") {
      if (targetPhaseId && targetPhaseId !== group.id) {
        return { ok: false, message: "target_group and target_phase_id point to different phases" };
      }
      targetPhaseId = group.id;
    } else {
      targetGroup = { type: group.type, id: group.id };
    }
  }

  return {
    ok: true,
    value: {
      mode: body.mode,
      task_ids: taskIds,
      target_project_id: body.target_project_id,
      target_phase_id: targetPhaseId,
      target_group: targetGroup,
    },
  };
};

/** Validates POST /task-phases/paste. */
export const parsePastePhasePayload = (body: unknown): ParseResult<IPastePhasePayload> => {
  if (!isRecord(body)) return { ok: false, message: "Invalid request" };
  if (!isMode(body.mode)) return { ok: false, message: "mode must be copy or cut" };
  if (typeof body.phase_id !== "string" || !isValidUuid(body.phase_id)) {
    return { ok: false, message: "phase_id is required" };
  }
  if (typeof body.target_project_id !== "string" || !isValidUuid(body.target_project_id)) {
    return { ok: false, message: "target_project_id is required" };
  }
  return {
    ok: true,
    value: { mode: body.mode, phase_id: body.phase_id, target_project_id: body.target_project_id },
  };
};

/** Validates POST /projects/:id/copy. Unknown or missing options fall back to the defaults. */
export const parseCopyProjectPayload = (body: unknown): ParseResult<ICopyProjectPayload> => {
  if (!isRecord(body)) return { ok: false, message: "Invalid request" };
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) return { ok: false, message: "Project name is required" };
  if (name.length > PROJECT_NAME_MAX_LENGTH) {
    return { ok: false, message: `Project name cannot be longer than ${PROJECT_NAME_MAX_LENGTH} characters` };
  }

  const raw = isRecord(body.options) ? body.options : {};
  const options: ICopyProjectOptions = { ...DEFAULT_COPY_PROJECT_OPTIONS };
  for (const key of Object.keys(options) as Array<keyof ICopyProjectOptions>) {
    if (raw[key] !== undefined) {
      if (typeof raw[key] !== "boolean") return { ok: false, message: `options.${key} must be true or false` };
      options[key] = raw[key] as boolean;
    }
  }
  // Phase assignees live on phases: without the phases there is nothing to attach them to.
  if (!options.phases) options.phase_assignees = false;

  return { ok: true, value: { name, options } };
};

export interface ITreeTaskRow {
  id: string;
  parent_task_id: string | null;
}

/**
 * Among the selected tasks, keeps the ones that have no selected ancestor: pasting a parent already
 * carries its subtasks, so a subtask selected together with its parent must not be pasted twice.
 * `rows` holds the selected tasks and their ancestors (id -> parent).
 */
export const pickRootTaskIds = (selectedIds: string[], rows: ITreeTaskRow[]): string[] => {
  const parentOf = new Map(rows.map((row) => [row.id, row.parent_task_id]));
  const selected = new Set(selectedIds);
  return selectedIds.filter((id) => {
    const seen = new Set<string>([id]);
    let parent = parentOf.get(id) ?? null;
    while (parent && !seen.has(parent)) {
      if (selected.has(parent)) return false;
      seen.add(parent);
      parent = parentOf.get(parent) ?? null;
    }
    return true;
  });
};

/**
 * Orders a task tree parents first (roots keep the given order) so rows can be inserted in one
 * statement and numbered in a stable, readable order.
 */
export const orderTreeParentsFirst = (rootIds: string[], rows: ITreeTaskRow[]): string[] => {
  const children = new Map<string, string[]>();
  for (const row of rows) {
    if (!row.parent_task_id) continue;
    const list = children.get(row.parent_task_id) || [];
    list.push(row.id);
    children.set(row.parent_task_id, list);
  }
  const known = new Set(rows.map((row) => row.id));
  const ordered: string[] = [];
  const visited = new Set<string>();
  const visit = (id: string) => {
    if (visited.has(id) || !known.has(id)) return;
    visited.add(id);
    ordered.push(id);
    for (const child of children.get(id) || []) visit(child);
  };
  for (const id of rootIds) visit(id);
  return ordered;
};

const normalizeName = (name: string): string => name.trim().toLowerCase();

/**
 * "Design" -> "Design (copy)" -> "Design (copy 2)"... until the name is free (case-insensitive).
 * The base is shortened when a maximum length applies.
 */
export const allocateCopiedName = (name: string, existingNames: string[], maxLength = 0): string => {
  const taken = new Set(existingNames.map(normalizeName));
  const base = name.trim();
  if (!taken.has(normalizeName(base))) return base;

  for (let index = 1; index < 1000; index += 1) {
    const suffix = index === 1 ? " (copy)" : ` (copy ${index})`;
    const room = maxLength > 0 ? Math.max(1, maxLength - suffix.length) : base.length;
    const candidate = `${base.slice(0, room).trimEnd()}${suffix}`;
    if (!taken.has(normalizeName(candidate))) return candidate;
  }
  return `${base} (copy ${Date.now()})`;
};
