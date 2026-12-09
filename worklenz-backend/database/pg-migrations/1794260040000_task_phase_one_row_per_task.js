/**
 * A task has one phase, and the sort and phase functions rely on it: they save a task's phase with
 * `INSERT INTO task_phase ... ON CONFLICT (task_id) DO UPDATE`. That statement needs a unique index on
 * task_phase (task_id), which this database never had, so it failed with "no unique or exclusion
 * constraint matching the ON CONFLICT specification". The whole bulk update was rolled back, which is why
 * reordering tasks (or moving them to another phase) in a list or board grouped by phase was lost on reload.
 *
 * This adds the missing unique index. A unique index cannot be built while a task has two rows, so any
 * duplicate rows left behind by earlier races are moved (not lost) to task_phase_removed_duplicates; the
 * most recently written row of each task stays. That table can be dropped once someone has looked at it.
 * The (task_id, phase_id) pair gets a unique index too: the Gantt task creation uses
 * `ON CONFLICT (task_id, phase_id)`.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS task_phase_removed_duplicates (
      id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      task_id    UUID NOT NULL,
      phase_id   UUID NOT NULL,
      removed_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
    );

    WITH removed AS (
      DELETE FROM task_phase older
      USING task_phase newer
      WHERE older.task_id = newer.task_id
        AND older.ctid < newer.ctid
      RETURNING older.task_id, older.phase_id
    )
    INSERT INTO task_phase_removed_duplicates (task_id, phase_id)
    SELECT task_id, phase_id FROM removed;

    CREATE UNIQUE INDEX IF NOT EXISTS task_phase_task_id_uindex
      ON task_phase (task_id);

    CREATE UNIQUE INDEX IF NOT EXISTS task_phase_task_phase_uindex
      ON task_phase (task_id, phase_id);
  `);
};

/** The moved duplicate rows stay in task_phase_removed_duplicates. */
/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    DROP INDEX IF EXISTS task_phase_task_phase_uindex;
    DROP INDEX IF EXISTS task_phase_task_id_uindex;
  `);
};
