/**
 * Home > Inbox: groups can have an image. Holds the storage key, not a URL.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql("ALTER TABLE team_chats ADD COLUMN IF NOT EXISTS image_key TEXT;");
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql("ALTER TABLE team_chats DROP COLUMN IF EXISTS image_key;");
};
