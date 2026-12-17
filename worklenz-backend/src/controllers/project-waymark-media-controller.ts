import { randomUUID } from "crypto";
import path from "path";

import db from "../config/db";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import HandleExceptions from "../decorators/handle-exceptions";
import WorklenzControllerBase from "./worklenz-controller-base";
import { deleteObject, getObjectBuffer, getRootDir, uploadBuffer } from "../shared/storage";
import { WAYMARK_ID_RE } from "../shared/waymark/waymark-board";
import {
  FILE_MODE,
  GENERIC_FILE_TYPE,
  MAX_PANORAMA_TOTAL_BYTES,
  cleanFileName,
  PANORAMA_IMAGE_TYPES,
  panoramaImageCount,
  sniffPanoramaImageType,
} from "../shared/waymark/waymark-panorama";

const fail = (res: IWorkLenzResponse, status: number, message: string) =>
  res.status(status).send(new ServerResponse(false, null, message));

/**
 * Images of the Waymark nodes of one project. The router has already checked project access and the
 * Waymark access list; every read also checks that the image belongs to the project in the URL.
 */
export default class ProjectWaymarkMediaController extends WorklenzControllerBase {
  /**
   * Multipart: field `mode`, one file per image in order (`images`) and, for any file, its name in
   * `names` (a JSON list). A node of mode "file" may hold any kind of file.
   */
  @HandleExceptions()
  public static async createPanorama(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { projectId } = req.params;
    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    const required = panoramaImageCount(req.body?.mode);
    if (!required || files.length !== required) {
      return fail(res, 400, "Choose one image or all six cube faces.");
    }
    const total = files.reduce((size, file) => size + file.size, 0);
    if (total > MAX_PANORAMA_TOTAL_BYTES) return fail(res, 400, "Images must total 72 MB or less.");

    const isFile = req.body.mode === FILE_MODE;
    const types: string[] = [];
    for (const file of files) {
      if (!file.buffer?.length) return fail(res, 400, "The file is empty.");
      // Any file is stored as it is and always served as a download; an image mode needs a real image.
      const type = isFile ? GENERIC_FILE_TYPE : sniffPanoramaImageType(file.buffer);
      if (!type) return fail(res, 400, "Images must be JPEG, PNG, WebP, AVIF, or GIF.");
      types.push(type);
    }
    let sentNames: unknown[] = [];
    try {
      const parsed: unknown = JSON.parse(String(req.body.names ?? "[]"));
      if (Array.isArray(parsed)) sentNames = parsed;
    } catch {
      sentNames = [];
    }
    const names = files.map((_, index) => cleanFileName(sentNames[index], isFile ? "file" : `image-${index + 1}`));

    const project = await db.query("SELECT team_id FROM projects WHERE id = $1", [projectId]);
    if (!project.rowCount) return fail(res, 404, "Project not found");
    const teamId: string = project.rows[0].team_id;

    const id = randomUUID();
    const keys = types.map((type, index) =>
      path
        .join(getRootDir(), teamId, "projects", projectId, "waymark", `${id}-${index}.${isFile ? "bin" : PANORAMA_IMAGE_TYPES[type]}`)
        .replace(/\\/g, "/")
    );

    const stored: string[] = [];
    try {
      for (const [index, file] of files.entries()) {
        if (!(await uploadBuffer(file.buffer, types[index], keys[index]))) {
          throw new Error("Image upload failed");
        }
        stored.push(keys[index]);
      }
      await db.query(
        `INSERT INTO waymark_panoramas (id, project_id, mode, mime_types, names, storage_keys, size, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, projectId, req.body.mode, types, names, keys, total, req.user?.id]
      );
    } catch (error) {
      for (const key of stored) void deleteObject(key);
      throw error;
    }
    return res.status(201).send(new ServerResponse(true, { id }));
  }

  @HandleExceptions()
  public static async panoramaManifest(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { projectId, panoramaId } = req.params;
    if (!WAYMARK_ID_RE.test(panoramaId)) return fail(res, 404, "This panorama was not found.");
    const result = await db.query(
      "SELECT mode, mime_types, names, size FROM waymark_panoramas WHERE id = $1 AND project_id = $2",
      [panoramaId, projectId]
    );
    const row = result.rows[0];
    if (!row) return fail(res, 404, "This panorama was not found.");
    return res.status(200).send(
      new ServerResponse(true, { mode: row.mode, types: row.mime_types, names: row.names ?? [], size: Number(row.size) })
    );
  }

  /** The image bytes themselves (a plain response, not wrapped: the browser loads it as an image). */
  @HandleExceptions()
  public static async panoramaImage(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse | void> {
    const { projectId, panoramaId, index } = req.params;
    const position = Number(index);
    if (!WAYMARK_ID_RE.test(panoramaId) || !Number.isInteger(position) || position < 0 || position > 5) {
      return fail(res, 404, "This panorama image could not be found.");
    }
    const result = await db.query(
      "SELECT mode, mime_types, names, storage_keys FROM waymark_panoramas WHERE id = $1 AND project_id = $2",
      [panoramaId, projectId]
    );
    const row = result.rows[0];
    const key: string | undefined = row?.storage_keys?.[position];
    const type: string | undefined = row?.mime_types?.[position];
    const isFile = row?.mode === FILE_MODE;
    if (!key || !type || (!isFile && !PANORAMA_IMAGE_TYPES[type])) {
      return fail(res, 404, "This panorama image could not be found.");
    }
    const buffer = await getObjectBuffer(key);
    if (!buffer) return fail(res, 404, "This panorama image could not be found.");
    if (isFile) {
      // Any file is only ever a download: never opened inside Worklenz, whatever it claims to be.
      const name = cleanFileName(row.names?.[position]);
      res.setHeader("Content-Type", GENERIC_FILE_TYPE);
      res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
      res.setHeader("Content-Security-Policy", "sandbox");
    } else {
      res.setHeader("Content-Type", type);
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, max-age=604800, immutable");
    res.status(200).end(buffer);
  }
}
