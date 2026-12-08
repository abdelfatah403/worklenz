/**
 * Per-project "Reference" board: a free-form canvas (images, text, notes,
 * shapes, frames, lines, drawings) with pinned comment threads.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql(`
    CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

    CREATE TABLE IF NOT EXISTS project_reference_images (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      team_id UUID NOT NULL,
      storage_key TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size BIGINT NOT NULL DEFAULT 0,
      uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_project_reference_images_project_id
      ON project_reference_images(project_id);

    CREATE TABLE IF NOT EXISTS project_reference_items (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      type TEXT NOT NULL
        CHECK (type IN ('image', 'text', 'note', 'shape', 'frame', 'line', 'draw')),
      x DOUBLE PRECISION NOT NULL DEFAULT 0,
      y DOUBLE PRECISION NOT NULL DEFAULT 0,
      width DOUBLE PRECISION NOT NULL DEFAULT 0,
      height DOUBLE PRECISION NOT NULL DEFAULT 0,
      z_index INTEGER NOT NULL DEFAULT 0,
      data JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_project_reference_items_project_id
      ON project_reference_items(project_id);

    CREATE TABLE IF NOT EXISTS project_reference_comments (
      id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
      project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      parent_id UUID REFERENCES project_reference_comments(id) ON DELETE CASCADE,
      x DOUBLE PRECISION NOT NULL DEFAULT 0,
      y DOUBLE PRECISION NOT NULL DEFAULT 0,
      body TEXT NOT NULL CHECK (CHAR_LENGTH(body) <= 5000),
      is_resolved BOOLEAN NOT NULL DEFAULT FALSE,
      created_by UUID REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_project_reference_comments_project_id
      ON project_reference_comments(project_id);

    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'worklenz_client') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE project_reference_images TO worklenz_client;
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE project_reference_items TO worklenz_client;
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE project_reference_comments TO worklenz_client;
      END IF;
    END
    $$;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS project_reference_comments;
    DROP TABLE IF EXISTS project_reference_items;
    DROP TABLE IF EXISTS project_reference_images;
  `);
};
