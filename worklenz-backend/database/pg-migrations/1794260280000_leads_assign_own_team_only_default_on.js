/**
 * "Team Leads and Heads only assign tasks to their own team" is ON for everyone.
 *
 * 1794260240000 made the rule opt-in (default FALSE). It is now enforced again by default: the column
 * default becomes TRUE and every organization is switched on. An Owner/Admin can still switch it off in
 * Settings > Configuration > Task rules; that choice is kept after this migration has run.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql(`
    ALTER TABLE organizations
      ADD COLUMN IF NOT EXISTS leads_assign_own_team_only BOOLEAN NOT NULL DEFAULT TRUE;
    ALTER TABLE organizations
      ALTER COLUMN leads_assign_own_team_only SET DEFAULT TRUE;
    UPDATE organizations
    SET leads_assign_own_team_only = TRUE
    WHERE leads_assign_own_team_only IS NOT TRUE;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    ALTER TABLE organizations
      ALTER COLUMN leads_assign_own_team_only SET DEFAULT FALSE;
  `);
};
