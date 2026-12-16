/**
 * Home > Inbox: personal and group chats between members of one team.
 *
 * Kept apart from project comments on purpose: these conversations belong to people, not to a
 * project, and only the people in team_chat_members may read them.
 *
 * - direct_key makes a personal chat unique per pair of people in a team.
 * - team_chat_members.joined_at is the start of what a member may read (no earlier history).
 * - team_chat_messages.mentions is ordered: {0}, {1}... in the content point at its entries.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS team_chats (
      id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      team_id    UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      type       TEXT NOT NULL CHECK (type IN ('direct', 'group')),
      name       TEXT,
      direct_key TEXT,
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT team_chats_shape_check CHECK (
        (type = 'direct' AND direct_key IS NOT NULL)
        OR (type = 'group' AND direct_key IS NULL AND name IS NOT NULL AND CHAR_LENGTH(name) BETWEEN 1 AND 100)
      )
    );

    CREATE UNIQUE INDEX IF NOT EXISTS uq_team_chats_direct
      ON team_chats (team_id, direct_key) WHERE direct_key IS NOT NULL;

    CREATE TABLE IF NOT EXISTS team_chat_members (
      chat_id      UUID NOT NULL REFERENCES team_chats(id) ON DELETE CASCADE,
      user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role         TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
      joined_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (chat_id, user_id)
    );

    CREATE INDEX IF NOT EXISTS idx_team_chat_members_user ON team_chat_members (user_id);

    CREATE TABLE IF NOT EXISTS team_chat_messages (
      id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      chat_id         UUID NOT NULL REFERENCES team_chats(id) ON DELETE CASCADE,
      created_by      UUID REFERENCES users(id) ON DELETE SET NULL,
      content         TEXT NOT NULL DEFAULT '',
      mentions        UUID[] NOT NULL DEFAULT '{}',
      reply_to_id     UUID REFERENCES team_chat_messages(id) ON DELETE SET NULL,
      edit_count      INTEGER NOT NULL DEFAULT 0,
      last_edited_at  TIMESTAMPTZ,
      pinned_at       TIMESTAMPTZ,
      pinned_by       UUID REFERENCES users(id) ON DELETE SET NULL,
      deleted_at      TIMESTAMPTZ,
      created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_team_chat_messages_chat
      ON team_chat_messages (chat_id, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_team_chat_messages_pinned
      ON team_chat_messages (chat_id, pinned_at DESC) WHERE pinned_at IS NOT NULL;

    CREATE TABLE IF NOT EXISTS team_chat_reactions (
      message_id UUID NOT NULL REFERENCES team_chat_messages(id) ON DELETE CASCADE,
      user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      emoji      VARCHAR(10) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (message_id, user_id, emoji)
    );

    CREATE TABLE IF NOT EXISTS team_chat_attachments (
      id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      message_id UUID NOT NULL REFERENCES team_chat_messages(id) ON DELETE CASCADE,
      name       TEXT NOT NULL,
      type       TEXT,
      size       BIGINT,
      key        TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_team_chat_attachments_message
      ON team_chat_attachments (message_id);
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS team_chat_attachments;
    DROP TABLE IF EXISTS team_chat_reactions;
    DROP TABLE IF EXISTS team_chat_messages;
    DROP TABLE IF EXISTS team_chat_members;
    DROP TABLE IF EXISTS team_chats;
  `);
};
