'use strict';

/**
 * Migration: LiveKit Meeting Rooms & Join Approval Requests
 * Description: Creates meeting_rooms (with admin_user_id and expires_at for
 *              scheduled auto-deletion) and meeting_join_requests (waiting room
 *              approval workflow managed by the room creator/admin).
 */

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = async (pgm) => {
  pgm.sql(`
    CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

    CREATE TABLE IF NOT EXISTS meeting_rooms (
      id                UUID        NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
      team_id           UUID        NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
      admin_user_id     UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      title             TEXT        NOT NULL,
      description       TEXT,
      livekit_room_name TEXT        NOT NULL UNIQUE,
      duration_minutes  INTEGER     NOT NULL CHECK (duration_minutes >= 5 AND duration_minutes <= 1440),
      created_at        TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      expires_at        TIMESTAMPTZ NOT NULL
    );

    CREATE INDEX IF NOT EXISTS meeting_rooms_team_expires_idx
      ON meeting_rooms (team_id, expires_at DESC);

    CREATE INDEX IF NOT EXISTS meeting_rooms_expires_at_idx
      ON meeting_rooms (expires_at ASC);

    CREATE INDEX IF NOT EXISTS meeting_rooms_admin_user_idx
      ON meeting_rooms (admin_user_id);

    CREATE TABLE IF NOT EXISTS meeting_join_requests (
      id            UUID        NOT NULL DEFAULT uuid_generate_v4() PRIMARY KEY,
      meeting_id    UUID        NOT NULL REFERENCES meeting_rooms (id) ON DELETE CASCADE,
      user_id       UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      status        TEXT        NOT NULL DEFAULT 'pending',
      requested_at  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      responded_at  TIMESTAMPTZ,
      responded_by  UUID        REFERENCES users (id) ON DELETE SET NULL,
      CONSTRAINT meeting_join_requests_unique UNIQUE (meeting_id, user_id),
      CONSTRAINT meeting_join_requests_status_check CHECK (status IN ('pending', 'approved', 'rejected'))
    );

    CREATE INDEX IF NOT EXISTS meeting_join_requests_meeting_status_idx
      ON meeting_join_requests (meeting_id, status);

    CREATE INDEX IF NOT EXISTS meeting_join_requests_user_idx
      ON meeting_join_requests (user_id);

    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'worklenz_client') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE meeting_rooms TO worklenz_client;
        GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE meeting_join_requests TO worklenz_client;
      END IF;
    END
    $$;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS meeting_join_requests;
    DROP TABLE IF EXISTS meeting_rooms;
  `);
};
