/**
 * The task statuses "In Progress" and "Doing" become "Working on it" in every project.
 *
 * 1. Data: every TASK status (task_statuses) whose name is "In Progress" or "Doing" in any spelling
 *    (case, spaces, hyphens and underscores are ignored: "In progress", "Inprogress", "in-progress",
 *    "IN_PROGRESS", "doing", " DOING ") is renamed to "Working on it". Its id, category, colour and sort order are kept, so tasks, history,
 *    recurring schedules, saved views and automations keep pointing at the same row.
 *
 *    When the project already has a status named "Working on it" in the SAME category, the two are merged
 *    instead: the tasks of "In Progress" / "Doing" move to the existing status (appended after its tasks, keeping
 *    their relative order), every reference to the old status id is repointed (all foreign keys to
 *    task_statuses, task_recurring_templates.status_id, the CFD snapshots, and status ids stored in JSON
 *    settings) and the then empty status is removed. A project
 *    with both "Doing" and "In Progress" ends up with one "Working on it": the first by sort order is
 *    renamed and the other is merged into it. The tasks are moved with the user
 *    triggers of "tasks" switched off for the duration of this migration's transaction, because nothing
 *    really happened to them: no start date is stamped, no status history entry, activity log or
 *    notification is produced and updated_at / completed_at are left alone.
 *
 *    A project whose only "Working on it" status belongs to ANOTHER category is left untouched (a notice
 *    is raised): merging would silently move its tasks between To do / Doing / Done.
 *
 *
 * 2. Templates: the same rename / merge for custom project templates (cpt_task_statuses, including the
 *    status names stored by recurring schedules), and the built-in project templates (pt_statuses), whose
 *    default doing status "Doing" also becomes "Working on it".
 *
 * 3. Defaults: every database function that creates the default doing-category status of a new project
 *    ("Doing", or "In Progress" for software projects) now creates "Working on it": create_project,
 *    complete_account_setup and the built-in template seed. The functions are patched in place (their
 *    current definition is read, the literal is replaced and the function is re-created), so whatever a
 *    later migration added to them is preserved. get_mapped_status_id() learns "working on it" as a
 *    synonym of in progress / doing, so moving or duplicating tasks between projects keeps mapping to it.
 *
 * Not touched: the PROJECT status "In Progress" (sys_project_statuses), project health, the status
 * category "Doing" (sys_task_status_categories) and phases named "In Progress" or "Doing".
 *
 * Idempotent: a second run finds nothing to rename, merge or patch.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql(`
    DO
    $$
    DECLARE
        _new_name CONSTANT TEXT := 'Working on it';
        _src            RECORD;
        _target_id      UUID;
        _other_category BOOLEAN;
        _offset         INTEGER;
        _fk             RECORD;
        _json           RECORD;
        _renamed        INTEGER := 0;
        _merged         INTEGER := 0;
        _skipped        INTEGER := 0;
        _triggers_off   BOOLEAN := FALSE;
    BEGIN
        FOR _src IN
            SELECT ts.id, ts.project_id, ts.category_id, ts.name
            FROM task_statuses ts
            WHERE REGEXP_REPLACE(LOWER(ts.name), '[[:space:]_-]+', '', 'g') IN ('inprogress', 'doing')
            ORDER BY ts.project_id, ts.sort_order, ts.name, ts.id
        LOOP
            -- An existing "Working on it" of the same category (possibly one renamed a moment ago).
            SELECT t.id
            FROM task_statuses t
            WHERE t.project_id = _src.project_id
              AND t.id <> _src.id
              AND t.category_id = _src.category_id
              AND LOWER(REGEXP_REPLACE(TRIM(t.name), '[[:space:]]+', ' ', 'g')) = LOWER(_new_name)
            ORDER BY t.sort_order, t.id
            LIMIT 1
            INTO _target_id;

            IF _target_id IS NULL
            THEN
                SELECT EXISTS(SELECT 1
                              FROM task_statuses t
                              WHERE t.project_id = _src.project_id
                                AND t.id <> _src.id
                                AND LOWER(REGEXP_REPLACE(TRIM(t.name), '[[:space:]]+', ' ', 'g')) = LOWER(_new_name))
                INTO _other_category;

                IF _other_category
                THEN
                    _skipped := _skipped + 1;
                    RAISE NOTICE 'Project %: status "%" kept, "Working on it" exists in another category', _src.project_id, _src.name;
                    CONTINUE;
                END IF;

                UPDATE task_statuses SET name = _new_name WHERE id = _src.id;
                _renamed := _renamed + 1;
                CONTINUE;
            END IF;

            -- Merge _src into _target_id.
            IF NOT _triggers_off
            THEN
                ALTER TABLE tasks DISABLE TRIGGER USER;
                _triggers_off := TRUE;
            END IF;

            SELECT COALESCE(MAX(status_sort_order), -1) + 1 FROM tasks WHERE status_id = _target_id INTO _offset;

            UPDATE tasks
            SET status_id         = _target_id,
                status_sort_order = COALESCE(status_sort_order, 0) + _offset
            WHERE status_id = _src.id;

            -- Daily flow snapshots are unique per (project, day, status): add the counts up.
            IF TO_REGCLASS('public.cfd_daily_snapshots') IS NOT NULL
            THEN
                INSERT INTO cfd_daily_snapshots (project_id, snapshot_date, status_id, issue_count)
                SELECT project_id, snapshot_date, _target_id, issue_count
                FROM cfd_daily_snapshots
                WHERE status_id = _src.id
                ON CONFLICT (project_id, snapshot_date, status_id)
                    DO UPDATE SET issue_count = cfd_daily_snapshots.issue_count + EXCLUDED.issue_count;

                DELETE FROM cfd_daily_snapshots WHERE status_id = _src.id;
            END IF;

            -- Every other column with a foreign key to task_statuses (status history, recurring schedules and
            -- whatever a later migration or an addon added).
            FOR _fk IN
                SELECT c.conrelid::REGCLASS AS table_name, a.attname AS column_name
                FROM pg_constraint c
                         JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
                WHERE c.contype = 'f'
                  AND c.confrelid = 'task_statuses'::REGCLASS
                  AND ARRAY_LENGTH(c.conkey, 1) = 1
                  AND c.conrelid NOT IN ('tasks'::REGCLASS, COALESCE(TO_REGCLASS('public.cfd_daily_snapshots'), 'tasks'::REGCLASS))
            LOOP
                EXECUTE FORMAT('UPDATE %s SET %I = $1 WHERE %I = $2', _fk.table_name, _fk.column_name, _fk.column_name)
                    USING _target_id, _src.id;
            END LOOP;

            -- References without a foreign key.
            IF TO_REGCLASS('public.task_recurring_templates') IS NOT NULL
            THEN
                UPDATE task_recurring_templates SET status_id = _target_id WHERE status_id = _src.id;
            END IF;

            -- Status ids stored inside JSON settings (saved view filters, GitHub transition rules, analytics filters).
            FOR _json IN
                SELECT cols.table_name, cols.column_name, cols.data_type
                FROM information_schema.columns cols
                WHERE cols.table_schema = 'public'
                  AND cols.data_type IN ('json', 'jsonb')
                  AND (cols.table_name, cols.column_name) IN (('project_saved_views', 'config'),
                                                              ('github_project_repositories', 'settings'),
                                                              ('analytics_dashboards', 'filters_json'),
                                                              ('analytics_dashboard_gadgets', 'config_json'),
                                                              ('analytics_report_templates', 'filters_json'),
                                                              ('user_home_preferences', 'preferences'))
            LOOP
                EXECUTE FORMAT('UPDATE %I SET %I = REPLACE(%I::TEXT, $1, $2)::%s WHERE %I::TEXT LIKE $3',
                               _json.table_name, _json.column_name, _json.column_name, _json.data_type, _json.column_name)
                    USING _src.id::TEXT, _target_id::TEXT, '%' || _src.id::TEXT || '%';
            END LOOP;

            DELETE FROM task_statuses WHERE id = _src.id;
            _merged := _merged + 1;
        END LOOP;

        IF _triggers_off
        THEN
            ALTER TABLE tasks ENABLE TRIGGER USER;
        END IF;

        RAISE NOTICE 'Task status "In Progress" / "Doing" -> "Working on it": % renamed, % merged, % kept', _renamed, _merged, _skipped;
    END
    $$;

    -- Custom project templates: same rename / merge (names are unique per template).
    DO
    $$
    DECLARE
        _new_name CONSTANT TEXT := 'Working on it';
        _src       RECORD;
        _target_id UUID;
    BEGIN
        IF TO_REGCLASS('public.cpt_task_statuses') IS NOT NULL
        THEN
            FOR _src IN
                SELECT s.id, s.template_id
                FROM cpt_task_statuses s
                WHERE REGEXP_REPLACE(LOWER(s.name), '[[:space:]_-]+', '', 'g') IN ('inprogress', 'doing')
                ORDER BY s.template_id, s.name, s.id
            LOOP
                SELECT t.id
                FROM cpt_task_statuses t
                WHERE t.template_id = _src.template_id
                  AND t.id <> _src.id
                  AND LOWER(REGEXP_REPLACE(TRIM(t.name), '[[:space:]]+', ' ', 'g')) = LOWER(_new_name)
                ORDER BY t.id
                LIMIT 1
                INTO _target_id;

                IF _target_id IS NULL
                THEN
                    UPDATE cpt_task_statuses SET name = _new_name WHERE id = _src.id;
                ELSE
                    UPDATE cpt_tasks SET status_id = _target_id WHERE status_id = _src.id;
                    DELETE FROM cpt_task_statuses WHERE id = _src.id;
                END IF;
            END LOOP;
        END IF;

        IF TO_REGCLASS('public.cpt_task_recurring_schedules') IS NOT NULL
        THEN
            UPDATE cpt_task_recurring_schedules
            SET target_status_name = _new_name
            WHERE REGEXP_REPLACE(LOWER(target_status_name), '[[:space:]_-]+', '', 'g') IN ('inprogress', 'doing');
        END IF;

        -- Built-in templates: their default doing status is called "Doing".
        IF TO_REGCLASS('public.pt_statuses') IS NOT NULL
        THEN
            FOR _src IN
                SELECT s.id, s.template_id
                FROM pt_statuses s
                WHERE REGEXP_REPLACE(LOWER(s.name), '[[:space:]_-]+', '', 'g') IN ('inprogress', 'doing')
                ORDER BY s.template_id, s.name, s.id
            LOOP
                SELECT t.id
                FROM pt_statuses t
                WHERE t.template_id = _src.template_id
                  AND t.id <> _src.id
                  AND LOWER(REGEXP_REPLACE(TRIM(t.name), '[[:space:]]+', ' ', 'g')) = LOWER(_new_name)
                ORDER BY t.id
                LIMIT 1
                INTO _target_id;

                IF _target_id IS NULL
                THEN
                    UPDATE pt_statuses SET name = _new_name WHERE id = _src.id;
                ELSE
                    UPDATE pt_tasks SET status_id = _target_id WHERE status_id = _src.id;
                    DELETE FROM pt_statuses WHERE id = _src.id;
                END IF;
            END LOOP;
        END IF;
    END
    $$;

    -- Defaults for new projects: patch the functions that insert the default doing status.
    DO
    $$
    DECLARE
        _fn      RECORD;
        _def     TEXT;
        _patched TEXT;
    BEGIN
        FOR _fn IN
            SELECT p.oid, p.proname
            FROM pg_proc p
            WHERE p.pronamespace = 'public'::REGNAMESPACE
              AND p.prokind = 'f'
              AND p.proname IN ('create_project', 'complete_account_setup', 'sys_insert_project_templates')
        LOOP
            _def := PG_GET_FUNCTIONDEF(_fn.oid);

            -- INSERT INTO task_statuses (...) VALUES ('Doing' | 'In Progress', _project_id, ...
            _patched := REGEXP_REPLACE(_def, 'VALUES \\(''(Doing|In Progress)'', _project_id',
                                       'VALUES (''Working on it'', _project_id', 'g');
            -- Template seed rows: ('<status id>', 'Doing', '<template id>', doing_category_id)
            _patched := REGEXP_REPLACE(_patched, '(\\(''[0-9a-f-]{36}'', )''Doing''(, ''[0-9a-f-]{36}'')',
                                       '\\1''Working on it''\\2', 'g');

            IF _patched IS DISTINCT FROM _def
            THEN
                EXECUTE _patched;
                RAISE NOTICE 'Default doing status is now "Working on it" in %()', _fn.proname;
            END IF;
        END LOOP;

        -- Status mapping between projects: "working on it" is a synonym of in progress / doing.
        FOR _fn IN
            SELECT p.oid, p.proname
            FROM pg_proc p
            WHERE p.pronamespace = 'public'::REGNAMESPACE
              AND p.prokind = 'f'
              AND p.proname = 'get_mapped_status_id'
        LOOP
            _def := PG_GET_FUNCTIONDEF(_fn.oid);
            CONTINUE WHEN _def LIKE '%working on it%';

            _patched := REGEXP_REPLACE(_def,
                                       '(WHEN ''(doing|in progress|in-progress|in_progress|working|active|started)'' THEN ARRAY\\[)',
                                       '\\1''working on it'', ', 'g');
            _patched := REGEXP_REPLACE(_patched, '(WHEN ''done'' THEN ARRAY\\[)',
                                       'WHEN ''working on it'' THEN ARRAY[''in progress'', ''in-progress'', ''in_progress'', ''working'', ''doing'', ''active'', ''started'']' ||
                                       E'\\n    ' || '\\1');

            IF _patched IS DISTINCT FROM _def
            THEN
                EXECUTE _patched;
            END IF;
        END LOOP;
    END
    $$;
  `);
};

/**
 * No-op on purpose: after the rename a status that was called "In Progress" or "Doing" cannot be told apart from one
 * a team named "Working on it" itself, and merged statuses cannot be split again. Renaming back by hand is
 * a plain UPDATE of task_statuses.name.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.down = async () => {};
