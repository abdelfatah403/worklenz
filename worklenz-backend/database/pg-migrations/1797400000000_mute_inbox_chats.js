'use strict';
// A muted chat only notifies someone when they are mentioned in it.

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = async pgm => {
  pgm.sql(`
    ALTER TABLE inbox_chat_flags ADD COLUMN IF NOT EXISTS is_muted BOOLEAN NOT NULL DEFAULT FALSE;
    CREATE INDEX IF NOT EXISTS inbox_chat_flags_muted_index ON inbox_chat_flags (chat_key) WHERE is_muted;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async pgm => {
  pgm.sql(`
    DROP INDEX IF EXISTS inbox_chat_flags_muted_index;
    ALTER TABLE inbox_chat_flags DROP COLUMN IF EXISTS is_muted;
  `);
};
