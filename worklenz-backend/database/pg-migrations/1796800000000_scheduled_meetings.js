'use strict';

/**
 * Meetings scheduled for later: a day and time, a length, an optional repeat, invited people with
 * their Going / Not going answer, and a reminder. When the host starts one, a normal meeting room is
 * opened (meeting_rooms) and linked here; a repeating meeting then moves on to its next time.
 *
 * Written by ScheduledMeetingsService; reminders and repeats by the scheduled-meetings job.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async pgm => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS scheduled_meetings (
      id                 UUID                     DEFAULT uuid_generate_v4() NOT NULL PRIMARY KEY,
      team_id            UUID                     NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      host_user_id       UUID                     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title              TEXT                     NOT NULL CHECK (CHAR_LENGTH(title) BETWEEN 1 AND 120),
      description        TEXT                     CHECK (description IS NULL OR CHAR_LENGTH(description) <= 1000),
      starts_at          TIMESTAMP WITH TIME ZONE NOT NULL,
      duration_minutes   INTEGER                  NOT NULL CHECK (duration_minutes BETWEEN 5 AND 720),
      repeat             TEXT                     CHECK (repeat IS NULL OR repeat IN ('daily', 'weekdays', 'weekly')),
      time_zone          TEXT                     NOT NULL DEFAULT 'UTC',
      reminder_minutes   INTEGER                  NOT NULL DEFAULT 15 CHECK (reminder_minutes IN (0, 5, 15, 60, 1440)),
      skip_knock         BOOLEAN                  NOT NULL DEFAULT TRUE,
      project_id         UUID                     REFERENCES projects(id) ON DELETE SET NULL,
      task_id            UUID                     REFERENCES tasks(id) ON DELETE SET NULL,
      room_id            UUID                     REFERENCES meeting_rooms(id) ON DELETE SET NULL,
      reminded_at        TIMESTAMP WITH TIME ZONE,
      cancelled_at       TIMESTAMP WITH TIME ZONE,
      created_at         TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at         TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS scheduled_meetings_team_starts_index ON scheduled_meetings (team_id, starts_at)
      WHERE cancelled_at IS NULL;
    CREATE INDEX IF NOT EXISTS scheduled_meetings_reminder_index ON scheduled_meetings (starts_at)
      WHERE cancelled_at IS NULL AND reminded_at IS NULL;

    CREATE TABLE IF NOT EXISTS scheduled_meeting_invitees (
      meeting_id   UUID                     NOT NULL REFERENCES scheduled_meetings(id) ON DELETE CASCADE,
      user_id      UUID                     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      response     TEXT                     NOT NULL DEFAULT 'pending' CHECK (response IN ('pending', 'going', 'not_going')),
      responded_at TIMESTAMP WITH TIME ZONE,
      PRIMARY KEY (meeting_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS scheduled_meeting_invitees_user_index ON scheduled_meeting_invitees (user_id);
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async pgm => {
  pgm.sql(`
    DROP TABLE IF EXISTS scheduled_meeting_invitees;
    DROP TABLE IF EXISTS scheduled_meetings;
  `);
};
