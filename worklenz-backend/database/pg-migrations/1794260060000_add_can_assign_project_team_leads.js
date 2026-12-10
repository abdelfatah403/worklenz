'use strict';

/**
 * Per-member exception: a member who is not an Owner/Admin may assign Team Leads to the projects
 * they can access (Project Settings > Team Leads). Granted by Owner/Admin only, same pattern as
 * team_members.can_create_projects_from_templates. Additive and idempotent; nobody gets it by default.
 */

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = async (pgm) => {
  pgm.sql(`
    ALTER TABLE team_members
      ADD COLUMN IF NOT EXISTS can_assign_project_team_leads BOOLEAN DEFAULT FALSE NOT NULL;

    COMMENT ON COLUMN team_members.can_assign_project_team_leads IS
      'When TRUE, this team member may view and change the Team Leads assigned to the projects they can access, without being an Owner/Admin. Granted by Owner/Admin only.';
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    ALTER TABLE team_members
      DROP COLUMN IF EXISTS can_assign_project_team_leads;
  `);
};
