'use strict';

/**
 * Worklenz Assistant (the chat on Home and Reports): how much each person used it per day, so a
 * daily cap can be applied and the cost of the Claude API can be followed.
 *
 * Additive and idempotent.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS assistant_usage (
      user_id       UUID    NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      team_id       UUID    NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
      day           DATE    NOT NULL DEFAULT CURRENT_DATE,
      requests      INTEGER NOT NULL DEFAULT 0,
      input_tokens  BIGINT  NOT NULL DEFAULT 0,
      output_tokens BIGINT  NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, team_id, day)
    );
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`DROP TABLE IF EXISTS assistant_usage;`);
};
