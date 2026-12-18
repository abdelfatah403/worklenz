import dotenv from "dotenv";
import { Pool } from "pg";
import { listPreviewUsers } from "../services/client-portal-v2/preview.service";
import { subjectProjectsSql } from "../services/client-portal-v2/scope";

dotenv.config();

const hasDatabase = Boolean(process.env.DB_HOST && process.env.DB_NAME && process.env.DB_USER);
const integration = hasDatabase ? describe : describe.skip;

/**
 * listPreviewUsers binds only the team id. subjectProjectsSql must keep the caller's
 * expressions (u.id, u.client_id, $1); hardcoding $2 and $3 makes PostgreSQL reject the query.
 */
integration("preview user query against PostgreSQL", () => {
  let pool: Pool;

  beforeAll(() => {
    pool = new Pool({
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT),
    });
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("accepts the preview-user query when only the team id is supplied", async () => {
    const result = await listPreviewUsers(
      { query: (text, params) => pool.query(text, params) },
      "00000000-0000-0000-0000-000000000000"
    );

    expect(result.users).toEqual([]);
    expect(result.has_client_users).toBe(false);
  });

  it("hides a project from the subject query only while archived_for_team is set", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // Its own client, portal-on project and Client Admin, created inside this transaction and rolled
      // back, so the test needs no particular data and never touches existing rows.
      const team = await client.query(`SELECT id, user_id FROM teams ORDER BY created_at LIMIT 1`);
      expect(team.rows[0]).toBeTruthy();
      const { id: teamId, user_id: ownerId } = team.rows[0];
      const suffix = Math.random().toString(36).slice(2, 8).toUpperCase();
      const clientRow = await client.query(
        `INSERT INTO clients (name, team_id) VALUES ($1, $2) RETURNING id`,
        [`Preview SQL test ${suffix}`, teamId]
      );
      const projectRow = await client.query(
        `INSERT INTO projects (name, key, team_id, owner_id, client_id, status_id)
         VALUES ($1, $2, $3, $4, $5, (SELECT id FROM sys_project_statuses ORDER BY sort_order LIMIT 1))
         RETURNING id`,
        [`Preview SQL test ${suffix}`, `PS${suffix}`, teamId, ownerId, clientRow.rows[0].id]
      );
      await client.query(
        `INSERT INTO project_client_settings (project_id, team_id, portal_enabled) VALUES ($1, $2, TRUE)`,
        [projectRow.rows[0].id, teamId]
      );
      const contact = await client.query(
        `INSERT INTO client_contacts (team_id, client_id, name, email, role) VALUES ($1, $2, 'Admin', $3, 'admin') RETURNING id`,
        [teamId, clientRow.rows[0].id, `preview-sql-${suffix.toLowerCase()}@example.test`]
      );
      const row = { id: projectRow.rows[0].id, client_id: clientRow.rows[0].id, team_id: teamId, contact_id: contact.rows[0].id };

      const visible = subjectProjectsSql("$1", "$2", "$3");
      const params = [row.contact_id, row.client_id, row.team_id, row.id];
      await client.query(`UPDATE projects SET archived_for_team = FALSE WHERE id = $1`, [row.id]);
      const open = await client.query(`SELECT id FROM (${visible}) s WHERE s.id = $4`, params);
      await client.query(`UPDATE projects SET archived_for_team = TRUE WHERE id = $1`, [row.id]);
      const closed = await client.query(`SELECT id FROM (${visible}) s WHERE s.id = $4`, params);

      expect(open.rows.map(item => item.id)).toContain(row.id);
      expect(closed.rows).toEqual([]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});
