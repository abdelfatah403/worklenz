'use strict';

/**
 * Meeting rooms: the host can lock a room (nobody new can ask to join) and leave a short note for
 * people waiting to be let in ("Starting in 2 minutes"). Written by MeetingsService.setLocked /
 * setWaitingNote; read in the room list and detail.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async pgm => {
  pgm.sql(`
    ALTER TABLE meeting_rooms
      ADD COLUMN IF NOT EXISTS locked       BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS waiting_note TEXT;

    ALTER TABLE meeting_rooms DROP CONSTRAINT IF EXISTS meeting_rooms_waiting_note_check;
    ALTER TABLE meeting_rooms ADD CONSTRAINT meeting_rooms_waiting_note_check
      CHECK (waiting_note IS NULL OR CHAR_LENGTH(waiting_note) <= 200);
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async pgm => {
  pgm.sql(`
    ALTER TABLE meeting_rooms DROP CONSTRAINT IF EXISTS meeting_rooms_waiting_note_check;
    ALTER TABLE meeting_rooms DROP COLUMN IF EXISTS waiting_note, DROP COLUMN IF EXISTS locked;
  `);
};
