/**
 * Phase owners: a phase can have several owners.
 *
 * Until now a partial unique index (uq_project_phase_assignees_one_owner) allowed at most one
 * `project_phase_assignees.is_owner` row per phase. The Project Manager now chooses any number of owners
 * for a phase, so the index is dropped. Nothing else changes: ownership is still the `is_owner` flag on an
 * assignee row, so an owner is always an assignee and removing them from the phase clears the ownership.
 *
 * Existing data is untouched (every phase has at most one owner today).
 * Down keeps the earliest owner of each phase (the one the single-owner code shows) and recreates the index.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS uq_project_phase_assignees_one_owner;

    CREATE INDEX IF NOT EXISTS idx_project_phase_assignees_phase_owner
      ON project_phase_assignees (phase_id)
      WHERE is_owner IS TRUE;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS idx_project_phase_assignees_phase_owner;

    UPDATE project_phase_assignees ppa
    SET is_owner = FALSE
    WHERE ppa.is_owner IS TRUE
      AND EXISTS (
        SELECT 1
        FROM project_phase_assignees other
        WHERE other.phase_id = ppa.phase_id
          AND other.is_owner IS TRUE
          AND (other.created_at, other.team_member_id) < (ppa.created_at, ppa.team_member_id)
      );

    CREATE UNIQUE INDEX IF NOT EXISTS uq_project_phase_assignees_one_owner
      ON project_phase_assignees (phase_id)
      WHERE is_owner IS TRUE;
  `);
};
