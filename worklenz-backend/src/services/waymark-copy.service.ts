import { randomBytes, randomUUID } from "crypto";
import { PoolClient } from "pg";

/** A file to copy in storage after the database transaction commits. */
export interface IWaymarkFileJob {
  sourceKey: string;
  destinationKey: string;
}

/** A storage key of the source project, moved under the new project and the new id. */
function movedKey(key: string, sourceProjectId: string, targetProjectId: string, oldId: string, newId: string): string {
  return key.split(sourceProjectId).join(targetProjectId).split(oldId).join(newId);
}

/**
 * Copies the Waymark tab of a project into another one (used by "Copy project"): every board with
 * its node authors, the canvas, the images and files of the nodes and the copies of websites.
 * Everything gets new ids (and websites a new token); the files are queued in `fileJobs`.
 * Returns how many boards were copied.
 */
export async function copyWaymarkBoards(
  client: PoolClient,
  sourceProjectId: string,
  targetProjectId: string,
  userId: string,
  fileJobs: IWaymarkFileJob[]
): Promise<number> {
  const newMediaId = new Map<string, string>();

  const panoramas = await client.query(
    `SELECT id, mode, mime_types, names, storage_keys, size, created_by
       FROM waymark_panoramas WHERE project_id = $1`,
    [sourceProjectId]
  );
  for (const row of panoramas.rows) {
    const id = randomUUID();
    newMediaId.set(row.id, id);
    const keys = (row.storage_keys as string[]).map(key => movedKey(key, sourceProjectId, targetProjectId, row.id, id));
    (row.storage_keys as string[]).forEach((key, index) => fileJobs.push({ sourceKey: key, destinationKey: keys[index] }));
    await client.query(
      `INSERT INTO waymark_panoramas (id, project_id, mode, mime_types, names, storage_keys, size, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, targetProjectId, row.mode, row.mime_types, row.names, keys, row.size, row.created_by]
    );
  }

  const sites = await client.query(
    "SELECT id, entry, files, size, created_by FROM waymark_sites WHERE project_id = $1",
    [sourceProjectId]
  );
  for (const row of sites.rows) {
    const id = randomUUID();
    newMediaId.set(row.id, id);
    const files: Record<string, { key: string; size: number }> = {};
    for (const [filePath, file] of Object.entries(row.files as Record<string, { key: string; size: number }>)) {
      const key = movedKey(file.key, sourceProjectId, targetProjectId, row.id, id);
      fileJobs.push({ sourceKey: file.key, destinationKey: key });
      files[filePath] = { key, size: file.size };
    }
    await client.query(
      `INSERT INTO waymark_sites (id, project_id, token, entry, files, size, created_by)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
      [id, targetProjectId, randomBytes(24).toString("base64url"), row.entry, JSON.stringify(files), row.size, row.created_by]
    );
  }

  const newBoardId = new Map<string, string>();
  const boards = await client.query(
    "SELECT id, board, node_authors FROM waymark_boards WHERE project_id = $1 ORDER BY created_at, id",
    [sourceProjectId]
  );
  for (const row of boards.rows) {
    const id = randomUUID();
    newBoardId.set(row.id, id);
    const board = structuredClone(row.board) as { nodes: Array<Record<string, unknown>> };
    for (const node of board.nodes) {
      for (const field of ["panoramaId", "showcaseId"]) {
        const value = node[field];
        if (typeof value !== "string") continue;
        const replacement = newMediaId.get(value);
        if (replacement) node[field] = replacement;
        else delete node[field];
      }
    }
    await client.query(
      `INSERT INTO waymark_boards (id, project_id, board, node_authors, created_by, updated_by)
       VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $5)`,
      [id, targetProjectId, JSON.stringify(board), JSON.stringify(row.node_authors ?? {}), userId]
    );
  }

  const canvas = await client.query("SELECT layout FROM waymark_canvas WHERE project_id = $1", [sourceProjectId]);
  if (canvas.rows[0]) {
    let layout = JSON.stringify(canvas.rows[0].layout ?? {});
    for (const [oldId, id] of newBoardId) layout = layout.split(oldId).join(id);
    await client.query(
      "INSERT INTO waymark_canvas (project_id, layout) VALUES ($1, $2::jsonb) ON CONFLICT (project_id) DO NOTHING",
      [targetProjectId, layout]
    );
  }
  return boards.rowCount ?? 0;
}
