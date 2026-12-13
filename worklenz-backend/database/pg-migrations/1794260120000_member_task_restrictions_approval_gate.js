/**
 * Member task-field restrictions and the approval gate before Done.
 *
 * 1. organizations.members_cannot_edit_task_fields (default TRUE): Members may not change a task's dates,
 *    assignees, labels, phase or priority. Team Leads, Heads (people others report to), Project Managers,
 *    Admins and Owners are not restricted. Enforced in the application (shared/task-edit-restrictions.ts),
 *    because the database does not know who is acting.
 *
 * 2. organizations.require_approval_before_done (default TRUE): a parent task can only move to a status of
 *    the "done" category when tasks.approval_state is 'team_lead_approved' or 'head_approved'.
 *
 * 2b. organizations.parent_done_requires_subtasks_done (default TRUE): a task that has subtasks can only move
 *    to a "done" status once all its subtasks (recursively; archived and trashed ones are ignored) are done.
 *
 * 3. tasks.approval_state / approved_by / approved_at: the approval itself. There was no task approval in
 *    the data model before this migration (only client-portal file approvals, which are unrelated).
 *
 * 4. Best-effort backfill from a legacy "Approval" selection custom column, when a project has one: the
 *    selected option's name decides the state (Head approved / Team Lead approved / Rejected / Pending).
 *    The custom column itself is left untouched; nothing is deleted. Tasks without a recognisable value
 *    keep 'none'.
 *
 * Additive only. Existing Done tasks stay Done with approval_state 'none': the gate only applies when a
 * task moves INTO a done status.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql(`
    ALTER TABLE organizations
      ADD COLUMN IF NOT EXISTS members_cannot_edit_task_fields BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS require_approval_before_done BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS parent_done_requires_subtasks_done BOOLEAN NOT NULL DEFAULT TRUE;

    ALTER TABLE tasks
      ADD COLUMN IF NOT EXISTS approval_state TEXT NOT NULL DEFAULT 'none',
      ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES users (id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;

    DO
    $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tasks_approval_state_check') THEN
        ALTER TABLE tasks
          ADD CONSTRAINT tasks_approval_state_check
            CHECK (approval_state IN ('none', 'pending', 'team_lead_approved', 'head_approved', 'rejected'));
      END IF;
    END
    $$;

    CREATE INDEX IF NOT EXISTS tasks_approval_state_idx
      ON tasks (project_id, approval_state)
      WHERE approval_state <> 'none';
  `);

  // Best-effort backfill from a legacy selection custom column named like "Approval".
  pgm.sql(`
    DO
    $$
    BEGIN
      IF to_regclass('public.cc_custom_columns') IS NULL
        OR to_regclass('public.cc_selection_options') IS NULL
        OR to_regclass('public.cc_column_values') IS NULL THEN
        RETURN;
      END IF;

      WITH legacy AS (
        SELECT DISTINCT ON (v.task_id)
               v.task_id,
               CASE
                 WHEN o.selection_name ~* 'reject|declin' THEN 'rejected'
                 WHEN o.selection_name ~* '(not|un|no)[ _-]*approv' THEN NULL
                 WHEN o.selection_name ~* 'head' AND o.selection_name ~* 'approv' THEN 'head_approved'
                 WHEN o.selection_name ~* '(team[ _-]*lead|^tl|[^a-z]tl[^a-z]|lead)' AND o.selection_name ~* 'approv'
                   THEN 'team_lead_approved'
                 WHEN o.selection_name ~* 'pending|waiting|review' THEN 'pending'
                 ELSE NULL
               END AS state,
               v.updated_at
        FROM cc_column_values v
               JOIN cc_custom_columns c ON c.id = v.column_id
               JOIN cc_selection_options o ON o.column_id = c.id AND o.selection_id = v.text_value
        WHERE c.field_type = 'selection'
          AND c.name ~* 'approv'
        ORDER BY v.task_id,
                 (CASE
                    WHEN o.selection_name ~* 'head' AND o.selection_name ~* 'approv' THEN 0
                    WHEN o.selection_name ~* 'approv' THEN 1
                    ELSE 2
                  END),
                 v.updated_at DESC
      )
      UPDATE tasks t
      SET approval_state = legacy.state,
          approved_at    = CASE
                             WHEN legacy.state IN ('team_lead_approved', 'head_approved') THEN legacy.updated_at
                           END
      FROM legacy
      WHERE t.id = legacy.task_id
        AND legacy.state IS NOT NULL
        AND t.approval_state = 'none';
    END
    $$;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS tasks_approval_state_idx;
    ALTER TABLE tasks DROP CONSTRAINT IF EXISTS tasks_approval_state_check;
    ALTER TABLE tasks
      DROP COLUMN IF EXISTS approved_at,
      DROP COLUMN IF EXISTS approved_by,
      DROP COLUMN IF EXISTS approval_state;
    ALTER TABLE organizations
      DROP COLUMN IF EXISTS parent_done_requires_subtasks_done,
      DROP COLUMN IF EXISTS require_approval_before_done,
      DROP COLUMN IF EXISTS members_cannot_edit_task_fields;
  `);
};
