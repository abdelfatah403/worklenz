'use strict';

/**
 * Trash (recycle bin) for projects, tasks, clients, project documents and project files.
 *
 * Deleting is now a soft delete: the row stays, stamped with `deleted_at` / `deleted_by`, for 30 days.
 * Owners and admins can restore it, delete it for good, or empty the trash; a retention job removes anything
 * older than 30 days.
 *
 * Projects and tasks are hidden by re-using the existing ARCHIVE behaviour (a trashed project is archived for
 * every team member, a trashed task has `archived = TRUE`), so they disappear from every list, report and
 * dashboard that already hides archived work, without touching those queries. The `trashed_prev_*` columns
 * remember what the archive state was before, so a restore puts it back exactly as it was.
 *
 * Project files are hidden with `status = 'trashed'` (every file query already filters `status = 'active'`).
 * Clients and project documents already had `deleted_at`; clients only gain `deleted_by`.
 *
 * Idempotent. Primary keys are untouched.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = pgm => {
  pgm.sql(`
    -- Projects
    ALTER TABLE projects
      ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE,
      ADD COLUMN IF NOT EXISTS deleted_by UUID,
      ADD COLUMN IF NOT EXISTS trashed_prev_archived_for_team BOOLEAN,
      ADD COLUMN IF NOT EXISTS trashed_prev_archived_user_ids UUID[];

    CREATE INDEX IF NOT EXISTS projects_deleted_at_index
      ON projects (team_id, deleted_at)
      WHERE deleted_at IS NOT NULL;

    -- A trashed project must not block a new project from reusing its name or key.
    DROP INDEX IF EXISTS projects_name_team_id_uindex;
    CREATE UNIQUE INDEX IF NOT EXISTS projects_name_team_id_uindex
      ON projects (name, team_id)
      WHERE deleted_at IS NULL;

    DROP INDEX IF EXISTS projects_key_team_id_uindex;
    CREATE UNIQUE INDEX IF NOT EXISTS projects_key_team_id_uindex
      ON projects (key, team_id)
      WHERE deleted_at IS NULL;

    -- Tasks
    ALTER TABLE tasks
      ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE,
      ADD COLUMN IF NOT EXISTS deleted_by UUID,
      ADD COLUMN IF NOT EXISTS trashed_prev_archived BOOLEAN;

    CREATE INDEX IF NOT EXISTS tasks_deleted_at_index
      ON tasks (project_id, deleted_at)
      WHERE deleted_at IS NOT NULL;

    -- Clients (deleted_at already exists: Client Portal soft delete)
    ALTER TABLE clients
      ADD COLUMN IF NOT EXISTS deleted_by UUID;

    -- Project files (status = 'trashed' hides them from every existing query)
    ALTER TABLE project_files
      ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE,
      ADD COLUMN IF NOT EXISTS deleted_by UUID;

    CREATE INDEX IF NOT EXISTS project_files_trashed_index
      ON project_files (team_id, deleted_at)
      WHERE status = 'trashed';

    -- Project documents (deleted_at already exists)
    CREATE INDEX IF NOT EXISTS project_documents_trashed_index
      ON project_documents (project_id, deleted_at)
      WHERE deleted_at IS NOT NULL;
  `);
};

/**
 * Down fails rather than silently re-creating unique indexes over trashed duplicates.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.down = pgm => {
  pgm.sql(`
    DROP INDEX IF EXISTS project_documents_trashed_index;
    DROP INDEX IF EXISTS project_files_trashed_index;
    DROP INDEX IF EXISTS tasks_deleted_at_index;
    DROP INDEX IF EXISTS projects_deleted_at_index;

    DROP INDEX IF EXISTS projects_name_team_id_uindex;
    CREATE UNIQUE INDEX IF NOT EXISTS projects_name_team_id_uindex ON projects (name, team_id);
    DROP INDEX IF EXISTS projects_key_team_id_uindex;
    CREATE UNIQUE INDEX IF NOT EXISTS projects_key_team_id_uindex ON projects (key, team_id);

    ALTER TABLE project_files DROP COLUMN IF EXISTS deleted_by, DROP COLUMN IF EXISTS deleted_at;
    ALTER TABLE clients DROP COLUMN IF EXISTS deleted_by;
    ALTER TABLE tasks DROP COLUMN IF EXISTS trashed_prev_archived,
                      DROP COLUMN IF EXISTS deleted_by,
                      DROP COLUMN IF EXISTS deleted_at;
    ALTER TABLE projects DROP COLUMN IF EXISTS trashed_prev_archived_user_ids,
                         DROP COLUMN IF EXISTS trashed_prev_archived_for_team,
                         DROP COLUMN IF EXISTS deleted_by,
                         DROP COLUMN IF EXISTS deleted_at;
  `);
};
