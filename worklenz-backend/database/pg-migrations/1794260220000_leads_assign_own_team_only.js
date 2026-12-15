/**
 * Team Leads and Heads only assign tasks to their own team.
 *
 * organizations.leads_assign_own_team_only (default TRUE): a Team Lead (workspace role) or a Head (anyone
 * an active member reports to) may only assign a task to themselves and to the people who report to them,
 * directly or through other members (team_members.reports_to_member_id). Owners and Admins are not
 * limited. Enforced in the application (shared/task-edit-restrictions.ts, rule D), because the database
 * does not know who is acting.
 *
 * Additive only: existing assignments are left as they are.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql(`
    ALTER TABLE organizations
      ADD COLUMN IF NOT EXISTS leads_assign_own_team_only BOOLEAN NOT NULL DEFAULT TRUE;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    ALTER TABLE organizations
      DROP COLUMN IF EXISTS leads_assign_own_team_only;
  `);
};
