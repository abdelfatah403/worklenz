'use strict';

/**
 * Per-member exception "Can create tasks and subtasks": team_members.can_create_tasks. Granted by
 * Owner/Admin only (same pattern as can_assign_project_team_leads); nobody gets it by default.
 * The member holds the project permission "Create tasks" in the projects they belong to, whatever
 * their role, and is exempt from "restrict task creation" (is_task_creation_restricted).
 * Additive and idempotent: one new column, and the function gains one exemption.
 */

/** @type {import('node-pg-migrate').ColumnDefinitions | undefined} */
exports.shorthands = undefined;

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = async (pgm) => {
  pgm.sql(`
    ALTER TABLE team_members
      ADD COLUMN IF NOT EXISTS can_create_tasks BOOLEAN DEFAULT FALSE NOT NULL;

    COMMENT ON COLUMN team_members.can_create_tasks IS
      'When TRUE, this team member may create tasks and subtasks in the projects they are a member of (and in their phases when phase-only), whatever their role and the restrict task creation setting. Granted by Owner/Admin only.';

CREATE OR REPLACE FUNCTION is_task_creation_restricted(_user_id UUID, _project_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  _team_id              UUID;
  _project_restricted   BOOLEAN := FALSE;
  _org_restricted       BOOLEAN := FALSE;
  _effective_restricted BOOLEAN := FALSE;
  _is_admin_or_lead     BOOLEAN := FALSE;
  _is_project_manager   BOOLEAN := FALSE;
BEGIN
  -- Get the team that owns this project
  SELECT team_id INTO _team_id FROM projects WHERE id = _project_id;
  IF _team_id IS NULL THEN
    RETURN FALSE;
  END IF;

  -- Read project-level flag
  SELECT COALESCE(restrict_task_creation, FALSE)
    INTO _project_restricted
    FROM projects
   WHERE id = _project_id;

  -- Read org-level flag (via the team owner's organization)
  SELECT COALESCE(o.restrict_task_creation, FALSE)
    INTO _org_restricted
    FROM organizations o
    JOIN teams t ON t.user_id = o.user_id
   WHERE t.id = _team_id
   LIMIT 1;

  -- Effective rule: project TRUE → restricted; else fall back to org flag.
  IF _project_restricted IS TRUE THEN
    _effective_restricted := TRUE;
  ELSE
    _effective_restricted := _org_restricted;
  END IF;

  IF NOT _effective_restricted THEN
    RETURN FALSE;
  END IF;

  -- Check if the user is an Admin/Owner (team-level) or has admin_role (Team Lead)
  SELECT (r.admin_role OR r.owner)
    INTO _is_admin_or_lead
    FROM team_members tm
    JOIN roles r ON tm.role_id = r.id
   WHERE tm.user_id = _user_id
     AND tm.team_id = _team_id
   LIMIT 1;

  IF COALESCE(_is_admin_or_lead, FALSE) IS TRUE THEN
    RETURN FALSE;
  END IF;

  -- Project Managers may create tasks regardless of team role (e.g. Member)
  SELECT EXISTS (
    SELECT 1
      FROM project_members pm
      JOIN team_members tm ON tm.id = pm.team_member_id
      JOIN project_access_levels pal ON pal.id = pm.project_access_level_id
     WHERE pm.project_id = _project_id
       AND tm.user_id = _user_id
       AND tm.team_id = _team_id
       AND UPPER(pal.key) = 'PROJECT_MANAGER'
  ) INTO _is_project_manager;

  IF COALESCE(_is_project_manager, FALSE) IS TRUE THEN
    RETURN FALSE;
  END IF;

  -- Per-member exception team_members.can_create_tasks (granted by Owner/Admin): the member may create
  -- tasks whatever the restriction, unless they are a guest of the team or of this project.
  IF EXISTS (
    SELECT 1
      FROM team_members tm
     WHERE tm.user_id = _user_id
       AND tm.team_id = _team_id
       AND tm.active = TRUE
       AND COALESCE(tm.is_guest, FALSE) = FALSE
       AND tm.can_create_tasks = TRUE
       AND NOT EXISTS (
         SELECT 1
           FROM project_members pm
           JOIN project_access_levels pal ON pal.id = pm.project_access_level_id
          WHERE pm.project_id = _project_id
            AND pm.team_member_id = tm.id
            AND UPPER(pal.key) = 'GUEST'
       )
  ) THEN
    RETURN FALSE;
  END IF;

  -- Restriction is active and user is neither privileged team role, Project Manager nor task creator
  RETURN TRUE;
END;
$$;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  // Back to the definition of 1792700000000 (no task creator exemption), then drop the column.
  pgm.sql(`
CREATE OR REPLACE FUNCTION is_task_creation_restricted(_user_id UUID, _project_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  _team_id              UUID;
  _project_restricted   BOOLEAN := FALSE;
  _org_restricted       BOOLEAN := FALSE;
  _effective_restricted BOOLEAN := FALSE;
  _is_admin_or_lead     BOOLEAN := FALSE;
  _is_project_manager   BOOLEAN := FALSE;
BEGIN
  -- Get the team that owns this project
  SELECT team_id INTO _team_id FROM projects WHERE id = _project_id;
  IF _team_id IS NULL THEN
    RETURN FALSE;
  END IF;

  -- Read project-level flag
  SELECT COALESCE(restrict_task_creation, FALSE)
    INTO _project_restricted
    FROM projects
   WHERE id = _project_id;

  -- Read org-level flag (via the team owner's organization)
  SELECT COALESCE(o.restrict_task_creation, FALSE)
    INTO _org_restricted
    FROM organizations o
    JOIN teams t ON t.user_id = o.user_id
   WHERE t.id = _team_id
   LIMIT 1;

  -- Effective rule: project TRUE → restricted; else fall back to org flag.
  IF _project_restricted IS TRUE THEN
    _effective_restricted := TRUE;
  ELSE
    _effective_restricted := _org_restricted;
  END IF;

  IF NOT _effective_restricted THEN
    RETURN FALSE;
  END IF;

  -- Check if the user is an Admin/Owner (team-level) or has admin_role (Team Lead)
  SELECT (r.admin_role OR r.owner)
    INTO _is_admin_or_lead
    FROM team_members tm
    JOIN roles r ON tm.role_id = r.id
   WHERE tm.user_id = _user_id
     AND tm.team_id = _team_id
   LIMIT 1;

  IF COALESCE(_is_admin_or_lead, FALSE) IS TRUE THEN
    RETURN FALSE;
  END IF;

  -- Project Managers may create tasks regardless of team role (e.g. Member)
  SELECT EXISTS (
    SELECT 1
      FROM project_members pm
      JOIN team_members tm ON tm.id = pm.team_member_id
      JOIN project_access_levels pal ON pal.id = pm.project_access_level_id
     WHERE pm.project_id = _project_id
       AND tm.user_id = _user_id
       AND tm.team_id = _team_id
       AND UPPER(pal.key) = 'PROJECT_MANAGER'
  ) INTO _is_project_manager;

  IF COALESCE(_is_project_manager, FALSE) IS TRUE THEN
    RETURN FALSE;
  END IF;

  -- Restriction is active and user is neither privileged team role nor Project Manager
  RETURN TRUE;
END;
$$;

    ALTER TABLE team_members
      DROP COLUMN IF EXISTS can_create_tasks;
  `);
};
