'use strict';

/**
 * Personal to-dos grow up: a day, a reminder, a repeat, lists, important, pins, notes, steps,
 * a link to a project task, an order you can drag, and soft delete (so delete can be undone).
 *
 * Written by PersonalTodosController; reminders are sent by the personal-todo-reminders job.
 * The old home-page endpoints keep working: every new column has a default or is nullable.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async pgm => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS personal_todo_lists (
      id          UUID                     DEFAULT uuid_generate_v4() NOT NULL PRIMARY KEY,
      user_id     UUID                     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name        TEXT                     NOT NULL CHECK (CHAR_LENGTH(name) BETWEEN 1 AND 50),
      color_code  TEXT                     NOT NULL DEFAULT '#1677ff' CHECK (color_code ~ '^#[0-9a-fA-F]{6}$'),
      sort_order  DOUBLE PRECISION         NOT NULL DEFAULT EXTRACT(EPOCH FROM CURRENT_TIMESTAMP),
      created_at  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS personal_todo_lists_user_id_index ON personal_todo_lists (user_id);

    ALTER TABLE personal_todo_list
      ADD COLUMN IF NOT EXISTS due_date       DATE,
      ADD COLUMN IF NOT EXISTS remind_at      TIMESTAMP WITH TIME ZONE,
      ADD COLUMN IF NOT EXISTS reminded_at    TIMESTAMP WITH TIME ZONE,
      ADD COLUMN IF NOT EXISTS repeat         TEXT,
      ADD COLUMN IF NOT EXISTS important      BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS pinned         BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS list_id        UUID REFERENCES personal_todo_lists(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS notes          TEXT,
      ADD COLUMN IF NOT EXISTS steps          JSONB NOT NULL DEFAULT '[]'::JSONB,
      ADD COLUMN IF NOT EXISTS task_id        UUID REFERENCES tasks(id) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS sort_order     DOUBLE PRECISION,
      ADD COLUMN IF NOT EXISTS done_at        TIMESTAMP WITH TIME ZONE,
      ADD COLUMN IF NOT EXISTS deleted_at     TIMESTAMP WITH TIME ZONE,
      ADD COLUMN IF NOT EXISTS repeat_from_id UUID REFERENCES personal_todo_list(id) ON DELETE SET NULL;

    ALTER TABLE personal_todo_list DROP CONSTRAINT IF EXISTS personal_todo_list_repeat_check;
    ALTER TABLE personal_todo_list ADD CONSTRAINT personal_todo_list_repeat_check
      CHECK (repeat IS NULL OR repeat IN ('daily', 'weekdays', 'weekly', 'monthly', 'yearly'));
    ALTER TABLE personal_todo_list DROP CONSTRAINT IF EXISTS personal_todo_list_notes_check;
    ALTER TABLE personal_todo_list ADD CONSTRAINT personal_todo_list_notes_check
      CHECK (notes IS NULL OR CHAR_LENGTH(notes) <= 5000);

    -- Newest first by default: a smaller sort_order sorts higher.
    UPDATE personal_todo_list SET sort_order = -EXTRACT(EPOCH FROM created_at) WHERE sort_order IS NULL;
    ALTER TABLE personal_todo_list ALTER COLUMN sort_order SET DEFAULT -EXTRACT(EPOCH FROM CURRENT_TIMESTAMP);
    ALTER TABLE personal_todo_list ALTER COLUMN sort_order SET NOT NULL;

    UPDATE personal_todo_list SET done_at = updated_at WHERE done IS TRUE AND done_at IS NULL;

    CREATE INDEX IF NOT EXISTS personal_todo_list_user_open_index
      ON personal_todo_list (user_id) WHERE done IS FALSE AND deleted_at IS NULL;
    CREATE INDEX IF NOT EXISTS personal_todo_list_due_reminders_index
      ON personal_todo_list (remind_at) WHERE reminded_at IS NULL AND done IS FALSE AND deleted_at IS NULL;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async pgm => {
  pgm.sql(`
    DROP INDEX IF EXISTS personal_todo_list_due_reminders_index;
    DROP INDEX IF EXISTS personal_todo_list_user_open_index;
    ALTER TABLE personal_todo_list DROP CONSTRAINT IF EXISTS personal_todo_list_notes_check;
    ALTER TABLE personal_todo_list DROP CONSTRAINT IF EXISTS personal_todo_list_repeat_check;
    ALTER TABLE personal_todo_list
      DROP COLUMN IF EXISTS repeat_from_id,
      DROP COLUMN IF EXISTS deleted_at,
      DROP COLUMN IF EXISTS done_at,
      DROP COLUMN IF EXISTS sort_order,
      DROP COLUMN IF EXISTS task_id,
      DROP COLUMN IF EXISTS steps,
      DROP COLUMN IF EXISTS notes,
      DROP COLUMN IF EXISTS list_id,
      DROP COLUMN IF EXISTS pinned,
      DROP COLUMN IF EXISTS important,
      DROP COLUMN IF EXISTS repeat,
      DROP COLUMN IF EXISTS reminded_at,
      DROP COLUMN IF EXISTS remind_at,
      DROP COLUMN IF EXISTS due_date;
    DROP TABLE IF EXISTS personal_todo_lists;
  `);
};
