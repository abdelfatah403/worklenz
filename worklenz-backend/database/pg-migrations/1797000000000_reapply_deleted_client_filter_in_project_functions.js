'use strict';

/**
 * 1792750000000_update_project_functions_members_can_view_client_team redefined create_project / update_project
 * from a copy older than 1792195200000_client-lifecycle-soft-delete, which dropped the `deleted_at IS NULL` filter
 * from their client lookup, so a project could be attached to a deleted client again. That migration now keeps
 * the filter for fresh databases; this re-applies the same patch to databases that already ran it.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = pgm => {
  pgm.sql(`
    DO $patch$
    DECLARE
      _def text;
      _old text := 'SELECT id FROM clients WHERE LOWER(name) = LOWER(_client_name) AND team_id = _team_id INTO _client_id;';
      _new text := 'SELECT id FROM clients WHERE LOWER(name) = LOWER(_client_name) AND team_id = _team_id AND deleted_at IS NULL INTO _client_id;';
    BEGIN
      IF to_regprocedure('create_project(json)') IS NOT NULL THEN
        _def := pg_get_functiondef(to_regprocedure('create_project(json)'));
        IF position(_old in _def) > 0 THEN
          EXECUTE replace(_def, _old, _new);
        ELSIF position(_new in _def) = 0 THEN
          RAISE WARNING 'create_project(json): client lookup not patched; inspect the function body';
        END IF;
      END IF;

      IF to_regprocedure('update_project(json)') IS NOT NULL THEN
        _def := pg_get_functiondef(to_regprocedure('update_project(json)'));
        IF position(_old in _def) > 0 THEN
          EXECUTE replace(_def, _old, _new);
        ELSIF position(_new in _def) = 0 THEN
          RAISE WARNING 'update_project(json): client lookup not patched; inspect the function body';
        END IF;
      END IF;
    END
    $patch$;
  `);
};

/** Nothing to undo: rolling back would only reintroduce the bug. 1792195200000's down removes the filter. */
exports.down = () => {};
