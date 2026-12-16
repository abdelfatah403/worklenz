/**
 * Home > Inbox: which chats a person has archived or marked as favorite.
 *
 * chat_key is the id of a project, a client or a team_chats row. The inbox lists all three, so this
 * has no foreign key to any one of them.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS inbox_chat_flags (
      user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      team_id     UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      chat_key    TEXT NOT NULL CHECK (CHAR_LENGTH(chat_key) BETWEEN 1 AND 100),
      is_favorite BOOLEAN NOT NULL DEFAULT FALSE,
      is_archived BOOLEAN NOT NULL DEFAULT FALSE,
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, team_id, chat_key)
    );
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql("DROP TABLE IF EXISTS inbox_chat_flags;");
};
