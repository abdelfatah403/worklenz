/**
 * Phase owner: one of a phase's assignees can be marked as the phase's owner.
 *
 * `project_phase_assignees.is_owner` flags that row; a partial unique index allows at most one owner
 * per phase. Because the flag lives on the assignee row, the owner is always an assignee of the phase
 * and removing them from the phase (the row is deleted) clears the ownership. Nobody is promoted
 * automatically, and existing phases start without an owner (no backfill).
 *
 * Ownership is a label: it grants no extra permission.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql(`
    ALTER TABLE project_phase_assignees
      ADD COLUMN IF NOT EXISTS is_owner BOOLEAN NOT NULL DEFAULT FALSE;

    CREATE UNIQUE INDEX IF NOT EXISTS uq_project_phase_assignees_one_owner
      ON project_phase_assignees (phase_id)
      WHERE is_owner IS TRUE;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS uq_project_phase_assignees_one_owner;

    ALTER TABLE project_phase_assignees
      DROP COLUMN IF EXISTS is_owner;
  `);
};
