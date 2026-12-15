/**
 * "Team Leads and Heads only assign tasks to their own team" becomes optional: OFF by default.
 *
 * 1794260220000 added organizations.leads_assign_own_team_only with DEFAULT TRUE. The rule is now opt-in
 * (Settings > Configuration > Task rules), so the default becomes FALSE and every organization starts
 * with it OFF. This runs once: switching the rule on afterwards is kept.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql(`
    ALTER TABLE organizations
      ADD COLUMN IF NOT EXISTS leads_assign_own_team_only BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE organizations
      ALTER COLUMN leads_assign_own_team_only SET DEFAULT FALSE;
    UPDATE organizations
    SET leads_assign_own_team_only = FALSE
    WHERE leads_assign_own_team_only IS TRUE;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    ALTER TABLE organizations
      ALTER COLUMN leads_assign_own_team_only SET DEFAULT TRUE;
  `);
};
