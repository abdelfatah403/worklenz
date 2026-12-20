'use strict';
// People choose which kinds of notifications they get, in the app and by email. Only what they switched
// off is stored, as {"taskComments": {"app": false, "email": false}}; anything missing is on.

/** get_task_updates(), which collects the task assignment emails; `emailCondition` says who gets them. */
const taskUpdatesFunction = emailCondition => `
    CREATE OR REPLACE FUNCTION public.get_task_updates()
     RETURNS json
     LANGUAGE plpgsql
    AS $function$
    DECLARE
        _result JSON;
        _max_attempts INTEGER := 3;  -- Maximum retry attempts
    BEGIN
        SELECT COALESCE(ARRAY_TO_JSON(ARRAY_AGG(ROW_TO_JSON(rec))), '[]'::JSON)
        INTO _result
        FROM (SELECT name,
                     email,
                     (SELECT id
                      FROM team_members
                      WHERE team_id = users.active_team
                        AND user_id = users.id) AS team_member_id,
                     (SELECT COALESCE(ARRAY_TO_JSON(ARRAY_AGG(ROW_TO_JSON(r))), '[]'::JSON) AS teams
                      FROM (SELECT id,
                                   name,
                                   (SELECT team_member_id
                                    FROM team_member_info_view
                                    WHERE team_id = teams.id
                                      AND user_id = users.id) AS team_member_id,
                                   (SELECT COALESCE(ARRAY_TO_JSON(ARRAY_AGG(ROW_TO_JSON(r))), '[]'::JSON) AS projects
                                    FROM (SELECT id,
                                                 name,
                                                 (SELECT COALESCE(ARRAY_TO_JSON(ARRAY_AGG(ROW_TO_JSON(r))), '[]'::JSON) AS tasks
                                                  FROM (SELECT t.id,
                                                               t.name AS name,
                                                               task_updates.id AS update_id,
                                                               task_updates.attempts AS attempts,
                                                               (SELECT name FROM users WHERE id = task_updates.reporter_id) AS updater_name,
                                                               (SELECT STRING_AGG(DISTINCT
                                                                                  (SELECT name
                                                                                   FROM team_member_info_view
                                                                                   WHERE team_member_id = tasks_assignees.team_member_id),
                                                                                  ', ')
                                                                FROM tasks_assignees
                                                                WHERE task_id = task_updates.task_id) AS members
                                                        FROM task_updates
                                                                 INNER JOIN tasks t ON task_updates.task_id = t.id
                                                        WHERE task_updates.user_id = users.id
                                                          AND task_updates.project_id = projects.id
                                                          AND task_updates.type = 'ASSIGN'
                                                          AND is_sent IS FALSE
                                                          AND task_updates.attempts < _max_attempts
                                                        ORDER BY task_updates.created_at) r)
                                          FROM projects
                                          WHERE team_id = teams.id
                                            AND EXISTS(SELECT 1
                                                       FROM task_updates
                                                       WHERE project_id = projects.id
                                                         AND type = 'ASSIGN'
                                                         AND is_sent IS FALSE
                                                         AND attempts < _max_attempts)) r)
                            FROM teams
                            WHERE EXISTS(SELECT 1 FROM team_members WHERE team_id = teams.id AND user_id = users.id)
                              AND (SELECT ${emailCondition}
                                   FROM notification_settings
                                   WHERE team_id = teams.id
                                     AND user_id = users.id) IS TRUE) r)
              FROM users
              WHERE EXISTS(SELECT 1 FROM task_updates WHERE user_id = users.id)
                AND users.is_deleted IS NOT TRUE) rec;

        -- Individual task_updates will be deleted after successful email send
        -- No batch update needed here

        RETURN _result;
    END
    $function$;
`;

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = async pgm => {
  pgm.sql(`
    ALTER TABLE notification_settings ADD COLUMN IF NOT EXISTS preferences JSONB NOT NULL DEFAULT '{}'::JSONB;

    -- What a notification is about, by its type. NULL: a kind that can't be switched off.
    CREATE OR REPLACE FUNCTION notification_kind(_type_key TEXT) RETURNS TEXT
      LANGUAGE sql IMMUTABLE AS
    $$
      SELECT CASE
        WHEN _type_key = 'PROJECT_COMMENT_MENTION' THEN 'chatMentions'
        WHEN _type_key = 'PROJECT_COMMENT_ADDED' THEN 'chatProject'
        WHEN _type_key IN ('TASK_ASSIGNMENT', 'TASK_UNASSIGN', 'PHASE_TASK_ASSIGNED') THEN 'taskAssigned'
        WHEN _type_key IN ('COMMENT_ADDED', 'COMMENT_REACTION') THEN 'taskComments'
        WHEN _type_key IN ('TASK_COMMENT_MENTION', 'COMMENT_MENTION') THEN 'taskMentions'
        WHEN _type_key = 'TASK_STATUS_CHANGED' THEN 'taskStatus'
        WHEN _type_key = 'TASK_REPORTER_ADDED' THEN 'taskReporter'
        WHEN _type_key IN ('TASK_DEADLINE_APPROACHING', 'TASK_DEADLINE_DUE_TODAY', 'TASK_DEADLINE_PASSED') THEN 'taskDeadlines'
        WHEN _type_key IN ('PROJECT_MEMBER_ADDED', 'PROJECT_MEMBER_REMOVED', 'PROJECT_MANAGER_ASSIGNED') THEN 'projectMembership'
        WHEN _type_key = 'PROJECT_DOCUMENT_MENTION' THEN 'documentMentions'
        WHEN starts_with(_type_key, 'CLIENT_PORTAL_') THEN 'clientActivity'
        WHEN starts_with(_type_key, 'MEETING_') THEN 'meetings'
        WHEN _type_key = 'TODO_REMINDER' THEN 'todoReminders'
        WHEN _type_key = 'TASK_NUDGE' THEN 'nudges'
      END
    $$;

    CREATE OR REPLACE FUNCTION notification_allowed(_user_id UUID, _team_id UUID, _kind TEXT, _channel TEXT) RETURNS BOOLEAN
      LANGUAGE sql STABLE AS
    $$
      SELECT _kind IS NULL OR COALESCE((
        SELECT (preferences -> _kind ->> _channel)::BOOLEAN
        FROM notification_settings
        WHERE user_id = _user_id AND team_id = _team_id), TRUE)
    $$;

    -- Every way of putting something in the bell ends in this table, many of them in SQL functions.
    CREATE OR REPLACE FUNCTION skip_unwanted_notification() RETURNS TRIGGER
      LANGUAGE plpgsql AS
    $$
    BEGIN
      IF notification_allowed(NEW.user_id, NEW.team_id, notification_kind(NEW.notification_type_key), 'app') THEN
        RETURN NEW;
      END IF;
      RETURN NULL;
    END
    $$;

    DROP TRIGGER IF EXISTS user_notifications_preferences ON user_notifications;
    CREATE TRIGGER user_notifications_preferences
      BEFORE INSERT ON user_notifications
      FOR EACH ROW
      WHEN (NEW.notification_type_key IS NOT NULL)
    EXECUTE FUNCTION skip_unwanted_notification();
  `);
  pgm.sql(taskUpdatesFunction("email_notifications_enabled AND notification_allowed(users.id, teams.id, 'taskAssigned', 'email')"));
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async pgm => {
  pgm.sql(taskUpdatesFunction("email_notifications_enabled"));
  pgm.sql(`
    DROP TRIGGER IF EXISTS user_notifications_preferences ON user_notifications;
    DROP FUNCTION IF EXISTS skip_unwanted_notification();
    DROP FUNCTION IF EXISTS notification_allowed(UUID, UUID, TEXT, TEXT);
    DROP FUNCTION IF EXISTS notification_kind(TEXT);
    ALTER TABLE notification_settings DROP COLUMN IF EXISTS preferences;
  `);
};
