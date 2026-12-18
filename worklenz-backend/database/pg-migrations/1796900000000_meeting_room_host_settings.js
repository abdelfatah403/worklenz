'use strict';

/**
 * Meeting rooms: host controls from the room's settings window.
 *  - team_auto_admit: teammates walk straight in instead of knocking (others still knock).
 *  - allow_unmute / allow_screen_share: when off, only the host may turn people's mic on or share;
 *    enforced through LiveKit publish permissions in the token and on the live room.
 *  - allow_chat: when off, only the host's chat messages are shown.
 * Written by MeetingsService.setRoomSettings; read in the room list, detail and token.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async pgm => {
  pgm.sql(`
    ALTER TABLE meeting_rooms
      ADD COLUMN IF NOT EXISTS team_auto_admit    BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS allow_unmute       BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS allow_screen_share BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS allow_chat         BOOLEAN NOT NULL DEFAULT TRUE;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async pgm => {
  pgm.sql(`
    ALTER TABLE meeting_rooms
      DROP COLUMN IF EXISTS allow_chat,
      DROP COLUMN IF EXISTS allow_screen_share,
      DROP COLUMN IF EXISTS allow_unmute,
      DROP COLUMN IF EXISTS team_auto_admit;
  `);
};
