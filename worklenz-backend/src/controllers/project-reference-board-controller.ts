import { randomUUID } from "crypto";
import fs from "fs/promises";
import path from "path";
import { pipeline } from "stream/promises";

import db from "../config/db";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import HandleExceptions from "../decorators/handle-exceptions";
import WorklenzControllerBase from "./worklenz-controller-base";
import {
  deleteObject,
  getObjectBuffer,
  getObjectSize,
  getObjectStream,
  getRootDir,
  uploadBuffer,
  uploadFile,
} from "../shared/storage";
import { getProjectAccessForRequest } from "../shared/project-access";
import { log_error } from "../shared/utils";
import { broadcastReferenceBoardChange } from "../socket.io/reference-board-broadcast";
import {
  attachmentContentDisposition,
  referenceBoardZipFileName,
  referencedFileIds,
  streamReferenceBoardZip,
} from "../services/reference-board/reference-board-export.service";

const ITEM_TYPES = new Set(["image", "video", "text", "note", "shape", "frame", "line", "draw", "layout"]);
const MAX_ITEMS_PER_REQUEST = 1000;
const MAX_ITEM_DATA_BYTES = 256 * 1024;
const MAX_COMMENT_LENGTH = 5000;
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const IMAGE_TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

export const VIDEO_TYPES: Record<string, string> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

/** Largest video the reference board accepts (enforced by the router while the upload streams to disk). */
export const MAX_REFERENCE_VIDEO_BYTES = 3 * 1024 * 1024 * 1024;

// ISO media files (`ftyp`) that are pictures or audio only, not video.
const NON_VIDEO_BRANDS = new Set(["M4A ", "M4B ", "M4P ", "heic", "heix", "hevc", "mif1", "msf1", "avif", "avis", "crx "]);

export interface IItemInput {
  id?: string;
  type?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  z_index?: number;
  data?: Record<string, unknown>;
}

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Detects the real image type from the file's first bytes (never trust the client mime). */
export function sniffImageType(buffer: Buffer): string | null {
  if (buffer.length < 12) return null;
  if (buffer[0] === 0x89 && buffer.toString("latin1", 1, 4) === "PNG") return "image/png";
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.toString("latin1", 0, 4) === "GIF8") return "image/gif";
  if (buffer.toString("latin1", 0, 4) === "RIFF" && buffer.toString("latin1", 8, 12) === "WEBP") {
    return "image/webp";
  }
  return null;
}

/**
 * Detects the real video container from the file's first bytes (never trust the client mime).
 * MP4 and QuickTime share the ISO `ftyp` box; WebM is an EBML file whose doctype is "webm".
 */
export function sniffVideoType(header: Buffer): string | null {
  if (header.length < 12) return null;
  if (header.toString("latin1", 4, 8) === "ftyp") {
    const brand = header.toString("latin1", 8, 12);
    if (NON_VIDEO_BRANDS.has(brand)) return null;
    return brand === "qt  " ? "video/quicktime" : "video/mp4";
  }
  if (header[0] === 0x1a && header[1] === 0x45 && header[2] === 0xdf && header[3] === 0xa3) {
    return header.toString("latin1", 4, 64).includes("webm") ? "video/webm" : null;
  }
  return null;
}

/**
 * Reads a single-range `Range` header for a resource of `size` bytes.
 * Returns the inclusive byte range, "unsatisfiable" (answer 416), or null when
 * there is no usable range and the whole resource should be sent.
 */
export function parseRangeHeader(
  header: unknown,
  size: number
): { start: number; end: number } | "unsatisfiable" | null {
  if (typeof header !== "string") return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return null;

  if (!match[1]) {
    // Suffix range: the last N bytes.
    const length = Number(match[2]);
    if (!length || !size) return "unsatisfiable";
    return { start: Math.max(0, size - length), end: size - 1 };
  }

  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (!Number.isSafeInteger(start) || start >= size || end < start) return "unsatisfiable";
  return { start, end };
}

/**
 * Validates one item payload. `partial` is used for updates, where every
 * field except `id` is optional. Returns null when the payload is invalid.
 */
function normalizeItem(input: unknown, partial: boolean): IItemInput | null {
  if (!isPlainObject(input)) return null;
  const item: IItemInput = {};

  if (input.id !== undefined) {
    if (typeof input.id !== "string" || !UUID_RE.test(input.id)) return null;
    item.id = input.id;
  } else if (partial) {
    return null;
  }

  if (!partial) {
    if (typeof input.type !== "string" || !ITEM_TYPES.has(input.type)) return null;
    item.type = input.type;
  }

  for (const key of ["x", "y", "width", "height"] as const) {
    const value = input[key];
    if (value === undefined) {
      if (!partial) item[key] = 0;
      continue;
    }
    if (!isFiniteNumber(value)) return null;
    item[key] = value;
  }

  if (input.z_index !== undefined) {
    if (!isFiniteNumber(input.z_index)) return null;
    item.z_index = Math.round(input.z_index);
  } else if (!partial) {
    item.z_index = 0;
  }

  if (input.data !== undefined) {
    if (!isPlainObject(input.data)) return null;
    if (Buffer.byteLength(JSON.stringify(input.data)) > MAX_ITEM_DATA_BYTES) return null;
    item.data = input.data;
  } else if (!partial) {
    item.data = {};
  }

  return item;
}

export function readItems(body: unknown, partial: boolean): IItemInput[] | null {
  const raw = isPlainObject(body) ? body.items : null;
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_ITEMS_PER_REQUEST) return null;
  const items: IItemInput[] = [];
  for (const entry of raw) {
    const item = normalizeItem(entry, partial);
    if (!item) return null;
    items.push(item);
  }
  return items;
}

const ITEM_COLUMNS = `id, type, x, y, width, height, z_index, data, created_by, created_at, updated_at`;

/** The item columns read from `alias` (the items table or a CTE), plus who added each item from `users u`. */
const uploaderColumns = (alias: string) => `
  ${ITEM_COLUMNS.split(", ").map(column => `${alias}.${column}`).join(", ")},
  u.name AS created_by_name, u.avatar_url AS created_by_avatar
`;

/**
 * The board's items from bottom to top, as the board shows them and as an export lists them, each with
 * the name and avatar of the user who added it (both null when that user no longer exists). One join
 * reads them for all items at once. The export reads the same rows; its `board.json` leaves these out.
 */
const selectItems = (projectId: string) =>
  db.query(
    `SELECT ${uploaderColumns("i")}
     FROM project_reference_items i
     LEFT JOIN users u ON u.id = i.created_by
     WHERE i.project_id = $1 ORDER BY i.z_index, i.created_at`,
    [projectId]
  );

const COMMENT_SELECT = `
  SELECT c.id, c.parent_id, c.x, c.y, c.body, c.is_resolved, c.created_by,
         c.created_at, c.updated_at,
         COALESCE(u.name, '') AS author_name, u.avatar_url AS author_avatar
  FROM project_reference_comments c
  LEFT JOIN users u ON u.id = c.created_by
`;

/**
 * Deletes stored files (images, videos and video posters) no board item uses any more. Runs when a board is
 * opened rather than when an item is deleted, so a delete can still be undone.
 * Fresh uploads are skipped: their item may not have been saved yet.
 */
async function purgeUnusedImages(projectId: string): Promise<void> {
  try {
    const orphans = await db.query(
      `DELETE FROM project_reference_images img
       WHERE img.project_id = $1
         AND img.created_at < NOW() - INTERVAL '1 hour'
         AND NOT EXISTS (
           SELECT 1 FROM project_reference_items i
           WHERE i.project_id = $1
             AND (
               img.id::text IN (i.data->>'image_id', i.data->>'video_id', i.data->>'poster_id')
               -- Pictures held by the slots of a layout item.
               OR EXISTS (
                 SELECT 1
                 FROM jsonb_array_elements(
                   CASE WHEN jsonb_typeof(i.data->'layout'->'slots') = 'array'
                        THEN i.data->'layout'->'slots' ELSE '[]'::jsonb END
                 ) AS slot
                 WHERE slot->>'image_id' = img.id::text
               )
             )
         )
       RETURNING storage_key`,
      [projectId]
    );
    for (const row of orphans.rows) void deleteObject(row.storage_key);
  } catch (error) {
    log_error(error);
  }
}

/**
 * Per-project reference board (the project's "Reference" tab).
 * Access is enforced by the router (non-guest project access).
 */
export default class ProjectReferenceBoardController extends WorklenzControllerBase {
  @HandleExceptions()
  public static async get(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { projectId } = req.params;

    void purgeUnusedImages(projectId);

    const [items, comments] = await Promise.all([
      selectItems(projectId),
      db.query(`${COMMENT_SELECT} WHERE c.project_id = $1 ORDER BY c.created_at`, [projectId]),
    ]);

    return res.status(200).send(new ServerResponse(true, { items: items.rows, comments: comments.rows }));
  }

  /**
   * Downloads the whole board as one ZIP: `board.json` and every image, video and poster its items
   * use, in the format the board's Import reads. The ZIP is written to the response as a stream, one
   * stored file at a time, so a board with videos of several gigabytes never has to fit in memory.
   */
  @HandleExceptions()
  public static async exportArchive(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse | void> {
    const { projectId } = req.params;

    const project = await db.query("SELECT name FROM projects WHERE id = $1", [projectId]);
    if (!project.rowCount) {
      return res.status(404).send(new ServerResponse(false, null, "Project not found"));
    }

    const items = await selectItems(projectId);
    // Only this project's files: a file id that belongs to another project is not found here.
    const fileIds = referencedFileIds(items.rows);
    const files = fileIds.length
      ? await db.query(
          `SELECT id, storage_key, mime_type FROM project_reference_images
           WHERE project_id = $1 AND id = ANY($2::uuid[])`,
          [projectId, fileIds]
        )
      : { rows: [] };

    // No Content-Length: the size is not known before the last file has been read.
    res.setHeader("Content-Type", "application/zip");
    res.setHeader(
      "Content-Disposition",
      attachmentContentDisposition(referenceBoardZipFileName(project.rows[0].name))
    );
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    // Ask a reverse proxy (nginx) to pass the stream on instead of collecting it first.
    res.setHeader("X-Accel-Buffering", "no");
    res.status(200);

    // A HEAD request gets the headers only: nothing is read from storage for it.
    if (req.method === "HEAD") {
      res.end();
      return;
    }

    try {
      await streamReferenceBoardZip(res, items.rows, files.rows, {
        getSize: getObjectSize,
        openStream: key => getObjectStream(key),
      });
    } catch (error) {
      // The download has started: cut it, so the browser reports a failed download instead of
      // keeping a ZIP that looks complete but is not.
      log_error(error);
      if (!res.destroyed) res.destroy();
    }
  }

  @HandleExceptions()
  public static async createItems(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { projectId } = req.params;
    const items = readItems(req.body, false);
    if (!items) return res.status(400).send(new ServerResponse(false, null, "Invalid items"));

    const rows = items.map(item => ({ ...item, id: item.id ?? randomUUID() }));

    const q = `
      WITH inserted AS (
        INSERT INTO project_reference_items
          (id, project_id, type, x, y, width, height, z_index, data, created_by, updated_by)
        SELECT v.id, $2, v.type, v.x, v.y, v.width, v.height, v.z_index, v.data, $3, $3
        FROM jsonb_to_recordset($1::jsonb)
          AS v(id UUID, type TEXT, x FLOAT8, y FLOAT8, width FLOAT8, height FLOAT8, z_index INT, data JSONB)
        ON CONFLICT (id) DO NOTHING
        RETURNING ${ITEM_COLUMNS}
      )
      SELECT ${uploaderColumns("ins")}
      FROM inserted ins
      LEFT JOIN users u ON u.id = ins.created_by
    `;
    const result = await db.query(q, [JSON.stringify(rows), projectId, req.user?.id]);

    // The others on the board get the saved rows (with who added them); an image or video item
    // arrives here once its file is uploaded, so it shows for them without a refresh.
    if (result.rows.length) {
      broadcastReferenceBoardChange(req, projectId, { type: "items_created", items: result.rows });
    }

    return res.status(200).send(new ServerResponse(true, result.rows));
  }

  @HandleExceptions()
  public static async updateItems(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { projectId } = req.params;
    const items = readItems(req.body, true);
    if (!items) return res.status(400).send(new ServerResponse(false, null, "Invalid items"));

    const q = `
      WITH updated AS (
        UPDATE project_reference_items i
        SET x = COALESCE(v.x, i.x),
            y = COALESCE(v.y, i.y),
            width = COALESCE(v.width, i.width),
            height = COALESCE(v.height, i.height),
            z_index = COALESCE(v.z_index, i.z_index),
            data = COALESCE(v.data, i.data),
            updated_by = $3,
            updated_at = NOW()
        FROM jsonb_to_recordset($1::jsonb)
          AS v(id UUID, x FLOAT8, y FLOAT8, width FLOAT8, height FLOAT8, z_index INT, data JSONB)
        WHERE i.id = v.id AND i.project_id = $2
        RETURNING ${ITEM_COLUMNS.split(", ").map(column => `i.${column}`).join(", ")}
      )
      SELECT ${uploaderColumns("upd")}
      FROM updated upd
      LEFT JOIN users u ON u.id = upd.created_by
    `;
    const result = await db.query(q, [JSON.stringify(items), projectId, req.user?.id]);

    // The whole saved rows, so the others show exactly what the database holds now.
    if (result.rows.length) {
      broadcastReferenceBoardChange(req, projectId, { type: "items_updated", items: result.rows });
    }

    return res.status(200).send(new ServerResponse(true, { updated: result.rowCount ?? 0 }));
  }

  @HandleExceptions()
  public static async deleteItems(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { projectId } = req.params;
    const ids: unknown = req.body?.ids;

    if (
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length > MAX_ITEMS_PER_REQUEST ||
      !ids.every(id => typeof id === "string" && UUID_RE.test(id))
    ) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid ids"));
    }

    const result = await db.query(
      `DELETE FROM project_reference_items
       WHERE project_id = $1 AND id = ANY($2::uuid[])
       RETURNING id`,
      [projectId, ids]
    );

    if (result.rows.length) {
      broadcastReferenceBoardChange(req, projectId, {
        type: "items_deleted",
        ids: result.rows.map((row: { id: string }) => row.id),
      });
    }

    return res.status(200).send(new ServerResponse(true, { deleted: result.rowCount ?? 0 }));
  }

  @HandleExceptions()
  public static async uploadImage(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { projectId } = req.params;
    const file = req.file;

    if (!file?.buffer?.length) {
      return res.status(400).send(new ServerResponse(false, null, "Image file is required"));
    }

    const mimeType = sniffImageType(file.buffer);
    if (!mimeType) {
      return res.status(400).send(new ServerResponse(false, null, "Only PNG, JPG, WEBP or GIF images are allowed"));
    }

    const project = await db.query("SELECT team_id FROM projects WHERE id = $1", [projectId]);
    if (!project.rowCount) {
      return res.status(404).send(new ServerResponse(false, null, "Project not found"));
    }
    const teamId: string = project.rows[0].team_id;

    const imageId = randomUUID();
    const storageKey = path
      .join(getRootDir(), teamId, "projects", projectId, "reference", `${imageId}.${IMAGE_TYPES[mimeType]}`)
      .replace(/\\/g, "/");

    const uploaded = await uploadBuffer(file.buffer, mimeType, storageKey);
    if (!uploaded) {
      return res.status(500).send(new ServerResponse(false, null, "Image upload failed"));
    }

    try {
      await db.query(
        `INSERT INTO project_reference_images (id, project_id, team_id, storage_key, mime_type, size, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [imageId, projectId, teamId, storageKey, mimeType, file.size, req.user?.id]
      );
    } catch (error) {
      void deleteObject(storageKey);
      throw error;
    }

    return res.status(200).send(new ServerResponse(true, { id: imageId }));
  }

  @HandleExceptions()
  public static async getImage(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse | void> {
    const { projectId, imageId } = req.params;
    if (!UUID_RE.test(imageId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid image id"));
    }

    const result = await db.query(
      `SELECT storage_key, mime_type FROM project_reference_images WHERE id = $1 AND project_id = $2`,
      [imageId, projectId]
    );
    if (!result.rowCount) {
      return res.status(404).send(new ServerResponse(false, null, "Image not found"));
    }

    const { storage_key: storageKey, mime_type: mimeType } = result.rows[0];
    const buffer = await getObjectBuffer(storageKey);
    if (!buffer) {
      return res.status(404).send(new ServerResponse(false, null, "Image not found"));
    }

    res.setHeader("Content-Type", IMAGE_TYPES[mimeType] ? mimeType : "application/octet-stream");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, max-age=604800, immutable");
    res.status(200).end(buffer);
  }

  /**
   * Stores a video for the board. The router streams the upload to a temporary
   * file (never into memory); it is checked, moved to storage and then removed.
   */
  @HandleExceptions()
  public static async uploadVideo(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { projectId } = req.params;
    const file = req.file;

    if (!file?.path || !file.size) {
      if (file?.path) await fs.unlink(file.path).catch(() => undefined);
      return res.status(400).send(new ServerResponse(false, null, "Video file is required"));
    }

    try {
      if (file.size > MAX_REFERENCE_VIDEO_BYTES) {
        return res.status(400).send(new ServerResponse(false, null, "Max video size is 3 GB."));
      }

      const handle = await fs.open(file.path, "r");
      let header: Buffer;
      try {
        const { buffer, bytesRead } = await handle.read(Buffer.alloc(64), 0, 64, 0);
        header = buffer.subarray(0, bytesRead);
      } finally {
        await handle.close();
      }

      const mimeType = sniffVideoType(header);
      if (!mimeType) {
        return res.status(400).send(new ServerResponse(false, null, "Only MP4, WEBM or MOV videos are allowed"));
      }

      const project = await db.query("SELECT team_id FROM projects WHERE id = $1", [projectId]);
      if (!project.rowCount) {
        return res.status(404).send(new ServerResponse(false, null, "Project not found"));
      }
      const teamId: string = project.rows[0].team_id;

      const videoId = randomUUID();
      const storageKey = path
        .join(getRootDir(), teamId, "projects", projectId, "reference", `${videoId}.${VIDEO_TYPES[mimeType]}`)
        .replace(/\\/g, "/");

      const uploaded = await uploadFile(file.path, mimeType, storageKey, file.size);
      if (!uploaded) {
        return res.status(500).send(new ServerResponse(false, null, "Video upload failed"));
      }

      try {
        await db.query(
          `INSERT INTO project_reference_images (id, project_id, team_id, storage_key, mime_type, size, uploaded_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [videoId, projectId, teamId, storageKey, mimeType, file.size, req.user?.id]
        );
      } catch (error) {
        void deleteObject(storageKey);
        throw error;
      }

      return res.status(200).send(new ServerResponse(true, { id: videoId, mime_type: mimeType }));
    } finally {
      await fs.unlink(file.path).catch(() => undefined);
    }
  }

  /** Streams a board video, honouring `Range` so the player can seek. */
  @HandleExceptions()
  public static async getVideo(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse | void> {
    const { projectId, videoId } = req.params;
    if (!UUID_RE.test(videoId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid video id"));
    }

    const result = await db.query(
      `SELECT storage_key, mime_type, size FROM project_reference_images WHERE id = $1 AND project_id = $2`,
      [videoId, projectId]
    );
    const row = result.rows[0];
    if (!row || !VIDEO_TYPES[row.mime_type]) {
      return res.status(404).send(new ServerResponse(false, null, "Video not found"));
    }

    const storageKey: string = row.storage_key;
    let size = Number(row.size);
    if (!Number.isSafeInteger(size) || size <= 0) size = (await getObjectSize(storageKey)) ?? 0;
    if (size <= 0) {
      return res.status(404).send(new ServerResponse(false, null, "Video not found"));
    }

    res.setHeader("Accept-Ranges", "bytes");
    const range = parseRangeHeader(req.headers.range, size);
    if (range === "unsatisfiable") {
      res.setHeader("Content-Range", `bytes */${size}`);
      return res.status(416).send(new ServerResponse(false, null, "Requested range not satisfiable"));
    }

    const stream = await getObjectStream(storageKey, range ?? undefined);
    if (!stream) {
      return res.status(404).send(new ServerResponse(false, null, "Video not found"));
    }

    res.setHeader("Content-Type", row.mime_type);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, max-age=604800, immutable");
    if (range) {
      res.setHeader("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
      res.setHeader("Content-Length", String(range.end - range.start + 1));
      res.status(206);
    } else {
      res.setHeader("Content-Length", String(size));
      res.status(200);
    }

    try {
      await pipeline(stream, res);
    } catch (error) {
      // The player aborts requests whenever it seeks: that is not an error.
      const code = (error as { code?: string } | null)?.code;
      if (code !== "ERR_STREAM_PREMATURE_CLOSE" && code !== "ECONNRESET" && code !== "EPIPE") log_error(error);
      stream.destroy();
      if (!res.writableEnded) res.destroy();
    }
  }

  @HandleExceptions()
  public static async createComment(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { projectId } = req.params;
    const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
    const parentId: unknown = req.body?.parent_id ?? null;
    const x: unknown = req.body?.x ?? 0;
    const y: unknown = req.body?.y ?? 0;

    if (!body || body.length > MAX_COMMENT_LENGTH || !isFiniteNumber(x) || !isFiniteNumber(y)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid comment"));
    }

    if (parentId !== null) {
      if (typeof parentId !== "string" || !UUID_RE.test(parentId)) {
        return res.status(400).send(new ServerResponse(false, null, "Invalid comment"));
      }
      // Replies attach to a top-level comment of the same project only.
      const parent = await db.query(
        `SELECT 1 FROM project_reference_comments WHERE id = $1 AND project_id = $2 AND parent_id IS NULL`,
        [parentId, projectId]
      );
      if (!parent.rowCount) {
        return res.status(404).send(new ServerResponse(false, null, "Comment not found"));
      }
    }

    const inserted = await db.query(
      `INSERT INTO project_reference_comments (project_id, parent_id, x, y, body, created_by)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [projectId, parentId, x, y, body, req.user?.id]
    );
    const result = await db.query(`${COMMENT_SELECT} WHERE c.id = $1`, [inserted.rows[0].id]);

    if (result.rows[0]) {
      broadcastReferenceBoardChange(req, projectId, { type: "comment_saved", comment: result.rows[0] });
    }

    return res.status(200).send(new ServerResponse(true, result.rows[0]));
  }

  @HandleExceptions()
  public static async updateComment(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { projectId, commentId } = req.params;
    if (!UUID_RE.test(commentId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid comment id"));
    }
    const { body, is_resolved: isResolved, x, y } = req.body ?? {};

    const existing = await db.query(
      `SELECT created_by FROM project_reference_comments WHERE id = $1 AND project_id = $2`,
      [commentId, projectId]
    );
    if (!existing.rowCount) {
      return res.status(404).send(new ServerResponse(false, null, "Comment not found"));
    }

    let nextBody: string | null = null;
    if (body !== undefined) {
      // Only the author may reword a comment.
      if (existing.rows[0].created_by !== req.user?.id) {
        return res.status(403).send(new ServerResponse(false, null, "Only the author can edit this comment"));
      }
      nextBody = typeof body === "string" ? body.trim() : "";
      if (!nextBody || nextBody.length > MAX_COMMENT_LENGTH) {
        return res.status(400).send(new ServerResponse(false, null, "Invalid comment"));
      }
    }

    if (
      (isResolved !== undefined && typeof isResolved !== "boolean") ||
      (x !== undefined && !isFiniteNumber(x)) ||
      (y !== undefined && !isFiniteNumber(y))
    ) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid comment"));
    }

    await db.query(
      `UPDATE project_reference_comments
       SET body = COALESCE($1, body),
           is_resolved = COALESCE($2, is_resolved),
           x = COALESCE($3, x),
           y = COALESCE($4, y),
           updated_at = NOW()
       WHERE id = $5 AND project_id = $6`,
      [nextBody, isResolved ?? null, x ?? null, y ?? null, commentId, projectId]
    );
    const result = await db.query(`${COMMENT_SELECT} WHERE c.id = $1`, [commentId]);

    if (result.rows[0]) {
      broadcastReferenceBoardChange(req, projectId, { type: "comment_saved", comment: result.rows[0] });
    }

    return res.status(200).send(new ServerResponse(true, result.rows[0]));
  }

  @HandleExceptions()
  public static async deleteComment(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { projectId, commentId } = req.params;
    if (!UUID_RE.test(commentId)) {
      return res.status(400).send(new ServerResponse(false, null, "Invalid comment id"));
    }

    const existing = await db.query(
      `SELECT created_by FROM project_reference_comments WHERE id = $1 AND project_id = $2`,
      [commentId, projectId]
    );
    if (!existing.rowCount) {
      return res.status(404).send(new ServerResponse(false, null, "Comment not found"));
    }

    // The author, or anyone who can manage the project's settings, may delete.
    if (existing.rows[0].created_by !== req.user?.id) {
      const access = await getProjectAccessForRequest(req, projectId);
      if (!access.permissions.settings) {
        return res.status(403).send(new ServerResponse(false, null, "You cannot delete this comment"));
      }
    }

    await db.query(`DELETE FROM project_reference_comments WHERE id = $1 AND project_id = $2`, [
      commentId,
      projectId,
    ]);

    broadcastReferenceBoardChange(req, projectId, { type: "comment_deleted", id: commentId });

    return res.status(200).send(new ServerResponse(true, null));
  }
}
