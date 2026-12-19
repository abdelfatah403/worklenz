'use strict';

/**
 * Task reporters: the people who follow a task. Like assignees there can be several, and they must be
 * members of the project. A reporter is told when they are added, when the task's status changes and
 * when someone comments, and may open and comment on the task (assignee-task-scope.ts).
 *
 * Not to be confused with tasks.reporter_id, which is the person who CREATED the task.
 *
 * Leaving the project removes the person here too (project_members cascade). When a task moves to
 * another project the trigger keeps the reporters who are members there and drops the others, so every
 * way of moving a task is covered.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async pgm => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS task_reporters (
      task_id           UUID                     NOT NULL REFERENCES tasks ON DELETE CASCADE,
      team_member_id    UUID                     NOT NULL REFERENCES team_members ON DELETE CASCADE,
      project_member_id UUID                     NOT NULL REFERENCES project_members ON UPDATE CASCADE ON DELETE CASCADE,
      added_by          UUID                     REFERENCES users ON DELETE SET NULL,
      created_at        TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT task_reporters_pk PRIMARY KEY (task_id, team_member_id)
    );

    CREATE INDEX IF NOT EXISTS task_reporters_team_member_id_index ON task_reporters (team_member_id);
    CREATE INDEX IF NOT EXISTS task_reporters_project_member_id_index ON task_reporters (project_member_id);

    CREATE OR REPLACE FUNCTION sync_task_reporters_on_project_change() RETURNS trigger
      LANGUAGE plpgsql
    AS
    $fn$
    BEGIN
      UPDATE task_reporters tr
      SET project_member_id = pm.id
      FROM project_members pm
      WHERE tr.task_id = NEW.id
        AND pm.project_id = NEW.project_id
        AND pm.team_member_id = tr.team_member_id;

      DELETE FROM task_reporters tr
      WHERE tr.task_id = NEW.id
        AND NOT EXISTS(SELECT 1
                       FROM project_members pm
                       WHERE pm.id = tr.project_member_id
                         AND pm.project_id = NEW.project_id);
      RETURN NULL;
    END;
    $fn$;

    DROP TRIGGER IF EXISTS tasks_reporters_project_change ON tasks;
    CREATE TRIGGER tasks_reporters_project_change
      AFTER UPDATE OF project_id
      ON tasks
      FOR EACH ROW
      WHEN (OLD.project_id IS DISTINCT FROM NEW.project_id)
    EXECUTE FUNCTION sync_task_reporters_on_project_change();
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async pgm => {
  pgm.sql(`
    DROP TRIGGER IF EXISTS tasks_reporters_project_change ON tasks;
    DROP FUNCTION IF EXISTS sync_task_reporters_on_project_change();
    DROP TABLE IF EXISTS task_reporters;
  `);
};
