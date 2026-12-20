'use strict';
// What a link in a chat message points to (title, text, picture), read once and shared by every
// message with that link. hide_link_preview: the sender closed the preview before sending.

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = async pgm => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS link_previews (
      url_hash     CHAR(64) PRIMARY KEY,
      url          TEXT        NOT NULL,
      title        TEXT,
      description  TEXT,
      site_name    TEXT,
      image_key    TEXT,
      image_width  INTEGER,
      image_height INTEGER,
      is_found     BOOLEAN     NOT NULL,
      fetched_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE project_comments ADD COLUMN IF NOT EXISTS hide_link_preview BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE team_chat_messages ADD COLUMN IF NOT EXISTS hide_link_preview BOOLEAN NOT NULL DEFAULT FALSE;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async pgm => {
  pgm.sql(`
    ALTER TABLE team_chat_messages DROP COLUMN IF EXISTS hide_link_preview;
    ALTER TABLE project_comments DROP COLUMN IF EXISTS hide_link_preview;
    DROP TABLE IF EXISTS link_previews;
  `);
};
