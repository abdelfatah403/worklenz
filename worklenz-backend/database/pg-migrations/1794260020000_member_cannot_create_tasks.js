/**
 * Members no longer hold the "Create tasks" project permission by default (they still edit and comment).
 * Matches the updated DEFAULT_GRANTS in organization-permissions.ts for schemes that already saved a grant;
 * schemes without a saved grant now fall back to the new default, so they need no row here.
 *
 * Every scheme is updated (default and custom) so a copy of the old defaults does not keep the permission.
 * Admins can still grant it again from the permission scheme settings.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql(`
    UPDATE permission_scheme_grants
    SET granted = FALSE
    WHERE role_name = 'Member'
      AND permission = 'Create tasks'
      AND granted IS DISTINCT FROM FALSE;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    UPDATE permission_scheme_grants
    SET granted = TRUE
    WHERE role_name = 'Member'
      AND permission = 'Create tasks';
  `);
};
