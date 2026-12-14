'use strict';

/**
 * Real-estate project types.
 *
 * `projects.project_type` was limited to 'general' | 'software'. This adds eight descriptive types that
 * behave like 'general' (only 'software' changes behaviour): apartments, villas, apartments_villas, mall,
 * residential_tower, commercial_tower, apartments_mall, lands.
 *
 * - widens projects_project_type_check;
 * - widens the `create_project` whitelist (unknown values fall back to 'general'). The function is
 *   patched in place from its current definition, so any later change to it is kept.
 *
 * Down: moves projects of the new types back to 'general' (the old constraint cannot hold them), then
 * restores the constraint and the whitelist.
 */

const BASE_TYPES = ['general', 'software'];
const NEW_TYPES = [
  'apartments',
  'villas',
  'apartments_villas',
  'mall',
  'residential_tower',
  'commercial_tower',
  'apartments_mall',
  'lands',
];

const toSqlList = (types) => types.map((type) => `'${type}'`).join(', ');
const OLD_LIST = toSqlList(BASE_TYPES);
const NEW_LIST = toSqlList([...BASE_TYPES, ...NEW_TYPES]);

/** SQL string literal (single quotes doubled). */
const sqlLiteral = (value) => `'${value.replace(/'/g, "''")}'`;

/** Replaces the project type whitelist inside create_project's current definition. */
const patchWhitelistSql = (from, to) => `
  DO $patch$
  DECLARE
    _def TEXT;
    _from TEXT := ${sqlLiteral(`NOT IN (${from})`)};
    _to TEXT := ${sqlLiteral(`NOT IN (${to})`)};
  BEGIN
    SELECT pg_get_functiondef('create_project(json)'::regprocedure) INTO _def;
    IF POSITION(_from IN _def) = 0 THEN
      RAISE EXCEPTION 'create_project: project type whitelist not found';
    END IF;
    EXECUTE REPLACE(_def, _from, _to);
  END
  $patch$;
`;

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = async (pgm) => {
  pgm.sql(`
    ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_project_type_check;
    ALTER TABLE projects
      ADD CONSTRAINT projects_project_type_check
        CHECK (project_type IN (${NEW_LIST}));
    COMMENT ON COLUMN projects.project_type IS
      'general | software (behaviour) or a descriptive real-estate type (behaves like general)';
  `);
  pgm.sql(patchWhitelistSql(OLD_LIST, NEW_LIST));
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    UPDATE projects SET project_type = 'general' WHERE project_type NOT IN (${OLD_LIST});
    ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_project_type_check;
    ALTER TABLE projects
      ADD CONSTRAINT projects_project_type_check
        CHECK (project_type IN (${OLD_LIST}));
    COMMENT ON COLUMN projects.project_type IS 'general | software';
  `);
  pgm.sql(patchWhitelistSql(NEW_LIST, OLD_LIST));
};
