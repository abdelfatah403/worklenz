/**
 * Worklenz <-> TeamLogger task sync (services/teamlogger).
 *
 * teamlogger_project_links: which TeamLogger project mirrors each Worklenz project.
 * teamlogger_project_aliases: Worklenz project name -> existing TeamLogger project name, for projects the
 *   two systems name differently (seeded with the pairs VOOM HR already confirmed). Used only the first
 *   time a project is linked.
 * teamlogger_task_links: which TeamLogger task mirrors each Worklenz task, with the state both sides had at
 *   the last sync, so the sync can tell which side changed. No foreign key to tasks: a task deleted in
 *   Worklenz must still be found to cancel its TeamLogger copy.
 *
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  pgm.sql(`
    CREATE TABLE IF NOT EXISTS teamlogger_project_links (
      project_id    UUID PRIMARY KEY REFERENCES projects (id) ON DELETE CASCADE,
      tl_project_id TEXT NOT NULL UNIQUE,
      created_at    TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
    );

    CREATE TABLE IF NOT EXISTS teamlogger_project_aliases (
      worklenz_project_name   TEXT PRIMARY KEY,
      teamlogger_project_name TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS teamlogger_task_links (
      task_id        UUID PRIMARY KEY,
      project_id     UUID NOT NULL,
      tl_task_id     TEXT NOT NULL UNIQUE,
      tl_project_id  TEXT NOT NULL,
      last_name      TEXT,
      last_done      BOOLEAN DEFAULT FALSE NOT NULL,
      last_assignees TEXT DEFAULT '' NOT NULL,
      last_tl_status TEXT,
      updated_at     TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
    CREATE INDEX IF NOT EXISTS teamlogger_task_links_project_idx ON teamlogger_task_links (project_id);

    INSERT INTO teamlogger_project_aliases (worklenz_project_name, teamlogger_project_name) VALUES
      ('Amlak-Almahmal towers', 'almahmal-towers'),
      ('Hawi — Safa', 'Hawi Safa'),
      ('Madaya-views', 'Madaya-views'),
      ('Mountain view -one', 'Mountain View'),
      ('najma-palza', 'Najma_Plaza_Mall'),
      ('Nasel', 'Nasel 24'),
      ('Al Majdiah — Qarar Tower', 'Qarar Tower'),
      ('Amlak-siwar-alhezam', 'Siwar-alhizam'),
      ('The vie', 'The Vie'),
      ('Vert', 'vert')
    ON CONFLICT (worklenz_project_name) DO NOTHING;
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = async (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS teamlogger_task_links;
    DROP TABLE IF EXISTS teamlogger_project_aliases;
    DROP TABLE IF EXISTS teamlogger_project_links;
  `);
};
