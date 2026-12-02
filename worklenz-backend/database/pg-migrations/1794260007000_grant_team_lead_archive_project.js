/**
 * Grant Team Lead the "Archive project" permission on existing default permission schemes
 * to match the updated DEFAULT_GRANTS in organization-permissions.ts.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql(`
    UPDATE permission_scheme_grants psg
    SET granted = TRUE
    FROM permission_schemes ps
    WHERE psg.scheme_id = ps.id
      AND ps.is_default = TRUE
      AND psg.role_name = 'Team Lead'
      AND psg.permission = 'Archive project';
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    UPDATE permission_scheme_grants psg
    SET granted = FALSE
    FROM permission_schemes ps
    WHERE psg.scheme_id = ps.id
      AND ps.is_default = TRUE
      AND psg.role_name = 'Team Lead'
      AND psg.permission = 'Archive project';
  `);
};
