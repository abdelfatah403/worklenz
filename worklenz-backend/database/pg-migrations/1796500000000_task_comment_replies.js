'use strict';

/**
 * Replies to task comments, one level deep (a reply to a reply hangs under the same top comment).
 *
 * task_comments.reply_to_id is written by TaskCommentsController.create after create_task_comment(),
 * so no SQL function changes. Deleting a comment keeps its replies (they become top-level).
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async pgm => {
  pgm.sql(`
    ALTER TABLE task_comments
      ADD COLUMN IF NOT EXISTS reply_to_id UUID REFERENCES task_comments(id) ON DELETE SET NULL;

    CREATE INDEX IF NOT EXISTS task_comments_reply_to_id_index ON task_comments (reply_to_id);

    COMMENT ON COLUMN task_comments.reply_to_id IS 'The comment this one replies to (always a top-level comment)';
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async pgm => {
  pgm.sql(`
    DROP INDEX IF EXISTS task_comments_reply_to_id_index;
    ALTER TABLE task_comments DROP COLUMN IF EXISTS reply_to_id;
  `);
};
