'use strict';

/**
 * Reference board: image layouts and team templates.
 *
 * 1. Allows "layout" items. The item type is guarded by a CHECK constraint, so it is replaced by
 *    one that also accepts 'layout'. A layout keeps its grid and the pictures of its slots in the
 *    item's JSON data; the pictures are ordinary rows of project_reference_images.
 * 2. reference_board_templates: a board (or part of one) saved for reuse, visible to the whole
 *    team. `items` holds the board items; the ids of their pictures and videos point at
 *    reference_board_template_files, the template's own copies in storage, so a template
 *    outlives the board it was saved from.
 *
 * Additive and idempotent: no existing row is changed or removed.
 */

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = async (pgm) => {
  pgm.sql(`
    CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

    ALTER TABLE project_reference_items
      DROP CONSTRAINT IF EXISTS project_reference_items_type_check;

    ALTER TABLE project_reference_items
      ADD CONSTRAINT project_reference_items_type_check
      CHECK (type IN ('image', 'video', 'text', 'note', 'shape', 'frame', 'line', 'draw', 'layout'));

    CREATE TABLE IF NOT EXISTS reference_board_templates (
      id            UUID DEFAULT uuid_generate_v4() NOT NULL PRIMARY KEY,
      team_id       UUID NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
      name          TEXT NOT NULL
        CONSTRAINT reference_board_templates_name_check CHECK (char_length(name) BETWEEN 1 AND 120),
      description   TEXT
        CONSTRAINT reference_board_templates_description_check CHECK (description IS NULL OR char_length(description) <= 1000),
      items         JSONB NOT NULL DEFAULT '[]'::jsonb,
      item_count    INTEGER NOT NULL DEFAULT 0,
      has_media     BOOLEAN NOT NULL DEFAULT FALSE,
      thumbnail_key TEXT,
      created_by    UUID REFERENCES users (id) ON DELETE SET NULL,
      created_at    TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at    TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
    );

    CREATE INDEX IF NOT EXISTS reference_board_templates_team_idx
      ON reference_board_templates (team_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS reference_board_template_files (
      id          UUID DEFAULT uuid_generate_v4() NOT NULL PRIMARY KEY,
      template_id UUID NOT NULL REFERENCES reference_board_templates (id) ON DELETE CASCADE,
      team_id     UUID NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
      storage_key TEXT NOT NULL,
      mime_type   TEXT NOT NULL,
      size        BIGINT NOT NULL DEFAULT 0,
      created_at  TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
    );

    CREATE INDEX IF NOT EXISTS reference_board_template_files_template_idx
      ON reference_board_template_files (template_id);
  `);
};

/**
 * Removes the template tables and restores the previous item type constraint without touching
 * existing rows: it is added NOT VALID, so layout items already on a board are kept and only new
 * ones are refused.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.down = async (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS reference_board_template_files;
    DROP TABLE IF EXISTS reference_board_templates;

    ALTER TABLE project_reference_items
      DROP CONSTRAINT IF EXISTS project_reference_items_type_check;

    ALTER TABLE project_reference_items
      ADD CONSTRAINT project_reference_items_type_check
      CHECK (type IN ('image', 'video', 'text', 'note', 'shape', 'frame', 'line', 'draw')) NOT VALID;
  `);
};
