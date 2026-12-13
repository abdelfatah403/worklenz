import { randomUUID } from "crypto";
import path from "path";

import db from "../config/db";
import { IWorkLenzRequest } from "../interfaces/worklenz-request";
import { IWorkLenzResponse } from "../interfaces/worklenz-response";
import { ServerResponse } from "../models/server-response";
import HandleExceptions from "../decorators/handle-exceptions";
import WorklenzControllerBase from "./worklenz-controller-base";
import { copyObject, deleteObject, getObjectBuffer, getRootDir, uploadBuffer } from "../shared/storage";
import { IMAGE_TYPES, UUID_RE, VIDEO_TYPES, readItems } from "./project-reference-board-controller";
import { referencedFileIds } from "../services/reference-board/reference-board-export.service";
import {
  ITemplateItem,
  MAX_TEMPLATES_PER_TEAM,
  MAX_TEMPLATE_DESCRIPTION_LENGTH,
  MAX_TEMPLATE_FILES,
  MAX_TEMPLATE_ITEMS,
  MAX_TEMPLATE_ITEMS_BYTES,
  MAX_TEMPLATE_MEDIA_BYTES,
  MAX_TEMPLATE_NAME_LENGTH,
  hasMedia,
  readThumbnail,
  remapTemplateMedia,
  withoutMedia,
} from "../services/reference-board/reference-board-template.service";

interface IFileRow {
  id: string;
  storage_key: string;
  mime_type: string;
  size: string | number;
}

const extensionOf = (mimeType: string): string => IMAGE_TYPES[mimeType] ?? VIDEO_TYPES[mimeType] ?? "bin";

const fail = (res: IWorkLenzResponse, status: number, message: string) =>
  res.status(status).send(new ServerResponse(false, null, message));

/** The team the project belongs to; templates are shared by that team and never leave it. */
async function teamOfProject(projectId: string): Promise<string | null> {
  const result = await db.query("SELECT team_id FROM projects WHERE id = $1", [projectId]);
  return result.rows[0]?.team_id ?? null;
}

/**
 * Who may rename or delete a team template: its author, the team's Owner and Admins, and anyone
 * who is a Project Manager of a project of that team.
 */
async function canManageTemplates(req: IWorkLenzRequest, teamId: string): Promise<boolean> {
  if (req.user?.team_id === teamId && (req.user?.owner || req.user?.is_admin)) return true;
  const result = await db.query(
    `SELECT EXISTS (
       SELECT 1
       FROM project_members pm
       JOIN project_access_levels pal ON pal.id = pm.project_access_level_id
       JOIN team_members tm ON tm.id = pm.team_member_id
       JOIN projects p ON p.id = pm.project_id
       WHERE tm.user_id = $1 AND p.team_id = $2 AND pal.key = 'PROJECT_MANAGER'
     ) AS is_manager`,
    [req.user?.id, teamId]
  );
  return result.rows[0]?.is_manager === true;
}

const TEMPLATE_COLUMNS = `
  t.id, t.name, t.description, t.item_count, t.has_media, t.created_by, t.created_at, t.updated_at,
  (t.thumbnail_key IS NOT NULL) AS has_thumbnail,
  u.name AS created_by_name, u.avatar_url AS created_by_avatar
`;

/**
 * Team templates of the reference board: a board (or part of one) saved for reuse by the whole
 * team. Routes hang under a project's board, so the board's access check (non-guest project
 * access) applies; every query is also limited to the team of that project.
 */
export default class ProjectReferenceBoardTemplatesController extends WorklenzControllerBase {
  @HandleExceptions()
  public static async list(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const teamId = await teamOfProject(req.params.projectId);
    if (!teamId) return fail(res, 404, "Project not found");
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 100) : "";

    const [templates, isManager] = await Promise.all([
      db.query(
        `SELECT ${TEMPLATE_COLUMNS}
         FROM reference_board_templates t
         LEFT JOIN users u ON u.id = t.created_by
         WHERE t.team_id = $1
           AND ($2 = '' OR t.name ILIKE '%' || $2 || '%' OR COALESCE(t.description, '') ILIKE '%' || $2 || '%')
         ORDER BY t.created_at DESC`,
        [teamId, search.replace(/[\\%_]/g, "\\$&")]
      ),
      canManageTemplates(req, teamId),
    ]);

    const body = templates.rows.map(row => ({ ...row, can_manage: isManager || row.created_by === req.user?.id }));
    return res.status(200).send(new ServerResponse(true, body));
  }

  /**
   * Saves items of this project's board as a team template. With `include_images` the pictures
   * and videos they use are copied in storage, so the template survives the board; without it
   * they become empty placeholders.
   */
  @HandleExceptions()
  public static async create(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { projectId } = req.params;
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const description = typeof req.body?.description === "string" ? req.body.description.trim() : "";
    const includeImages = req.body?.include_images !== false;

    if (!name || name.length > MAX_TEMPLATE_NAME_LENGTH || description.length > MAX_TEMPLATE_DESCRIPTION_LENGTH) {
      return fail(res, 400, "A template needs a name of up to 120 characters (description up to 1000).");
    }
    const parsed = readItems(req.body, false);
    if (!parsed || parsed.length > MAX_TEMPLATE_ITEMS) {
      return fail(res, 400, "A template can hold 1 to 1000 items.");
    }

    const teamId = await teamOfProject(projectId);
    if (!teamId) return fail(res, 404, "Project not found");

    const count = await db.query("SELECT COUNT(*)::int AS count FROM reference_board_templates WHERE team_id = $1", [teamId]);
    if ((count.rows[0]?.count ?? 0) >= MAX_TEMPLATES_PER_TEAM) {
      return fail(res, 400, "This team already has 200 board templates. Delete one first.");
    }

    // Ids are the client's own; a template stores none of them.
    let items: ITemplateItem[] = parsed.map(({ id: _id, ...item }) => item);
    const templateId = randomUUID();
    const copied: { id: string; storage_key: string; mime_type: string; size: number }[] = [];

    if (!includeImages) {
      items = withoutMedia(items);
    } else {
      // Only this project's files: an id of another project's file is treated as missing.
      const fileIds = referencedFileIds(items as unknown as Parameters<typeof referencedFileIds>[0]);
      const files = fileIds.length
        ? await db.query(
            `SELECT id, storage_key, mime_type, size FROM project_reference_images
             WHERE project_id = $1 AND id = ANY($2::uuid[])`,
            [projectId, fileIds]
          )
        : { rows: [] as IFileRow[] };
      const rows = files.rows as IFileRow[];
      const totalSize = rows.reduce((sum, row) => sum + (Number(row.size) || 0), 0);
      if (rows.length > MAX_TEMPLATE_FILES || totalSize > MAX_TEMPLATE_MEDIA_BYTES) {
        return fail(
          res,
          400,
          "These images and videos are too large for a template (up to 300 files, 500 MB in total). Save it without images."
        );
      }

      const newIds = new Map<string, string>();
      for (const row of rows) {
        const id = randomUUID();
        const storageKey = path
          .join(getRootDir(), teamId, "reference-board-templates", templateId, `${id}.${extensionOf(row.mime_type)}`)
          .replace(/\\/g, "/");
        // A file that cannot be copied leaves a placeholder; the rest of the template is saved.
        if (!(await copyObject(row.storage_key, storageKey))) continue;
        copied.push({ id, storage_key: storageKey, mime_type: row.mime_type, size: Number(row.size) || 0 });
        newIds.set(String(row.id).toLowerCase(), id);
      }
      items = remapTemplateMedia(items, id => newIds.get(id));
    }

    const itemsJson = JSON.stringify(items);
    if (Buffer.byteLength(itemsJson) > MAX_TEMPLATE_ITEMS_BYTES) {
      copied.forEach(file => void deleteObject(file.storage_key));
      return fail(res, 400, "This board is too large for a template (5 MB of items).");
    }

    const thumbnail = readThumbnail(req.body?.thumbnail);
    let thumbnailKey: string | null = null;
    if (thumbnail) {
      const key = path
        .join(getRootDir(), teamId, "reference-board-templates", templateId, `thumbnail.${thumbnail.extension}`)
        .replace(/\\/g, "/");
      if (await uploadBuffer(thumbnail.buffer, thumbnail.mimeType, key)) thumbnailKey = key;
    }

    try {
      await db.query(
        `INSERT INTO reference_board_templates
           (id, team_id, name, description, items, item_count, has_media, thumbnail_key, created_by)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9)`,
        [templateId, teamId, name, description || null, itemsJson, items.length, hasMedia(items), thumbnailKey, req.user?.id]
      );
      if (copied.length) {
        await db.query(
          `INSERT INTO reference_board_template_files (id, template_id, team_id, storage_key, mime_type, size)
           SELECT f.id, $2, $3, f.storage_key, f.mime_type, f.size
           FROM jsonb_to_recordset($1::jsonb) AS f(id UUID, storage_key TEXT, mime_type TEXT, size BIGINT)`,
          [JSON.stringify(copied), templateId, teamId]
        );
      }
    } catch (error) {
      copied.forEach(file => void deleteObject(file.storage_key));
      if (thumbnailKey) void deleteObject(thumbnailKey);
      await db.query("DELETE FROM reference_board_templates WHERE id = $1", [templateId]).catch(() => undefined);
      throw error;
    }

    const saved = await db.query(
      `SELECT ${TEMPLATE_COLUMNS} FROM reference_board_templates t LEFT JOIN users u ON u.id = t.created_by WHERE t.id = $1`,
      [templateId]
    );
    return res.status(200).send(new ServerResponse(true, { ...saved.rows[0], can_manage: true }));
  }

  @HandleExceptions()
  public static async thumbnail(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse | void> {
    const { projectId, templateId } = req.params;
    if (!UUID_RE.test(templateId)) return fail(res, 400, "Invalid template id");
    const teamId = await teamOfProject(projectId);
    const result = await db.query(
      "SELECT thumbnail_key FROM reference_board_templates WHERE id = $1 AND team_id = $2",
      [templateId, teamId]
    );
    const key: string | null = result.rows[0]?.thumbnail_key ?? null;
    const buffer = key ? await getObjectBuffer(key) : null;
    if (!key || !buffer) return fail(res, 404, "Thumbnail not found");

    res.setHeader("Content-Type", key.endsWith(".png") ? "image/png" : "image/jpeg");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, max-age=86400");
    res.status(200).end(buffer);
  }

  /**
   * Prepares a template for this project's board: its pictures and videos are copied into the
   * project's own files and the items are returned pointing at the copies. The client then adds
   * them through the usual items endpoint (so the insert can be undone and reaches the others live).
   */
  @HandleExceptions()
  public static async insert(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { projectId, templateId } = req.params;
    if (!UUID_RE.test(templateId)) return fail(res, 400, "Invalid template id");
    const teamId = await teamOfProject(projectId);
    if (!teamId) return fail(res, 404, "Project not found");

    const template = await db.query(
      "SELECT items FROM reference_board_templates WHERE id = $1 AND team_id = $2",
      [templateId, teamId]
    );
    if (!template.rowCount) return fail(res, 404, "Template not found");
    const items: ITemplateItem[] = Array.isArray(template.rows[0].items) ? template.rows[0].items : [];

    const files = await db.query(
      "SELECT id, storage_key, mime_type, size FROM reference_board_template_files WHERE template_id = $1 AND team_id = $2",
      [templateId, teamId]
    );
    const newIds = new Map<string, string>();
    const created: { id: string; storage_key: string; mime_type: string; size: number }[] = [];
    for (const row of files.rows as IFileRow[]) {
      const id = randomUUID();
      const storageKey = path
        .join(getRootDir(), teamId, "projects", projectId, "reference", `${id}.${extensionOf(row.mime_type)}`)
        .replace(/\\/g, "/");
      if (!(await copyObject(row.storage_key, storageKey))) continue;
      created.push({ id, storage_key: storageKey, mime_type: row.mime_type, size: Number(row.size) || 0 });
      newIds.set(String(row.id).toLowerCase(), id);
    }

    if (created.length) {
      try {
        await db.query(
          `INSERT INTO project_reference_images (id, project_id, team_id, storage_key, mime_type, size, uploaded_by)
           SELECT f.id, $2, $3, f.storage_key, f.mime_type, f.size, $4
           FROM jsonb_to_recordset($1::jsonb) AS f(id UUID, storage_key TEXT, mime_type TEXT, size BIGINT)`,
          [JSON.stringify(created), projectId, teamId, req.user?.id]
        );
      } catch (error) {
        created.forEach(file => void deleteObject(file.storage_key));
        throw error;
      }
    }

    return res.status(200).send(new ServerResponse(true, { items: remapTemplateMedia(items, id => newIds.get(id)) }));
  }

  @HandleExceptions()
  public static async update(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { projectId, templateId } = req.params;
    if (!UUID_RE.test(templateId)) return fail(res, 400, "Invalid template id");
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const description = typeof req.body?.description === "string" ? req.body.description.trim() : "";
    if (!name || name.length > MAX_TEMPLATE_NAME_LENGTH || description.length > MAX_TEMPLATE_DESCRIPTION_LENGTH) {
      return fail(res, 400, "A template needs a name of up to 120 characters (description up to 1000).");
    }

    const teamId = await teamOfProject(projectId);
    const existing = await db.query(
      "SELECT created_by FROM reference_board_templates WHERE id = $1 AND team_id = $2",
      [templateId, teamId]
    );
    if (!teamId || !existing.rowCount) return fail(res, 404, "Template not found");
    if (existing.rows[0].created_by !== req.user?.id && !(await canManageTemplates(req, teamId))) {
      return fail(res, 403, "You cannot change this template");
    }

    await db.query(
      "UPDATE reference_board_templates SET name = $1, description = $2, updated_at = NOW() WHERE id = $3 AND team_id = $4",
      [name, description || null, templateId, teamId]
    );
    const saved = await db.query(
      `SELECT ${TEMPLATE_COLUMNS} FROM reference_board_templates t LEFT JOIN users u ON u.id = t.created_by WHERE t.id = $1`,
      [templateId]
    );
    return res.status(200).send(new ServerResponse(true, { ...saved.rows[0], can_manage: true }));
  }

  @HandleExceptions()
  public static async remove(req: IWorkLenzRequest, res: IWorkLenzResponse): Promise<IWorkLenzResponse> {
    const { projectId, templateId } = req.params;
    if (!UUID_RE.test(templateId)) return fail(res, 400, "Invalid template id");
    const teamId = await teamOfProject(projectId);
    const existing = await db.query(
      "SELECT created_by, thumbnail_key FROM reference_board_templates WHERE id = $1 AND team_id = $2",
      [templateId, teamId]
    );
    if (!teamId || !existing.rowCount) return fail(res, 404, "Template not found");
    if (existing.rows[0].created_by !== req.user?.id && !(await canManageTemplates(req, teamId))) {
      return fail(res, 403, "You cannot delete this template");
    }

    const files = await db.query(
      "SELECT storage_key FROM reference_board_template_files WHERE template_id = $1 AND team_id = $2",
      [templateId, teamId]
    );
    // The file rows go with the template (ON DELETE CASCADE); the stored copies are removed after.
    await db.query("DELETE FROM reference_board_templates WHERE id = $1 AND team_id = $2", [templateId, teamId]);
    for (const row of files.rows) void deleteObject(row.storage_key);
    if (existing.rows[0].thumbnail_key) void deleteObject(existing.rows[0].thumbnail_key);

    return res.status(200).send(new ServerResponse(true, null));
  }
}
