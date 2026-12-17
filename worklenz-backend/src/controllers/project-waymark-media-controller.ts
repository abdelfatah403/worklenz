import { randomBytes, randomUUID } from "crypto";
import path from "path";

import db from "../config/db";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import HandleExceptions from "../decorators/handle-exceptions";
import WorklenzControllerBase from "./worklenz-controller-base";
import { deleteObject, getRootDir, uploadFile } from "../shared/storage";
import { WAYMARK_ID_RE } from "../shared/waymark/waymark-board";
import {
  FILE_MODE,
  GENERIC_FILE_TYPE,
  MAX_FILE_BYTES,
  MAX_PANORAMA_TOTAL_BYTES,
  PANORAMA_IMAGE_TYPES,
  cleanFileName,
  panoramaImageCount,
  sniffPanoramaImageType,
} from "../shared/waymark/waymark-panorama";
import {
  MAX_SITE_FILES,
  MAX_UPLOAD_BYTES,
  SITE_HEADERS,
  chooseEntry,
  cleanSitePath,
  encodeSitePath,
  siteContentType,
  stripCommonFolder,
} from "../shared/waymark/waymark-site";
import { readHead, removeTemporaryFiles, sendStoredObject } from "../shared/waymark/waymark-stream";

const fail = (res: IWorkLenzResponse, status: number, message: string) =>
  res.status(status).send(new ServerResponse(false, null, message));

const SITE_TOKEN_RE = /^[A-Za-z0-9_-]{32,64}$/;

type UploadedFile = Express.Multer.File;

function uploadedFiles(req: IWorkLenzRequest): UploadedFile[] {
  return (req.files as UploadedFile[] | undefined) ?? [];
}

function jsonList(value: unknown): unknown[] {
  try {
    const parsed: unknown = JSON.parse(String(value ?? "[]"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function projectTeam(projectId: string): Promise<string | null> {
  const project = await db.query("SELECT team_id FROM projects WHERE id = $1", [projectId]);
  return project.rows[0]?.team_id ?? null;
}

/** Uploads temporary files to storage in order; removes what it stored if one fails. */
async function storeAll(files: UploadedFile[], keys: string[], types: string[]): Promise<void> {
  const stored: string[] = [];
  try {
    for (const [index, file] of files.entries()) {
      if (!(await uploadFile(file.path, types[index], keys[index], file.size))) throw new Error("File upload failed");
      stored.push(keys[index]);
    }
  } catch (error) {
    for (const key of stored) void deleteObject(key);
    throw error;
  }
}

/** Site lookups are cached briefly: a page can ask for thousands of files at once. */
const siteCache = new Map<string, { at: number; site: { files: Record<string, { key: string; size: number }> } | null }>();
const SITE_CACHE_MS = 60 * 1000;

/**
 * Files of the Waymark nodes of one project: images and panoramas, any other file, and copies of
 * local websites. The router has already checked project access and the Waymark access list; every
 * read also checks that the file belongs to the project in the URL. Only the public site route
 * (`serveSite`) works without a session, through the unguessable token of the copy.
 */
export default class ProjectWaymarkMediaController extends WorklenzControllerBase {
  /**
   * Multipart: field `mode`, one file per image in order (`images`) and their names in `names` (a JSON
   * list). Images together may weigh 72 MB (they open in the viewer); a node of mode "file" holds one
   * file of any kind, up to 3 GB.
   */
  @HandleExceptions()
  public static async createPanorama(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const files = uploadedFiles(req);
    try {
      const { projectId } = req.params;
      const mode = req.body?.mode;
      const required = panoramaImageCount(mode);
      if (!required || files.length !== required) return fail(res, 400, "Choose one image or all six cube faces.");
      const isFile = mode === FILE_MODE;
      const total = files.reduce((size, file) => size + file.size, 0);
      if (isFile ? total > MAX_FILE_BYTES : total > MAX_PANORAMA_TOTAL_BYTES) {
        return fail(res, 400, isFile ? "A file must be 3 GB or less." : "Images must total 72 MB or less.");
      }

      const types: string[] = [];
      for (const file of files) {
        if (!file.size) return fail(res, 400, "The file is empty.");
        // Any file is stored as it is and always served as a download; an image mode needs a real image.
        const type = isFile ? GENERIC_FILE_TYPE : sniffPanoramaImageType(await readHead(file.path));
        if (!type) return fail(res, 400, "Images must be JPEG, PNG, WebP, AVIF, or GIF.");
        types.push(type);
      }
      const sentNames = jsonList(req.body.names);
      const names = files.map((_, index) => cleanFileName(sentNames[index], isFile ? "file" : `image-${index + 1}`));

      const teamId = await projectTeam(projectId);
      if (!teamId) return fail(res, 404, "Project not found");
      const id = randomUUID();
      const keys = types.map((type, index) =>
        path
          .join(getRootDir(), teamId, "projects", projectId, "waymark", `${id}-${index}.${isFile ? "bin" : PANORAMA_IMAGE_TYPES[type]}`)
          .replace(/\\/g, "/")
      );
      await storeAll(files, keys, types);
      try {
        await db.query(
          `INSERT INTO waymark_panoramas (id, project_id, mode, mime_types, names, storage_keys, size, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [id, projectId, mode, types, names, keys, total, req.user?.id]
        );
      } catch (error) {
        for (const key of keys) void deleteObject(key);
        throw error;
      }
      return res.status(201).send(new ServerResponse(true, { id }));
    } finally {
      await removeTemporaryFiles(files);
    }
  }

  @HandleExceptions()
  public static async panoramaManifest(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { projectId, panoramaId } = req.params;
    if (!WAYMARK_ID_RE.test(panoramaId)) return fail(res, 404, "This panorama was not found.");
    const result = await db.query(
      `SELECT p.mode, p.mime_types, p.names, p.size, p.created_at, u.name AS uploaded_by_name
         FROM waymark_panoramas p LEFT JOIN users u ON u.id = p.created_by
        WHERE p.id = $1 AND p.project_id = $2`,
      [panoramaId, projectId]
    );
    const row = result.rows[0];
    if (!row) return fail(res, 404, "This panorama was not found.");
    return res.status(200).send(
      new ServerResponse(true, {
        mode: row.mode,
        types: row.mime_types,
        names: row.names ?? [],
        size: Number(row.size),
        uploadedBy: row.uploaded_by_name ?? null,
        uploadedAt: row.created_at,
      })
    );
  }

  /** The bytes themselves, streamed (with Range), not wrapped: the browser loads them directly. */
  @HandleExceptions()
  public static async panoramaImage(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse | void> {
    const { projectId, panoramaId, index } = req.params;
    const position = Number(index);
    if (!WAYMARK_ID_RE.test(panoramaId) || !Number.isInteger(position) || position < 0 || position > 5) {
      return fail(res, 404, "This panorama image could not be found.");
    }
    const result = await db.query(
      "SELECT mode, mime_types, names, storage_keys, size FROM waymark_panoramas WHERE id = $1 AND project_id = $2",
      [panoramaId, projectId]
    );
    const row = result.rows[0];
    const key: string | undefined = row?.storage_keys?.[position];
    const type: string | undefined = row?.mime_types?.[position];
    const isFile = row?.mode === FILE_MODE;
    if (!key || !type || (!isFile && !PANORAMA_IMAGE_TYPES[type])) {
      return fail(res, 404, "This panorama image could not be found.");
    }
    const headers: Record<string, string> = isFile
      ? {
        // Any file is only ever a download: never opened inside Worklenz, whatever it claims to be.
        "Content-Type": GENERIC_FILE_TYPE,
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(cleanFileName(row.names?.[position]))}`,
        "Content-Security-Policy": "sandbox",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=604800, immutable",
      }
      : {
        "Content-Type": type,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=604800, immutable",
      };
    // A single file's size is the row's size; cube faces are measured one by one.
    const size = row.storage_keys.length === 1 ? Number(row.size) : null;
    if (!(await sendStoredObject(req, res, key, size, headers))) {
      return fail(res, 404, "This panorama image could not be found.");
    }
  }

  /**
   * Copy of a local website: the files of a folder (`files`) with their paths inside it (`paths`, a
   * JSON list), and optionally the page to open (`entry`). Up to 3 GB and 20,000 files.
   */
  @HandleExceptions()
  public static async createSite(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const files = uploadedFiles(req);
    try {
      const { projectId } = req.params;
      if (!files.length) return fail(res, 400, "Choose the folder of the website, or its HTML page.");
      if (files.length > MAX_SITE_FILES) return fail(res, 400, "A website copy can hold at most 20,000 files.");
      const total = files.reduce((size, file) => size + file.size, 0);
      if (total > MAX_UPLOAD_BYTES) return fail(res, 400, "A website copy must be 3 GB or less.");

      const sentPaths = jsonList(req.body?.paths);
      const cleaned = files.map((file, index) => cleanSitePath(sentPaths[index] ?? file.originalname));
      if (cleaned.some(item => item === null)) return fail(res, 400, "A file of the website has an invalid path.");
      const paths = stripCommonFolder(cleaned as string[]);
      if (new Set(paths).size !== paths.length) return fail(res, 400, "Two files of the website have the same path.");
      const entry = chooseEntry(paths, cleanSitePath(req.body?.entry));
      if (!entry) return fail(res, 400, "The website has no HTML page.");

      const teamId = await projectTeam(projectId);
      if (!teamId) return fail(res, 404, "Project not found");
      const id = randomUUID();
      const keys = files.map((_, index) =>
        path.join(getRootDir(), teamId, "projects", projectId, "waymark-sites", id, String(index)).replace(/\\/g, "/")
      );
      const types = paths.map(siteContentType);
      await storeAll(files, keys, types);
      const map: Record<string, { key: string; size: number }> = {};
      paths.forEach((item, index) => { map[item] = { key: keys[index], size: files[index].size }; });
      try {
        await db.query(
          `INSERT INTO waymark_sites (id, project_id, token, entry, files, size, created_by)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
          [id, projectId, randomBytes(24).toString("base64url"), entry, JSON.stringify(map), total, req.user?.id]
        );
      } catch (error) {
        for (const key of keys) void deleteObject(key);
        throw error;
      }
      return res.status(201).send(new ServerResponse(true, { id, entry, files: paths.length }));
    } finally {
      await removeTemporaryFiles(files);
    }
  }

  /** Where the copy is shown (its public, sandboxed address) and who saved it. */
  @HandleExceptions()
  public static async siteView(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { projectId, siteId } = req.params;
    if (!WAYMARK_ID_RE.test(siteId)) return fail(res, 404, "This website copy was not found.");
    const result = await db.query(
      `SELECT s.token, s.entry, s.size, s.created_at, u.name AS uploaded_by_name
         FROM waymark_sites s LEFT JOIN users u ON u.id = s.created_by
        WHERE s.id = $1 AND s.project_id = $2`,
      [siteId, projectId]
    );
    const row = result.rows[0];
    if (!row) return fail(res, 404, "This website copy was not found.");
    return res.status(200).send(
      new ServerResponse(true, {
        url: `/api/waymark-sites/${row.token}/${encodeSitePath(row.entry)}`,
        entry: row.entry,
        size: Number(row.size),
        uploadedBy: row.uploaded_by_name ?? null,
        uploadedAt: row.created_at,
      })
    );
  }

  /** Public route: one file of a copied website, by the token of the copy. */
  public static async serveSite(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse | void> {
    const token = req.params.token;
    if (!SITE_TOKEN_RE.test(token)) return res.status(404).end();
    let requested: string;
    try {
      requested = decodeURIComponent(String(req.params[0] ?? ""));
    } catch {
      return res.status(404).end();
    }
    let cached = siteCache.get(token);
    if (!cached || Date.now() - cached.at > SITE_CACHE_MS) {
      const result = await db.query("SELECT files FROM waymark_sites WHERE token = $1", [token]);
      cached = { at: Date.now(), site: result.rows[0] ?? null };
      siteCache.set(token, cached);
      if (siteCache.size > 500) siteCache.delete(siteCache.keys().next().value as string);
    }
    const site = cached.site;
    if (!site) return res.status(404).end();
    const filePath = cleanSitePath(requested) ?? "";
    const file = site.files[filePath] ?? site.files[filePath ? `${filePath}/index.html` : "index.html"];
    if (!file) return res.status(404).end();
    // Replace the app's own page headers: this content is framed by Waymark and runs in a sandbox.
    res.removeHeader("X-Frame-Options");
    const served = await sendStoredObject(req, res, file.key, file.size, {
      ...SITE_HEADERS,
      "Content-Type": siteContentType(filePath in site.files ? filePath : `${filePath}/index.html`),
    });
    if (!served) return res.status(404).end();
  }
}
