'use strict';

/**
 * Waymark roadmap boards inside a project (tab "Waymark").
 *
 * 1. waymark_boards: one row per board. A project can hold several boards, each is the Waymark
 *    board JSON (title, nodes, edges). `revision` is the optimistic-lock counter: a save made on an
 *    older revision is refused (409), so two people never overwrite each other silently.
 * 2. waymark_canvas: the layout of the project's "Projects canvas" (how its boards are arranged).
 * 3. waymark_access: the people who may use the tab. The tab is not for the whole team, only for
 *    the members an Owner or Admin lists here (team_members.id).
 * 4. waymark_panoramas: files of the project's Waymark nodes (a 360 panorama, a plain image, the
 *    six faces of a cube, or any other file). The files are in the storage the app already uses (storage_keys); the
 *    row says which project owns them, so a file can only be read through its own project.
 *
 * Additive and idempotent: no existing row is changed or removed.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql(`
    CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

    CREATE TABLE IF NOT EXISTS waymark_boards (
      id         UUID NOT NULL PRIMARY KEY,
      project_id UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
      revision   INTEGER NOT NULL DEFAULT 1
        CONSTRAINT waymark_boards_revision_check CHECK (revision >= 1),
      board      JSONB NOT NULL,
      created_by UUID REFERENCES users (id) ON DELETE SET NULL,
      updated_by UUID REFERENCES users (id) ON DELETE SET NULL,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
    );

    CREATE INDEX IF NOT EXISTS waymark_boards_project_idx ON waymark_boards (project_id);

    CREATE TABLE IF NOT EXISTS waymark_canvas (
      project_id UUID NOT NULL PRIMARY KEY REFERENCES projects (id) ON DELETE CASCADE,
      revision   INTEGER NOT NULL DEFAULT 0,
      layout     JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
    );

    CREATE TABLE IF NOT EXISTS waymark_access (
      team_member_id UUID NOT NULL PRIMARY KEY REFERENCES team_members (id) ON DELETE CASCADE,
      team_id        UUID NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
      granted_by     UUID REFERENCES users (id) ON DELETE SET NULL,
      created_at     TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
    );

    CREATE INDEX IF NOT EXISTS waymark_access_team_idx ON waymark_access (team_id);

    CREATE TABLE IF NOT EXISTS waymark_panoramas (
      id           UUID NOT NULL PRIMARY KEY,
      project_id   UUID NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
      mode         TEXT NOT NULL,
      mime_types   TEXT[] NOT NULL,
      names        TEXT[] NOT NULL DEFAULT '{}',
      storage_keys TEXT[] NOT NULL,
      size         BIGINT NOT NULL DEFAULT 0,
      created_by   UUID REFERENCES users (id) ON DELETE SET NULL,
      created_at   TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
    );

    CREATE INDEX IF NOT EXISTS waymark_panoramas_project_idx ON waymark_panoramas (project_id);
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS waymark_panoramas;
    DROP TABLE IF EXISTS waymark_access;
    DROP TABLE IF EXISTS waymark_canvas;
    DROP TABLE IF EXISTS waymark_boards;
  `);
};
