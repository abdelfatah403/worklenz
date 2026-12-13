/**
 * Deadline notifications, automatic start date and late-completion tracking.
 *
 * 1. task_deadline_timezone(project) / task_deadline_at(end_date, due_time, tz): one definition of "the
 *    deadline" for the cron job, the triggers and the HR report. A task's due date is the UTC calendar date
 *    of tasks.end_date (the convention every date picker and API response already uses). Without a due_time
 *    the deadline is the END of that day in the team's timezone (the timezone of the team owner, UTC when it
 *    is unknown); with a due_time it is that wall-clock time on that day.
 *
 * 2. task_deadline_notifications: which deadline reminder was already sent for which task and which
 *    deadline. The deadline itself (due_at) is part of the key, so moving the due date re-arms the reminders
 *    and nothing is ever sent twice for the same deadline.
 *
 * 3. tasks.completed_late / tasks.days_late: recorded when a task is completed (completed_at is set by the
 *    existing status trigger), cleared when it is reopened and recomputed when its due date/time changes
 *    while it is done. days_late = started days after the deadline (at least 1 when late, 0 when on time).
 *
 * 4. task_status_change_trigger_fn (the existing BEFORE UPDATE OF status_id trigger on tasks) additionally:
 *    - gives a task without a start date today's date (in the team's timezone) the moment it moves to a
 *      status of the "doing" category; an existing start date is never touched;
 *    - keeps completed_at when a task moves between two "done" statuses (it used to be reset to now, which
 *      would turn an on-time task into a late one).
 *    Because this is a trigger, every path that changes a status is covered (socket, HTTP, bulk, board
 *    drag, TeamLogger, GitHub automation, imports).
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql(`
    CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

    CREATE OR REPLACE FUNCTION task_deadline_timezone(_project_id UUID) RETURNS TEXT
        LANGUAGE sql
        STABLE
    AS
    $$
    SELECT COALESCE((SELECT tz.name
                     FROM projects p
                              JOIN teams t ON t.id = p.team_id
                              JOIN users u ON u.id = t.user_id
                              JOIN timezones tz ON tz.id = u.timezone_id
                     WHERE p.id = _project_id
                     LIMIT 1), 'UTC');
    $$;

    CREATE OR REPLACE FUNCTION task_deadline_at(_end_date TIMESTAMPTZ, _due_time TIME, _tz TEXT) RETURNS TIMESTAMPTZ
        LANGUAGE plpgsql
        STABLE
    AS
    $$
    DECLARE
        _due_date DATE;
    BEGIN
        IF _end_date IS NULL THEN
            RETURN NULL;
        END IF;

        _due_date = (_end_date AT TIME ZONE 'UTC')::DATE;

        BEGIN
            IF _due_time IS NULL THEN
                RETURN (_due_date + 1)::TIMESTAMP AT TIME ZONE COALESCE(_tz, 'UTC');
            END IF;
            RETURN (_due_date + _due_time) AT TIME ZONE COALESCE(_tz, 'UTC');
        EXCEPTION
            WHEN invalid_parameter_value THEN
                -- Unknown timezone name: fall back to UTC instead of failing the task update.
                IF _due_time IS NULL THEN
                    RETURN (_due_date + 1)::TIMESTAMP AT TIME ZONE 'UTC';
                END IF;
                RETURN (_due_date + _due_time) AT TIME ZONE 'UTC';
        END;
    END
    $$;

    -- NULL = not completed; 0 = completed on time (or no due date); N >= 1 = completed N started days late.
    CREATE OR REPLACE FUNCTION task_days_late(_completed_at TIMESTAMPTZ, _end_date TIMESTAMPTZ, _due_time TIME,
                                              _tz TEXT) RETURNS INTEGER
        LANGUAGE plpgsql
        STABLE
    AS
    $$
    DECLARE
        _deadline TIMESTAMPTZ;
    BEGIN
        IF _completed_at IS NULL THEN
            RETURN NULL;
        END IF;

        _deadline = task_deadline_at(_end_date, _due_time, _tz);
        IF _deadline IS NULL OR _completed_at <= _deadline THEN
            RETURN 0;
        END IF;

        RETURN GREATEST(1, CEIL(EXTRACT(EPOCH FROM (_completed_at - _deadline)) / 86400.0)::INTEGER);
    END
    $$;

    CREATE TABLE IF NOT EXISTS task_deadline_notifications (
        id               UUID                     DEFAULT uuid_generate_v4() NOT NULL PRIMARY KEY,
        task_id          UUID                                                NOT NULL REFERENCES tasks (id) ON DELETE CASCADE,
        kind             TEXT                                                NOT NULL,
        due_at           TIMESTAMP WITH TIME ZONE                            NOT NULL,
        recipients_count INTEGER                  DEFAULT 0                  NOT NULL,
        sent_at          TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP  NOT NULL,
        CONSTRAINT task_deadline_notifications_kind_check CHECK (kind IN ('approaching', 'due_today', 'passed')),
        CONSTRAINT task_deadline_notifications_unique UNIQUE (task_id, kind, due_at)
    );

    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS completed_late BOOLEAN;
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS days_late INTEGER;

    COMMENT ON COLUMN tasks.completed_late IS 'TRUE when the task was completed after its deadline; NULL while it is not completed';
    COMMENT ON COLUMN tasks.days_late IS 'Started days between the deadline and completed_at (0 = on time); NULL while not completed';

    -- The deadline job only looks at open tasks that have a due date.
    CREATE INDEX IF NOT EXISTS idx_tasks_open_with_end_date
        ON tasks (end_date)
        WHERE end_date IS NOT NULL AND completed_at IS NULL AND archived = FALSE;

    CREATE INDEX IF NOT EXISTS idx_tasks_completed_at_done
        ON tasks (completed_at)
        WHERE completed_at IS NOT NULL;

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

        -- Automatic start date: work started now and nobody planned a start date. Stored like every other
        -- task date (midnight UTC of the calendar day), using today's date in the team's timezone.
        IF _is_doing IS TRUE AND NEW.start_date IS NULL
        THEN
            NEW.start_date = ((CURRENT_TIMESTAMP AT TIME ZONE task_deadline_timezone(NEW.project_id))::DATE)::TIMESTAMP
                AT TIME ZONE 'UTC';
        END IF;

        RETURN NEW;
    END
    $$ LANGUAGE plpgsql;

    -- Same trigger as before (kept here so a database that lost it gets it back).
    CREATE OR REPLACE TRIGGER tasks_status_id_change
        BEFORE UPDATE OF status_id
        ON tasks
        FOR EACH ROW
        WHEN (OLD.status_id IS DISTINCT FROM NEW.status_id)
    EXECUTE FUNCTION task_status_change_trigger_fn();

    CREATE OR REPLACE FUNCTION task_late_tracking_trigger_fn() RETURNS TRIGGER AS
    $$
    BEGIN
        IF NEW.completed_at IS NULL
        THEN
            NEW.completed_late = NULL;
            NEW.days_late = NULL;
        ELSE
            NEW.days_late = task_days_late(NEW.completed_at, NEW.end_date, NEW.due_time,
                                           task_deadline_timezone(NEW.project_id));
            NEW.completed_late = NEW.days_late > 0;
        END IF;

        RETURN NEW;
    END
    $$ LANGUAGE plpgsql;

    -- BEFORE row triggers run in name order: this one must run after tasks_status_id_change, which sets
    -- completed_at.
    CREATE OR REPLACE TRIGGER tasks_z_late_tracking
        BEFORE INSERT OR UPDATE OF status_id, completed_at, end_date, due_time, project_id
        ON tasks
        FOR EACH ROW
    EXECUTE FUNCTION task_late_tracking_trigger_fn();

    -- Backfill tasks that are already completed.
    UPDATE tasks t
    SET days_late      = task_days_late(t.completed_at, t.end_date, t.due_time, task_deadline_timezone(t.project_id)),
        completed_late = task_days_late(t.completed_at, t.end_date, t.due_time, task_deadline_timezone(t.project_id)) > 0
    WHERE t.completed_at IS NOT NULL
      AND t.days_late IS NULL;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    DROP TRIGGER IF EXISTS tasks_z_late_tracking ON tasks;
    DROP FUNCTION IF EXISTS task_late_tracking_trigger_fn();

    -- Previous behaviour of the status trigger (1766361600000_fix_task_completed_date_trigger).
    CREATE OR REPLACE FUNCTION task_status_change_trigger_fn() RETURNS TRIGGER AS
    $$
    DECLARE
    BEGIN
        IF EXISTS(SELECT 1
                  FROM sys_task_status_categories
                  WHERE id = (SELECT category_id FROM task_statuses WHERE id = NEW.status_id)
                    AND is_done IS TRUE)
        THEN
            NEW.completed_at = CURRENT_TIMESTAMP;
        ELSE
            NEW.completed_at = NULL;
        END IF;

        RETURN NEW;
    END
    $$ LANGUAGE plpgsql;

    DROP INDEX IF EXISTS idx_tasks_open_with_end_date;
    DROP INDEX IF EXISTS idx_tasks_completed_at_done;
    ALTER TABLE tasks DROP COLUMN IF EXISTS completed_late;
    ALTER TABLE tasks DROP COLUMN IF EXISTS days_late;
    DROP TABLE IF EXISTS task_deadline_notifications;
    DROP FUNCTION IF EXISTS task_days_late(TIMESTAMPTZ, TIMESTAMPTZ, TIME, TEXT);
    DROP FUNCTION IF EXISTS task_deadline_at(TIMESTAMPTZ, TIME, TEXT);
    DROP FUNCTION IF EXISTS task_deadline_timezone(UUID);
  `);
};
