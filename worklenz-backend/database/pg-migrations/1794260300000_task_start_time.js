'use strict';

/**
 * Task start time.
 *
 * tasks.start_date is a calendar date (midnight UTC). tasks.start_time is the wall-clock time at which work
 * actually started, like tasks.due_time is for the deadline.
 *
 * 1. tasks.start_time TIME: set by task_status_change_trigger_fn the first time a task moves to a status of
 *    the "doing" category (time of day in the team's timezone, to the minute). It is recorded once: a task
 *    that goes back to to-do/done and is started again keeps its first start time. A planned start date is
 *    never touched; start_time is independent of it.
 *
 * 2. get_task_form_view_model returns start_time with the task so the task drawer can show it.
 *
 * The status trigger is redefined from 1794260080000_task_deadline_alerts_auto_start_late with one
 * addition (the start_time block); everything else is unchanged.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async pgm => {
  pgm.sql(`
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS start_time TIME;

    COMMENT ON COLUMN tasks.start_time IS 'Time of day (team timezone) the task first moved to a doing status; NULL until it was started';

    CREATE OR REPLACE FUNCTION task_status_change_trigger_fn() RETURNS TRIGGER AS
    $$
    DECLARE
        _is_done      BOOLEAN;
        _is_doing     BOOLEAN;
        _was_done     BOOLEAN;
        _tz           TEXT;
    BEGIN
        SELECT COALESCE(stc.is_done, FALSE), COALESCE(stc.is_doing, FALSE)
        FROM task_statuses ts
                 JOIN sys_task_status_categories stc ON stc.id = ts.category_id
        WHERE ts.id = NEW.status_id
        INTO _is_done, _is_doing;

        IF _is_done IS TRUE
        THEN
            SELECT COALESCE(stc.is_done, FALSE)
            FROM task_statuses ts
                     JOIN sys_task_status_categories stc ON stc.id = ts.category_id
            WHERE ts.id = OLD.status_id
            INTO _was_done;

            -- Moving between two "done" statuses keeps the original completion time.
            IF _was_done IS TRUE AND OLD.completed_at IS NOT NULL
            THEN
                NEW.completed_at = OLD.completed_at;
            ELSE
                NEW.completed_at = CURRENT_TIMESTAMP;
            END IF;
        ELSE
            NEW.completed_at = NULL;
        END IF;

        IF _is_doing IS TRUE AND (NEW.start_date IS NULL OR NEW.start_time IS NULL)
        THEN
            _tz = task_deadline_timezone(NEW.project_id);

            -- Automatic start date: work started now and nobody planned a start date. Stored like every
            -- other task date (midnight UTC of the calendar day), using today's date in the team's timezone.
            IF NEW.start_date IS NULL
            THEN
                NEW.start_date = ((CURRENT_TIMESTAMP AT TIME ZONE _tz)::DATE)::TIMESTAMP AT TIME ZONE 'UTC';
            END IF;

            -- Start time: recorded once, the first time the task is started (to the minute).
            IF NEW.start_time IS NULL
            THEN
                NEW.start_time = (DATE_TRUNC('minute', CURRENT_TIMESTAMP AT TIME ZONE _tz))::TIME;
            END IF;
        END IF;

        RETURN NEW;
    END
    $$ LANGUAGE plpgsql;

    -- Return start_time with the task in the task drawer's form view model. The live function body is
    -- patched in place (like 1790337600000_order_statuses_in_task_form_view_model) so unrelated changes to
    -- the deployed definition are kept.
    DO $patch$
    DECLARE
      src     TEXT;
      updated TEXT;
    BEGIN
      SELECT pg_get_functiondef('get_task_form_view_model(uuid,uuid,uuid,uuid)'::regprocedure) INTO src;

      IF src IS NULL THEN
        RAISE EXCEPTION 'get_task_form_view_model(uuid,uuid,uuid,uuid) not found';
      END IF;

      IF src ~ 'tasks\\.start_time,' THEN
        RAISE NOTICE 'get_task_form_view_model already returns start_time';
        RETURN;
      END IF;

      updated := regexp_replace(
        src,
        '(start_date,\\s+end_date,\\s+due_time,)',
        E'\\\\1\\n                 tasks.start_time,'
      );

      IF updated = src THEN
        RAISE EXCEPTION 'Failed to patch get_task_form_view_model: task columns not found';
      END IF;

      EXECUTE updated;
    END
    $patch$;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async pgm => {
  pgm.sql(`
    DO $unpatch$
    DECLARE
      src     TEXT;
      updated TEXT;
    BEGIN
      SELECT pg_get_functiondef('get_task_form_view_model(uuid,uuid,uuid,uuid)'::regprocedure) INTO src;

      IF src IS NOT NULL AND src ~ 'tasks\\.start_time,' THEN
        updated := regexp_replace(src, '\\s+tasks\\.start_time,', '');
        EXECUTE updated;
      END IF;
    END
    $unpatch$;

    -- Previous behaviour of the status trigger (1794260080000_task_deadline_alerts_auto_start_late).
    CREATE OR REPLACE FUNCTION task_status_change_trigger_fn() RETURNS TRIGGER AS
    $$
    DECLARE
        _is_done      BOOLEAN;
        _is_doing     BOOLEAN;
        _was_done     BOOLEAN;
    BEGIN
        SELECT COALESCE(stc.is_done, FALSE), COALESCE(stc.is_doing, FALSE)
        FROM task_statuses ts
                 JOIN sys_task_status_categories stc ON stc.id = ts.category_id
        WHERE ts.id = NEW.status_id
        INTO _is_done, _is_doing;

        IF _is_done IS TRUE
        THEN
            SELECT COALESCE(stc.is_done, FALSE)
            FROM task_statuses ts
                     JOIN sys_task_status_categories stc ON stc.id = ts.category_id
            WHERE ts.id = OLD.status_id
            INTO _was_done;

            IF _was_done IS TRUE AND OLD.completed_at IS NOT NULL
            THEN
                NEW.completed_at = OLD.completed_at;
            ELSE
                NEW.completed_at = CURRENT_TIMESTAMP;
            END IF;
        ELSE
            NEW.completed_at = NULL;
        END IF;

        IF _is_doing IS TRUE AND NEW.start_date IS NULL
        THEN
            NEW.start_date = ((CURRENT_TIMESTAMP AT TIME ZONE task_deadline_timezone(NEW.project_id))::DATE)::TIMESTAMP
                AT TIME ZONE 'UTC';
        END IF;

        RETURN NEW;
    END
    $$ LANGUAGE plpgsql;

    ALTER TABLE tasks DROP COLUMN IF EXISTS start_time;
  `);
};
