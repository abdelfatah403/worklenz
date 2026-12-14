'use strict';

/**
 * "Show only assigned tasks to members" (projects.restrict_tasks_to_assignee): who is assigned to the
 * PROJECT itself and who only to a task.
 *
 * Assigning a task to someone who is not yet a project member adds them to the project (a MEMBER
 * `project_members` row), so the row alone cannot tell the two apart. `added_via_task_assignment` marks
 * the rows created that way: the person was added by a task assignment, not on the project itself
 * (Members tab, Team Leads, creator, templates). With the setting ON they only see their task(s) (and
 * the tasks of the phases they are an assignee of); every other project member sees the whole project.
 *
 * Additive and idempotent: one new column, one trigger function and trigger, and a best-effort backfill.
 * The trigger flags a MEMBER row created in the SAME transaction as its first assignment
 * (project_members.created_at = now(), the transaction timestamp), whichever code path did it.
 * The backfill applies the same rule to existing data: a MEMBER row whose created_at is within two
 * seconds of the person's earliest assignment in that project.
 * Down only drops the trigger and column (the flag is derived data).
 */

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = async (pgm) => {
  pgm.sql(`
    ALTER TABLE project_members
      ADD COLUMN IF NOT EXISTS added_via_task_assignment BOOLEAN NOT NULL DEFAULT FALSE;

    COMMENT ON COLUMN project_members.added_via_task_assignment IS
      'TRUE when this membership was created by assigning the person to a task (not assigned to the project itself). With restrict_tasks_to_assignee ON they only see their own tasks; other project members see the whole project.';

    CREATE OR REPLACE FUNCTION mark_project_member_added_via_task_assignment() RETURNS TRIGGER
      LANGUAGE plpgsql
    AS $$
    BEGIN
      IF NEW.project_member_id IS NOT NULL THEN
        UPDATE project_members pm
        SET added_via_task_assignment = TRUE
        WHERE pm.id = NEW.project_member_id
          AND pm.created_at = now()
          AND pm.added_via_task_assignment IS FALSE
          AND pm.project_access_level_id = (SELECT id FROM project_access_levels WHERE key = 'MEMBER');
      END IF;
      RETURN NEW;
    END;
    $$;

    DROP TRIGGER IF EXISTS tasks_assignees_mark_task_only_member ON tasks_assignees;
    CREATE TRIGGER tasks_assignees_mark_task_only_member
      AFTER INSERT ON tasks_assignees
      FOR EACH ROW EXECUTE FUNCTION mark_project_member_added_via_task_assignment();

    UPDATE project_members pm
    SET added_via_task_assignment = TRUE
    WHERE pm.added_via_task_assignment IS FALSE
      AND pm.project_access_level_id = (SELECT id FROM project_access_levels WHERE key = 'MEMBER')
      AND EXISTS (
        SELECT 1
        FROM tasks_assignees ta
        WHERE ta.project_member_id = pm.id
          AND ABS(EXTRACT(EPOCH FROM (ta.created_at - pm.created_at))) < 2
          AND ta.created_at = (
            SELECT MIN(ta2.created_at) FROM tasks_assignees ta2 WHERE ta2.project_member_id = pm.id
          )
      );
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    DROP TRIGGER IF EXISTS tasks_assignees_mark_task_only_member ON tasks_assignees;
    DROP FUNCTION IF EXISTS mark_project_member_added_via_task_assignment();
    ALTER TABLE project_members DROP COLUMN IF EXISTS added_via_task_assignment;
  `);
};
