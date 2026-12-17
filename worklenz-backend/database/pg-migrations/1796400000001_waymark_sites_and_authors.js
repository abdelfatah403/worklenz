'use strict';

/**
 * Waymark, second part.
 *
 * 1. waymark_sites: copies of local websites (a folder with an HTML page and its files) shown in a
 *    Web Showcase node. Each copy is served at /api/waymark-sites/<token>/..., an address that holds
 *    an unguessable token, in a sandbox (an opaque origin) so its scripts can never act as the user.
 * 2. waymark_boards.node_authors: who added and who last changed each node of a board.
 *
 * Additive and idempotent: no existing row is changed or removed.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS waymark_sites (
      id         UUID NOT NULL PRIMARY KEY,
      project_id UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
      token      TEXT NOT NULL UNIQUE,
      entry      TEXT NOT NULL,
      files      JSONB NOT NULL,
      size       BIGINT NOT NULL DEFAULT 0,
      created_by UUID REFERENCES users (id) ON DELETE SET NULL,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
    );

    CREATE INDEX IF NOT EXISTS waymark_sites_project_idx ON waymark_sites (project_id);

    ALTER TABLE waymark_boards ADD COLUMN IF NOT EXISTS node_authors JSONB NOT NULL DEFAULT '{}'::jsonb;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    ALTER TABLE IF EXISTS waymark_boards DROP COLUMN IF EXISTS node_authors;
    DROP TABLE IF EXISTS waymark_sites;
  `);
};
