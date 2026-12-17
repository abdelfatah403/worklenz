import db from "../config/db";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import HandleExceptions from "../decorators/handle-exceptions";
import WorklenzControllerBase from "./worklenz-controller-base";
import {
  IWaymarkRecord,
  WAYMARK_ID_RE,
  nextNodeAuthors,
  readWaymarkBoard,
  toRecord,
  toSummary,
  waymarkGraph,
} from "../shared/waymark/waymark-board";

const BOARD_COLUMNS = "id, revision, updated_at, board, node_authors";
const MAX_BOARDS_PER_PROJECT = 200;

const fail = (res: IWorkLenzResponse, status: number, message: string) =>
  res.status(status).send(new ServerResponse(false, null, message));

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Reads a board from the request; the app's own rules decide what is valid. */
function parseBoard(value: unknown): { board: ReturnType<typeof readWaymarkBoard> } | { error: string } {
  try {
    return { board: readWaymarkBoard(value) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Invalid board." };
  }
}

function sameBoard(next: ReturnType<typeof readWaymarkBoard>, stored: unknown): boolean {
  try {
    return JSON.stringify(next) === JSON.stringify(readWaymarkBoard(stored));
  } catch {
    return false;
  }
}

async function listRecords(projectId: string): Promise<IWaymarkRecord[]> {
  const result = await db.query(
    `SELECT ${BOARD_COLUMNS} FROM waymark_boards WHERE project_id = $1 ORDER BY created_at, id`,
    [projectId]
  );
  return result.rows.map(toRecord);
}

/**
 * Waymark boards of one project. The router has already checked project access and the Waymark
 * access list. The shapes follow the Waymark app (records with `revision`), wrapped in the usual
 * ServerResponse.
 */
export default class ProjectWaymarkController extends WorklenzControllerBase {
  @HandleExceptions()
  public static async list(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const records = await listRecords(req.params.projectId);
    return res.status(200).send(new ServerResponse(true, { projects: records.map(toSummary) }));
  }

  @HandleExceptions()
  public static async get(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { projectId, boardId } = req.params;
    if (!WAYMARK_ID_RE.test(boardId)) return fail(res, 404, "Page not found.");
    const result = await db.query(
      `SELECT ${BOARD_COLUMNS} FROM waymark_boards WHERE id = $1 AND project_id = $2`,
      [boardId, projectId]
    );
    if (!result.rows[0]) return fail(res, 404, "Project not found. List projects to find its ID.");
    return res.status(200).send(new ServerResponse(true, toRecord(result.rows[0])));
  }

  @HandleExceptions()
  public static async create(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { projectId } = req.params;
    const body: unknown = req.body;
    if (!isObject(body)) return fail(res, 400, "Expected a JSON object.");
    const id = typeof body.id === "string" ? body.id : null;
    if (id !== null && !WAYMARK_ID_RE.test(id)) return fail(res, 400, "Invalid project ID.");
    const parsed = parseBoard(body.board);
    if ("error" in parsed) return fail(res, 400, parsed.error);

    const count = await db.query("SELECT COUNT(*)::int AS total FROM waymark_boards WHERE project_id = $1", [projectId]);
    if ((count.rows[0]?.total ?? 0) >= MAX_BOARDS_PER_PROJECT) {
      return fail(res, 400, "This project has reached the limit of Waymark boards.");
    }

    const newId = id ?? (await db.query("SELECT uuid_generate_v4() AS id")).rows[0].id;
    // The same id sent twice (a retry) answers with the existing board; an id of another project is refused.
    const inserted = await db.query(
      `INSERT INTO waymark_boards (id, project_id, board, node_authors, created_by, updated_by)
       VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $5)
       ON CONFLICT (id) DO NOTHING
       RETURNING ${BOARD_COLUMNS}`,
      [
        newId,
        projectId,
        JSON.stringify(parsed.board),
        JSON.stringify(nextNodeAuthors(null, parsed.board, {}, req.user?.name ?? null)),
        req.user?.id,
      ]
    );
    if (inserted.rows[0]) return res.status(201).send(new ServerResponse(true, toRecord(inserted.rows[0])));

    const existing = await db.query(
      `SELECT ${BOARD_COLUMNS} FROM waymark_boards WHERE id = $1 AND project_id = $2`,
      [newId, projectId]
    );
    if (!existing.rows[0]) return fail(res, 409, "This project ID is already in use.");
    return res.status(200).send(new ServerResponse(true, toRecord(existing.rows[0])));
  }

  @HandleExceptions()
  public static async save(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { projectId, boardId } = req.params;
    if (!WAYMARK_ID_RE.test(boardId)) return fail(res, 404, "Page not found.");
    const body: unknown = req.body;
    if (!isObject(body)) return fail(res, 400, "Expected a JSON object.");
    const parsed = parseBoard(body.board);
    if ("error" in parsed) return fail(res, 400, parsed.error);

    const current = await db.query(
      `SELECT ${BOARD_COLUMNS} FROM waymark_boards WHERE id = $1 AND project_id = $2`,
      [boardId, projectId]
    );
    const row = current.rows[0];
    if (!row) return fail(res, 404, "Project not found. List projects to find its ID.");
    // Saving what is already stored changes nothing, whatever revision the caller holds.
    // (The stored JSONB does not keep key order, so both sides go through the app's reader first.)
    if (sameBoard(parsed.board, row.board)) {
      return res.status(200).send(new ServerResponse(true, toRecord(row)));
    }
    if (!Number.isSafeInteger(body.revision) || body.revision !== row.revision) {
      return fail(res, 409, "This project has a newer revision.");
    }

    // The revision is checked again inside the UPDATE, so two saves at once cannot both win.
    const updated = await db.query(
      `UPDATE waymark_boards
          SET board = $1::jsonb, node_authors = $6::jsonb, revision = revision + 1, updated_by = $2,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $3 AND project_id = $4 AND revision = $5
        RETURNING ${BOARD_COLUMNS}`,
      [
        JSON.stringify(parsed.board),
        req.user?.id,
        boardId,
        projectId,
        row.revision,
        JSON.stringify(nextNodeAuthors(row.board, parsed.board, row.node_authors ?? {}, req.user?.name ?? null)),
      ]
    );
    if (!updated.rows[0]) return fail(res, 409, "This project has a newer revision.");
    return res.status(200).send(new ServerResponse(true, toRecord(updated.rows[0])));
  }

  @HandleExceptions()
  public static async remove(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { projectId, boardId } = req.params;
    if (!WAYMARK_ID_RE.test(boardId)) return fail(res, 404, "Page not found.");
    const body: unknown = req.body;
    const revision = isObject(body) ? body.revision : undefined;
    if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1) {
      return fail(res, 400, "Confirm the current project revision before deleting.");
    }
    const deleted = await db.query(
      "DELETE FROM waymark_boards WHERE id = $1 AND project_id = $2 AND revision = $3 RETURNING id",
      [boardId, projectId, revision]
    );
    if (deleted.rows[0]) return res.status(200).send(new ServerResponse(true, { deleted: true }));

    const exists = await db.query("SELECT 1 FROM waymark_boards WHERE id = $1 AND project_id = $2", [boardId, projectId]);
    if (exists.rowCount) return fail(res, 409, "The project changed. Open the confirmation again to review it.");
    return res.status(200).send(new ServerResponse(true, { deleted: true }));
  }

  @HandleExceptions()
  public static async search(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const query = String(req.query.query ?? "").slice(0, 180);
    const exclude = typeof req.query.exclude === "string" ? req.query.exclude : "";
    const filter = typeof req.query.filter === "string" ? req.query.filter : "all";
    const outcome = typeof req.query.outcome === "string" ? req.query.outcome : "all";
    if (filter !== "all" && filter !== "active" && !Object.hasOwn(waymarkGraph.statuses, filter)) {
      return fail(res, 400, "Unknown node status.");
    }
    if (outcome !== "all" && outcome !== "evaluated" && !Object.hasOwn(waymarkGraph.outcomes, outcome)) {
      return fail(res, 400, "Unknown research outcome.");
    }
    const records = (await listRecords(req.params.projectId)).filter(record => record.id !== exclude);
    return res.status(200).send(new ServerResponse(true, waymarkGraph.searchResults(records, query, filter, outcome)));
  }

  /** The project's canvas: how its boards are laid out. Read and patched like the app's own file. */
  @HandleExceptions()
  public static async canvas(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { projectId } = req.params;
    const client = await db.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "INSERT INTO waymark_canvas (project_id) VALUES ($1) ON CONFLICT (project_id) DO NOTHING",
        [projectId]
      );
      const locked = await client.query(
        "SELECT revision, layout FROM waymark_canvas WHERE project_id = $1 FOR UPDATE",
        [projectId]
      );
      const stored = locked.rows[0] as { revision: number; layout: Record<string, unknown> };
      const layout = { revision: stored.revision, nodes: [], edges: [], ...stored.layout };
      layout.revision = stored.revision;

      const catalog = (await listRecords(projectId)).map(toSummary);
      const current = waymarkGraph.portfolioRecord(catalog, layout);
      if (req.method !== "PATCH") {
        await client.query("COMMIT");
        return res.status(200).send(new ServerResponse(true, current));
      }

      let updated: Record<string, unknown>;
      try {
        updated = waymarkGraph.patchPortfolio(current, req.body);
      } catch (error) {
        await client.query("ROLLBACK");
        return fail(res, 400, error instanceof Error ? error.message : "Invalid canvas change.");
      }
      if (updated.revision !== layout.revision) {
        await client.query(
          "UPDATE waymark_canvas SET revision = $1, layout = $2::jsonb, updated_at = CURRENT_TIMESTAMP WHERE project_id = $3",
          [updated.revision, JSON.stringify(updated), projectId]
        );
      }
      await client.query("COMMIT");
      return res.status(200).send(new ServerResponse(true, waymarkGraph.portfolioRecord(catalog, updated)));
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
