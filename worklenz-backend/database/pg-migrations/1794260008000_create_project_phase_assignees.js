/**
 * Allow multiple default assignees per project phase via a junction table
 * `project_phase_assignees`, while keeping `project_phases.default_assignee_id`
 * synced to the first assignee for backward compatibility.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql(`
    CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

    CREATE TABLE IF NOT EXISTS project_phase_assignees (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      phase_id UUID NOT NULL REFERENCES project_phases(id) ON DELETE CASCADE,
      team_member_id UUID NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (phase_id, team_member_id)
    );

    CREATE INDEX IF NOT EXISTS idx_project_phase_assignees_phase_id
      ON project_phase_assignees(phase_id);

    CREATE INDEX IF NOT EXISTS idx_project_phase_assignees_team_member_id
      ON project_phase_assignees(team_member_id);

    -- Backfill any existing single default_assignee_id values
    INSERT INTO project_phase_assignees (phase_id, team_member_id)
    SELECT id, default_assignee_id
    FROM project_phases
    WHERE default_assignee_id IS NOT NULL
    ON CONFLICT (phase_id, team_member_id) DO NOTHING;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS project_phase_assignees;
  `);
};
