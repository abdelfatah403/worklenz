/**
 * The phase of a task follows its line of parents. Only the top task usually carries a task_phase row;
 * a subtask, and a subtask of a subtask (at any depth), belongs to the phase of the nearest task above it
 * that has one. These builders walk up the whole line, so phase-scoped people see nested subtasks too.
 *
 * `suffix` keeps the aliases unique when a builder is used more than once in the same query.
 */

/** Deepest line of parents walked; guards against a broken parent loop. */
const MAX_DEPTH = 20;

const lineageCte = (taskIdExpression: string, s: string): string => `
  WITH RECURSIVE tpl_line_${s}(id, parent_task_id, depth) AS (
    SELECT tpl_t_${s}.id, tpl_t_${s}.parent_task_id, 0
    FROM tasks tpl_t_${s}
    WHERE tpl_t_${s}.id = ${taskIdExpression}
    UNION ALL
    SELECT tpl_p_${s}.id, tpl_p_${s}.parent_task_id, tpl_line_${s}.depth + 1
    FROM tpl_line_${s}
           JOIN tasks tpl_p_${s} ON tpl_p_${s}.id = tpl_line_${s}.parent_task_id
    WHERE tpl_line_${s}.depth < ${MAX_DEPTH}
  )`;

/**
 * SQL selecting every phase id on the task's line (the task itself and all the tasks above it).
 * Use inside `IN (...)` or `EXISTS (...)`.
 */
export const buildTaskLineagePhaseIdsSql = (taskIdExpression: string, suffix = "a"): string => `
  ${lineageCte(taskIdExpression, suffix)}
  SELECT tpl_tp_${suffix}.phase_id
  FROM tpl_line_${suffix}
         JOIN task_phase tpl_tp_${suffix} ON tpl_tp_${suffix}.task_id = tpl_line_${suffix}.id`;

/**
 * SQL scalar: the task's phase, that is its own or, when it has none, the one of the nearest task above
 * it that has a phase; NULL when no task on the line has one.
 */
export const buildTaskNearestPhaseIdSql = (taskIdExpression: string, suffix = "n"): string => `(
  ${lineageCte(taskIdExpression, suffix)}
  SELECT tpl_tp_${suffix}.phase_id
  FROM tpl_line_${suffix}
         JOIN task_phase tpl_tp_${suffix} ON tpl_tp_${suffix}.task_id = tpl_line_${suffix}.id
  ORDER BY tpl_line_${suffix}.depth
  LIMIT 1
)`;
