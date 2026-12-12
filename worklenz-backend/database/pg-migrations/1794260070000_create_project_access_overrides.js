'use strict';

/**
 * Admin Center > Access Overview: per-person, per-project access set by an Owner/Admin
 * (shared/project-access-overrides.ts). Visibility only: an override never changes who is
 * responsible for a phase (project_phase_assignees) or assigned to a task (tasks_assignees).
 *
 * project_access_overrides: one row per (project, team member) whose access an admin has set.
 *   level = 'whole_project' | 'phases' | 'tasks' | 'none'. No row = access derived from
 *   membership, role and phase assignment, as before.
 * project_access_phase_grants: the phases a 'phases' override shows (besides the phases the
 *   person is an assignee of).
 * project_access_task_grants: the tasks a 'tasks' override shows (besides their assigned tasks).
 *
 * Grants hang off their override row (composite FK, ON DELETE CASCADE): removing the override
 * ("Reset to Automatic") removes its grants. Deleting a project, team member, phase or task
 * removes the rows that point at it. Additive and idempotent.
 */

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = async (pgm) => {
  pgm.sql(`
    CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

    CREATE TABLE IF NOT EXISTS project_access_overrides (
      id             UUID DEFAULT uuid_generate_v4() NOT NULL PRIMARY KEY,
      project_id     UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
      team_member_id UUID NOT NULL REFERENCES team_members (id) ON DELETE CASCADE,
      level          TEXT NOT NULL
        CONSTRAINT project_access_overrides_level_check
          CHECK (level IN ('whole_project', 'phases', 'tasks', 'none')),
      created_by     UUID REFERENCES users (id) ON DELETE SET NULL,
      updated_by     UUID REFERENCES users (id) ON DELETE SET NULL,
      created_at     TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at     TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
      CONSTRAINT project_access_overrides_project_member_unique UNIQUE (project_id, team_member_id)
    );
    CREATE INDEX IF NOT EXISTS project_access_overrides_team_member_idx
      ON project_access_overrides (team_member_id);

    COMMENT ON TABLE project_access_overrides IS
      'Access to a project set by an Owner/Admin for one team member (Admin Center > Access Overview). Overrides the access derived from membership, role and phase assignment. Visibility only: never changes phase or task assignments.';

    CREATE TABLE IF NOT EXISTS project_access_phase_grants (
      id             UUID DEFAULT uuid_generate_v4() NOT NULL PRIMARY KEY,
      project_id     UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
      team_member_id UUID NOT NULL REFERENCES team_members (id) ON DELETE CASCADE,
      phase_id       UUID NOT NULL REFERENCES project_phases (id) ON DELETE CASCADE,
      created_at     TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
      CONSTRAINT project_access_phase_grants_unique UNIQUE (project_id, team_member_id, phase_id),
      CONSTRAINT project_access_phase_grants_override_fk FOREIGN KEY (project_id, team_member_id)
        REFERENCES project_access_overrides (project_id, team_member_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS project_access_phase_grants_team_member_idx
      ON project_access_phase_grants (team_member_id, phase_id);
    CREATE INDEX IF NOT EXISTS project_access_phase_grants_phase_idx
      ON project_access_phase_grants (phase_id);

    CREATE TABLE IF NOT EXISTS project_access_task_grants (
      id             UUID DEFAULT uuid_generate_v4() NOT NULL PRIMARY KEY,
      project_id     UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
      team_member_id UUID NOT NULL REFERENCES team_members (id) ON DELETE CASCADE,
      task_id        UUID NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
      created_at     TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
      CONSTRAINT project_access_task_grants_unique UNIQUE (project_id, team_member_id, task_id),
      CONSTRAINT project_access_task_grants_override_fk FOREIGN KEY (project_id, team_member_id)
        REFERENCES project_access_overrides (project_id, team_member_id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS project_access_task_grants_team_member_idx
      ON project_access_task_grants (team_member_id, task_id);
    CREATE INDEX IF NOT EXISTS project_access_task_grants_task_idx
      ON project_access_task_grants (task_id);
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS project_access_task_grants;
    DROP TABLE IF EXISTS project_access_phase_grants;
    DROP TABLE IF EXISTS project_access_overrides;
  `);
};
