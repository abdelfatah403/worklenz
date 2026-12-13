/* eslint-disable camelcase */

/**
 * Undo of a clipboard paste (copy / cut of tasks and phases).
 *
 * A paste stores here what is needed to reverse it: the ids it created (copy) or a snapshot of the
 * moved rows (cut). The entry belongs to the user who pasted, lives for a short time (expires_at) and
 * is deleted when used. Keeping it server-side means an undo never trusts a snapshot sent by a client.
 *
 * Additive only: one new table, nothing existing is altered.
 */

exports.shorthands = undefined;

exports.up = (pgm) => {
  pgm.sql(`
    CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

    CREATE TABLE IF NOT EXISTS task_undo_entries (
      id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      team_id    UUID NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
      project_id UUID REFERENCES projects (id) ON DELETE CASCADE,
      kind       TEXT NOT NULL,
      payload    JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      expires_at TIMESTAMPTZ NOT NULL
    );

    CREATE INDEX IF NOT EXISTS task_undo_entries_user_idx ON task_undo_entries (user_id, team_id);
    CREATE INDEX IF NOT EXISTS task_undo_entries_expires_idx ON task_undo_entries (expires_at);
  `);
};

exports.down = (pgm) => {
  pgm.sql(`DROP TABLE IF EXISTS task_undo_entries;`);
};
