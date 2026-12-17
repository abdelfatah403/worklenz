/**
 * One-time move of boards from the standalone Waymark app into Worklenz projects.
 *
 *   node build/migrations/import-waymark-data.js <waymark-data-folder> <mapping.json> [--apply]
 *
 * <waymark-data-folder> is the app's `data` folder (it holds projects.json and panoramas/).
 * <mapping.json> says where each board goes. The key is the board id or its exact title, the value
 * the Worklenz project id:
 *   { "One Day Pack": "<project uuid>", "638e965a-...": "<project uuid>" }
 *
 * Without --apply nothing is written: it only prints what would happen. With --apply a board that
 * is already there is left as it is, so the script can be run again safely. Each board keeps its
 * id and starts at revision 1; its panorama images are copied to the project's storage.
 * Copies of local websites (showcaseId) cannot be moved: that link is dropped and reported.
 */
import { promises as fs } from "fs";
import path from "path";
import dotenv from "dotenv";

dotenv.config();

import db from "../config/db";
import { deleteObject, getRootDir, uploadBuffer } from "../shared/storage";
import { readWaymarkBoard, WAYMARK_ID_RE } from "../shared/waymark/waymark-board";
import { PANORAMA_IMAGE_TYPES, panoramaImageCount, sniffPanoramaImageType } from "../shared/waymark/waymark-panorama";

interface IOldBoard {
  id: string;
  revision: number;
  board: { title: string; nodes: Array<Record<string, unknown>> } & Record<string, unknown>;
}

export interface IImportSummary {
  imported: string[];
  skipped: string[];
  panoramas: number;
  droppedWebsiteCopies: number;
  problems: string[];
}

export async function importWaymarkData(
  dataDir: string,
  mapping: Record<string, string>,
  apply: boolean,
  log: (line: string) => void = console.log
): Promise<IImportSummary> {
  const summary: IImportSummary = { imported: [], skipped: [], panoramas: 0, droppedWebsiteCopies: 0, problems: [] };
  const file = JSON.parse(await fs.readFile(path.join(dataDir, "projects.json"), "utf8")) as { projects: IOldBoard[] };
  const boards = new Map<string, IOldBoard>();
  for (const record of file.projects) boards.set(record.id, record);

  for (const [key, projectId] of Object.entries(mapping)) {
    const matches = boards.has(key) ? [boards.get(key) as IOldBoard] : file.projects.filter(item => item.board.title === key);
    if (matches.length !== 1) {
      summary.problems.push(`"${key}": ${matches.length ? "more than one board has this title, use its id" : "no such board"}`);
      continue;
    }
    const old = matches[0];
    if (!WAYMARK_ID_RE.test(projectId)) {
      summary.problems.push(`"${key}": "${projectId}" is not a project id`);
      continue;
    }
    const project = await db.query("SELECT team_id FROM projects WHERE id = $1", [projectId]);
    if (!project.rowCount) {
      summary.problems.push(`"${key}": the project ${projectId} does not exist`);
      continue;
    }
    const teamId: string = project.rows[0].team_id;
    const board = readWaymarkBoard(structuredClone(old.board));

    for (const node of board.nodes) {
      if (node.showcaseId) {
        delete node.showcaseId;
        summary.droppedWebsiteCopies += 1;
        log(`  "${node.title}": the local website copy cannot be moved, its link was dropped`);
      }
    }
    const existing = await db.query("SELECT project_id FROM waymark_boards WHERE id = $1", [old.id]);
    if (existing.rowCount) {
      summary.skipped.push(`${old.board.title}: already in ${existing.rows[0].project_id}`);
      log(`skip   "${old.board.title}": already imported`);
      continue;
    }

    const stored: string[] = [];
    try {
      for (const node of board.nodes) {
        const panoramaId = node.panoramaId;
        if (typeof panoramaId !== "string") continue;
        if (!WAYMARK_ID_RE.test(panoramaId)) throw new Error(`invalid panorama id ${panoramaId}`);
        const folder = path.join(dataDir, "panoramas", panoramaId);
        const manifest = JSON.parse(await fs.readFile(path.join(folder, "manifest.json"), "utf8")) as { mode: string; types: string[] };
        if (panoramaImageCount(manifest.mode) !== manifest.types.length) throw new Error(`panorama ${panoramaId} is incomplete`);
        const done = await db.query("SELECT project_id FROM waymark_panoramas WHERE id = $1", [panoramaId]);
        if (done.rowCount) {
          if (done.rows[0].project_id !== projectId) throw new Error(`panorama ${panoramaId} belongs to another project`);
          continue;
        }
        const buffers = await Promise.all(manifest.types.map((_, index) => fs.readFile(path.join(folder, String(index)))));
        const types = buffers.map(buffer => sniffPanoramaImageType(buffer));
        if (types.some(type => !type)) throw new Error(`panorama ${panoramaId} holds a file that is not an image`);
        const keys = (types as string[]).map((type, index) =>
          path.join(getRootDir(), teamId, "projects", projectId, "waymark", `${panoramaId}-${index}.${PANORAMA_IMAGE_TYPES[type]}`).replace(/\\/g, "/")
        );
        log(`  image ${panoramaId}: ${buffers.length} file(s), ${buffers.reduce((sum, item) => sum + item.length, 0)} bytes`);
        summary.panoramas += 1;
        if (!apply) continue;
        for (const [index, buffer] of buffers.entries()) {
          if (!(await uploadBuffer(buffer, types[index] as string, keys[index]))) throw new Error("storage refused a file");
          stored.push(keys[index]);
        }
        await db.query(
          `INSERT INTO waymark_panoramas (id, project_id, mode, mime_types, names, storage_keys, size)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [panoramaId, projectId, manifest.mode, types, types.map((_, index) => `image-${index + 1}`), keys, buffers.reduce((sum, item) => sum + item.length, 0)]
        );
      }
      if (apply) {
        await db.query("INSERT INTO waymark_boards (id, project_id, board) VALUES ($1, $2, $3::jsonb)", [old.id, projectId, JSON.stringify(board)]);
      }
      summary.imported.push(old.board.title);
      log(`${apply ? "import" : "would import"} "${old.board.title}" (${board.nodes.length} nodes) -> ${projectId}`);
    } catch (error) {
      for (const key of stored) void deleteObject(key);
      const reason = error instanceof Error ? error.message : String(error);
      summary.problems.push(`"${old.board.title}": ${reason}`);
      log(`FAILED "${old.board.title}": ${reason}`);
    }
  }
  return summary;
}

async function main() {
  const [dataDir, mappingFile, flag] = process.argv.slice(2);
  if (!dataDir || !mappingFile) {
    console.error("Usage: node build/migrations/import-waymark-data.js <waymark-data-folder> <mapping.json> [--apply]");
    process.exit(2);
  }
  const mapping = JSON.parse(await fs.readFile(mappingFile, "utf8")) as Record<string, string>;
  const apply = flag === "--apply";
  console.log(apply ? "Importing." : "Dry run: nothing is written. Add --apply to import.");
  const summary = await importWaymarkData(dataDir, mapping, apply);
  console.log(JSON.stringify(summary, null, 2));
  process.exit(summary.problems.length ? 1 : 0);
}

if (require.main === module) {
  void main();
}
