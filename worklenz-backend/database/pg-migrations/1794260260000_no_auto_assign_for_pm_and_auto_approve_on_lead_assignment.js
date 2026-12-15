/**
 * Assignment rules:
 *
 * 1. "Assign Tasks to Creator" (projects.auto_assign_task_creator) no longer assigns a task to its
 *    creator when the creator is a Project Manager of that project (project access level
 *    PROJECT_MANAGER). Otherwise a PM would be put on every task they create. The setting keeps
 *    working for everyone else. create_task() and create_quick_task() are patched in place (read from
 *    the live definition, one condition changed) so this migration does not copy two large functions.
 *
 * 2. A task assigned to a Team Lead or a Head is approved at once: a trigger on tasks_assignees sets
 *    approval_state to team_lead_approved (head_approved when the assignee's job title contains "Head")
 *    and records the assignee as approver. Team Lead = workspace role "Team Lead"; Head = anyone an active
 *    member reports to (same definition as shared/task-edit-restrictions.ts). A trigger covers every
 *    way of assigning (board, bulk, task creation, paste, templates, imports). Only 'none' and 'pending'
 *    are upgraded: an existing approval is never downgraded and an explicit rejection stays.
 *    Existing assignments are not touched.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */

const AUTO_ASSIGN_CONDITION = "IF _auto_assign_task_creator IS TRUE THEN";
const AUTO_ASSIGN_CONDITION_NO_PM =
  "IF _auto_assign_task_creator IS TRUE AND NOT is_project_manager_user(_project_id, _reporter_id) THEN";

const FUNCTIONS = ["create_task(json)", "create_quick_task(json)"];

/** Re-creates a function with one condition replaced; fails loudly when it is not found exactly once. */
const patchFunction = async (pgm, signature, from, to) => {
  const { rows } = await pgm.db.query(`SELECT pg_get_functiondef('${signature}'::regprocedure) AS def`);
  const def = rows[0].def;
  const occurrences = def.split(from).length - 1;
  if (occurrences !== 1) {
    throw new Error(`${signature}: expected exactly one "${from}", found ${occurrences}`);
  }
  pgm.sql(def.replace(from, to));
};

exports.up = async (pgm) => {
  pgm.sql(`
CREATE OR REPLACE FUNCTION is_project_manager_user(_project_id UUID, _user_id UUID) RETURNS BOOLEAN
    LANGUAGE sql
    STABLE
AS
$$
SELECT EXISTS (
    SELECT 1
    FROM project_members pm
           JOIN team_members tm ON tm.id = pm.team_member_id
           JOIN project_access_levels pal ON pal.id = pm.project_access_level_id
    WHERE pm.project_id = _project_id
      AND tm.user_id = _user_id
      AND pal.key = 'PROJECT_MANAGER'
);
$$;
  `);

  for (const signature of FUNCTIONS) {
    await patchFunction(pgm, signature, AUTO_ASSIGN_CONDITION, AUTO_ASSIGN_CONDITION_NO_PM);
  }

  pgm.sql(`
CREATE OR REPLACE FUNCTION auto_approve_task_on_lead_assignment() RETURNS TRIGGER
    LANGUAGE plpgsql
AS
$$
DECLARE
    _user_id         UUID;
    _is_team_lead    BOOLEAN;
    _has_reports     BOOLEAN;
    _has_head_title  BOOLEAN;
BEGIN
    SELECT tm.user_id,
           (LOWER(TRIM(r.name)) IN ('team lead', 'teamlead')),
           EXISTS (SELECT 1
                   FROM team_members rep
                   WHERE rep.reports_to_member_id = tm.id
                     AND rep.team_id = tm.team_id
                     AND rep.active IS TRUE),
           (COALESCE((SELECT jt.name FROM job_titles jt WHERE jt.id = tm.job_title_id), '') ~* 'head')
    INTO _user_id, _is_team_lead, _has_reports, _has_head_title
    FROM team_members tm
           JOIN roles r ON r.id = tm.role_id
    WHERE tm.id = NEW.team_member_id
      AND tm.active IS TRUE
      AND COALESCE(tm.is_guest, FALSE) = FALSE;

    IF _user_id IS NULL OR NOT (COALESCE(_is_team_lead, FALSE) OR COALESCE(_has_reports, FALSE)) THEN
        RETURN NEW;
    END IF;

    UPDATE tasks
    SET approval_state = CASE WHEN _has_head_title THEN 'head_approved' ELSE 'team_lead_approved' END,
        approved_by    = _user_id,
        approved_at    = NOW()
    WHERE id = NEW.task_id
      AND approval_state IN ('none', 'pending');

    RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS tasks_assignees_auto_approve_lead ON tasks_assignees;
CREATE TRIGGER tasks_assignees_auto_approve_lead
    AFTER INSERT
    ON tasks_assignees
    FOR EACH ROW
EXECUTE FUNCTION auto_approve_task_on_lead_assignment();
  `);
};

exports.down = async (pgm) => {
  pgm.sql(`
    DROP TRIGGER IF EXISTS tasks_assignees_auto_approve_lead ON tasks_assignees;
    DROP FUNCTION IF EXISTS auto_approve_task_on_lead_assignment();
  `);

  for (const signature of FUNCTIONS) {
    await patchFunction(pgm, signature, AUTO_ASSIGN_CONDITION_NO_PM, AUTO_ASSIGN_CONDITION);
  }

  pgm.sql(`DROP FUNCTION IF EXISTS is_project_manager_user(UUID, UUID);`);
};
