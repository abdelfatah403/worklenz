'use strict';

/**
 * Everyone assigned to a phase (assignee or owner) is a member of the project, so they show up in the
 * project's Members list. New assignments do this in the app (see shared/ensure-project-member.ts);
 * this backfills the people who were assigned to a phase before that and are not project members yet.
 *
 * Same shape as a member added by a task assignment: a MEMBER row flagged `added_via_task_assignment`
 * (with "Show only assigned tasks to members" on they only see what they are assigned to). No
 * notification is sent. Only active, non-guest members of the project's team are added.
 *
 * Additive and idempotent (ON CONFLICT DO NOTHING). Down is a no-op: the rows are ordinary
 * project members and cannot be told apart from ones added later.
 */

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = async (pgm) => {
  pgm.sql(`
    INSERT INTO project_members (team_member_id, project_access_level_id, project_id, role_id, added_via_task_assignment)
    SELECT DISTINCT
           assigned.team_member_id,
           (SELECT id FROM project_access_levels WHERE key = 'MEMBER'),
           assigned.project_id,
           (SELECT r.id FROM roles r WHERE r.team_id = p.team_id AND r.default_role IS TRUE),
           TRUE
    FROM (
      SELECT pp.project_id, ppa.team_member_id
      FROM project_phase_assignees ppa
      JOIN project_phases pp ON pp.id = ppa.phase_id
      UNION
      SELECT pp.project_id, pp.default_assignee_id
      FROM project_phases pp
      WHERE pp.default_assignee_id IS NOT NULL
    ) assigned
    JOIN projects p ON p.id = assigned.project_id
    JOIN team_members tm ON tm.id = assigned.team_member_id AND tm.team_id = p.team_id
    WHERE COALESCE(tm.active, FALSE) = TRUE
      AND COALESCE(tm.is_guest, FALSE) = FALSE
      AND NOT EXISTS (
        SELECT 1 FROM project_members pm
        WHERE pm.project_id = assigned.project_id
          AND pm.team_member_id = assigned.team_member_id
      )
    ON CONFLICT (team_member_id, project_id) DO NOTHING;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async () => {
  // Data backfill: nothing to undo.
};
