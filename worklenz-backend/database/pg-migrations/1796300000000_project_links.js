'use strict';

/**
 * Project links.
 *
 * projects.whatsapp_group_url: link to the project's WhatsApp group. Only the team Owner/Admin and the
 * project's Project Managers can see or change it (enforced in ProjectsController.getById / update).
 *
 * projects.interactive_tour_url: link to the project's interactive tour, visible to everyone who can open
 * the project.
 *
 * Both are written by ProjectsController.update, not by update_project(), so no SQL function changes.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async pgm => {
  pgm.sql(`
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS whatsapp_group_url TEXT;
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS interactive_tour_url TEXT;

    COMMENT ON COLUMN projects.whatsapp_group_url IS 'WhatsApp group link; visible to Owner/Admin and the project''s Project Managers only';
    COMMENT ON COLUMN projects.interactive_tour_url IS 'Interactive tour link; visible to everyone with access to the project';
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async pgm => {
  pgm.sql(`
    ALTER TABLE projects DROP COLUMN IF EXISTS interactive_tour_url;
    ALTER TABLE projects DROP COLUMN IF EXISTS whatsapp_group_url;
  `);
};
