import { AddressInfo } from "net";
import { Server } from "http";
import express from "express";

import db from "../config/db";
import projectReferenceBoardApiRouter from "../routes/apis/project-reference-board-api-router";
import { copyObject, deleteObject, uploadBuffer } from "../shared/storage";
import {
  MAX_TEMPLATE_MEDIA_BYTES,
  hasMedia,
  placeholderFor,
  readThumbnail,
  remapTemplateMedia,
  withoutMedia,
} from "../services/reference-board/reference-board-template.service";
import { layoutSlots, referencedFileIds } from "../services/reference-board/reference-board-export.service";

jest.mock("../config/db", () => ({ __esModule: true, default: { query: jest.fn() }, query: jest.fn() }));
jest.mock("../shared/storage", () => ({
  getRootDir: () => "root",
  uploadBuffer: jest.fn(),
  uploadFile: jest.fn(),
  copyObject: jest.fn(),
  deleteObject: jest.fn(),
  getObjectBuffer: jest.fn(),
  getObjectSize: jest.fn(),
  getObjectStream: jest.fn(),
}));
jest.mock("../shared/project-access", () => ({ getProjectAccessForRequest: jest.fn() }));
jest.mock("../shared/utils", () => ({ log_error: jest.fn() }));
jest.mock("../shared/io", () => ({ IO: { getInstance: () => null, getSocketById: () => null } }));
jest.mock("../socket.io/authorization", () => ({ verifyNonGuestProjectAccessSocket: jest.fn(), logUnauthorizedSocketAccess: jest.fn() }));
jest.mock("../shared/project-access-overrides", () => ({ ACCESS_OVERRIDE_LEVELS: {}, resolveUserOverrideLevel: jest.fn() }));
jest.mock("../middlewares/verify-project-access", () => ({
  verifyNonGuestProjectAccess: () => (_req: unknown, _res: unknown, next: express.NextFunction) => next(),
}));

const mockQuery = (db as unknown as { query: jest.Mock }).query;
const mockCopy = copyObject as jest.Mock;
const mockDelete = deleteObject as jest.Mock;
const mockUpload = uploadBuffer as jest.Mock;

const PROJECT = "11111111-1111-4111-8111-111111111111";
const TEAM = "22222222-2222-4222-8222-222222222222";
const USER = "33333333-3333-4333-8333-333333333333";
const OTHER_USER = "77777777-7777-4777-8777-777777777777";
const TEMPLATE = "99999999-9999-4999-8999-999999999999";
const IMG_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const IMG_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const IMG_FOREIGN = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const VIDEO = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const box = { x: 0, y: 0, width: 100, height: 80, z_index: 1 };
const imageItem = (imageId: string) => ({ type: "image", ...box, data: { image_id: imageId } });
const layoutItem = (slots: Record<string, unknown>[]) => ({
  type: "layout",
  ...box,
  data: { fill: "#ffffff", layout: { preset: "grid", cols: [1, 1], rows: [1], slots, gap: 4, padding: 4, radius: 2 } },
});
// A 1x1 PNG.
const PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

describe("template items (pure helpers)", () => {
  it("finds the files of image, video and layout items", () => {
    const ids = referencedFileIds([
      imageItem(IMG_A),
      { type: "video", ...box, data: { video_id: VIDEO, poster_id: IMG_B } },
      layoutItem([{ image_id: IMG_A }, {}, { image_id: IMG_FOREIGN }]),
      layoutItem([{ image_id: "not-a-uuid" }]),
    ] as never);
    expect(ids.sort()).toEqual([IMG_A, IMG_B, IMG_FOREIGN, VIDEO].sort());
    expect(layoutSlots({ layout: "broken" })).toEqual([]);
  });

  it("without images: image and video items become empty one-slot placeholders, layout slots are emptied", () => {
    const items = withoutMedia([
      imageItem(IMG_A),
      { type: "video", ...box, data: { video_id: VIDEO, poster_id: IMG_B, video_name: "walk.mp4" } },
      layoutItem([{ image_id: IMG_A, caption: "Facade", fit: "contain" }, {}]),
      { type: "note", ...box, data: { text: "Keep me" } },
    ]);

    expect(items[0]).toEqual({ type: "layout", ...box, data: { layout: { preset: "grid", cols: [1], rows: [1], slots: [{}], gap: 0, padding: 0, radius: 0 } } });
    expect(items[1].type).toBe("layout");
    expect(layoutSlots(items[2].data)).toEqual([{ caption: "Facade" }, {}]);
    // The layout's own settings stay.
    expect(items[2].data).toMatchObject({ fill: "#ffffff", layout: { gap: 4, cols: [1, 1] } });
    expect(items[3]).toEqual({ type: "note", ...box, data: { text: "Keep me" } });
    expect(hasMedia(items)).toBe(false);
    expect(JSON.stringify(items)).not.toContain(IMG_A);
  });

  it("remaps ids and turns what has no copy into a placeholder", () => {
    const items = remapTemplateMedia(
      [imageItem(IMG_A), imageItem(IMG_FOREIGN), { type: "video", ...box, data: { video_id: VIDEO, poster_id: IMG_B } }, layoutItem([{ image_id: IMG_A }, { image_id: IMG_FOREIGN }])],
      id => ({ [IMG_A]: "new-a", [VIDEO]: "new-video" })[id]
    );
    expect(items[0].data).toEqual({ image_id: "new-a" });
    expect(items[1]).toEqual(placeholderFor(imageItem(IMG_FOREIGN)));
    // The video is kept; its poster had no copy and is dropped.
    expect(items[2].data).toEqual({ video_id: "new-video" });
    expect(layoutSlots(items[3].data)).toEqual([{ image_id: "new-a" }, {}]);
    expect(hasMedia(items)).toBe(true);
  });

  it("accepts only a small PNG or JPEG thumbnail", () => {
    expect(readThumbnail(PNG_DATA_URL)).toMatchObject({ mimeType: "image/png", extension: "png" });
    expect(readThumbnail("data:image/svg+xml;base64,AAAA")).toBeNull();
    expect(readThumbnail("data:image/png;base64,AAAA")).toBeNull();
    expect(readThumbnail(`data:image/png;base64,${Buffer.alloc(500 * 1024).toString("base64")}`)).toBeNull();
    expect(readThumbnail(undefined)).toBeNull();
  });
});

describe("team board templates API", () => {
  let server: Server;
  let baseUrl: string;
  let user: Record<string, unknown>;
  /** Rows the fake database answers with, by the query they belong to. */
  let rows: {
    templateCount: number;
    projectFiles: Record<string, unknown>[];
    template: Record<string, unknown> | null;
    templateFiles: Record<string, unknown>[];
    isManager: boolean;
    list: Record<string, unknown>[];
  };

  beforeAll(async () => {
    const app = express();
    app.use(express.json({ limit: "10mb" }));
    app.use((req, _res, next) => {
      (req as unknown as { user: Record<string, unknown> }).user = user;
      next();
    });
    app.use("/projects/:projectId/reference-board", projectReferenceBoardApiRouter);
    server = app.listen(0);
    await new Promise(resolve => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/projects/${PROJECT}/reference-board/templates`;
  });

  afterAll(async () => {
    await new Promise(resolve => server.close(resolve));
  });

  beforeEach(() => {
    jest.clearAllMocks();
    user = { id: USER, team_id: TEAM, owner: false, is_admin: false };
    rows = { templateCount: 0, projectFiles: [], template: null, templateFiles: [], isManager: false, list: [] };
    mockCopy.mockResolvedValue(true);
    mockUpload.mockResolvedValue("stored");
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("SELECT team_id FROM projects")) return { rowCount: 1, rows: [{ team_id: TEAM }] };
      if (sql.includes("COUNT(*)")) return { rowCount: 1, rows: [{ count: rows.templateCount }] };
      if (sql.includes("FROM project_reference_images")) return { rowCount: rows.projectFiles.length, rows: rows.projectFiles };
      if (sql.includes("is_manager")) return { rowCount: 1, rows: [{ is_manager: rows.isManager }] };
      if (sql.includes("FROM reference_board_template_files")) return { rowCount: rows.templateFiles.length, rows: rows.templateFiles };
      if (sql.includes("ORDER BY t.created_at DESC")) return { rowCount: rows.list.length, rows: rows.list };
      if (/^\s*SELECT[\s\S]*FROM reference_board_templates/.test(sql)) {
        return rows.template ? { rowCount: 1, rows: [rows.template] } : { rowCount: 0, rows: [] };
      }
      return { rowCount: 1, rows: [] };
    });
  });

  const queries = (pattern: RegExp) => mockQuery.mock.calls.filter(([sql]) => pattern.test(sql));
  const post = (path: string, body: unknown, method = "POST") =>
    fetch(`${baseUrl}${path}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  it("save with images: copies only this project's files into the template's own storage and remaps the items", async () => {
    rows.projectFiles = [
      { id: IMG_A, storage_key: `root/${TEAM}/projects/${PROJECT}/reference/${IMG_A}.png`, mime_type: "image/png", size: 1000 },
      { id: VIDEO, storage_key: `root/${TEAM}/projects/${PROJECT}/reference/${VIDEO}.mp4`, mime_type: "video/mp4", size: 5000 },
    ];
    rows.template = { id: TEMPLATE, name: "Lobby", created_by: USER };

    const res = await post("", {
      name: "  Lobby  ",
      description: "Lobby mood",
      include_images: true,
      thumbnail: PNG_DATA_URL,
      items: [
        { id: IMG_B, ...imageItem(IMG_A) },
        imageItem(IMG_FOREIGN),
        { type: "video", ...box, data: { video_id: VIDEO } },
        layoutItem([{ image_id: IMG_A }, {}]),
      ],
    });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.done).toBe(true);
    expect(body.body.can_manage).toBe(true);
    // The files are looked up in this project only.
    const [, fileParams] = queries(/FROM project_reference_images/)[0];
    expect(fileParams[0]).toBe(PROJECT);
    // Two files exist here: two copies, under the team's template folder.
    expect(mockCopy).toHaveBeenCalledTimes(2);
    for (const [source, destination] of mockCopy.mock.calls) {
      expect(source).toContain(`/projects/${PROJECT}/reference/`);
      expect(destination).toMatch(new RegExp(`^root/${TEAM}/reference-board-templates/[0-9a-f-]{36}/[0-9a-f-]{36}\\.(png|mp4)$`));
    }
    expect(mockUpload).toHaveBeenCalledTimes(1);

    const [, insertParams] = queries(/INSERT INTO reference_board_templates/)[0];
    const [, teamId, name, description, itemsJson, itemCount, withMedia, thumbnailKey, createdBy] = insertParams;
    expect([teamId, name, description, itemCount, withMedia, createdBy]).toEqual([TEAM, "Lobby", "Lobby mood", 4, true, USER]);
    expect(thumbnailKey).toMatch(/thumbnail\.png$/);
    const saved = JSON.parse(itemsJson);
    // No id of the source board is left: neither item ids nor file ids.
    expect(itemsJson).not.toContain(IMG_A);
    expect(itemsJson).not.toContain(IMG_B);
    expect(itemsJson).not.toContain(VIDEO);
    expect(saved[0].data.image_id).toMatch(/^[0-9a-f-]{36}$/);
    // A picture of another project is not copied: a placeholder takes its place.
    expect(saved[1].type).toBe("layout");
    expect(saved[2].data.video_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(saved[3].data.layout.slots[0].image_id).toBe(saved[0].data.image_id);
    expect(queries(/INSERT INTO reference_board_template_files/)).toHaveLength(1);
  });

  it("save without images: nothing is copied and pictures become placeholders", async () => {
    rows.template = { id: TEMPLATE, name: "Empty grid", created_by: USER };

    const res = await post("", { name: "Empty grid", include_images: false, items: [imageItem(IMG_A), layoutItem([{ image_id: IMG_B }, {}])] });

    expect((await res.json()).done).toBe(true);
    expect(mockCopy).not.toHaveBeenCalled();
    expect(queries(/FROM project_reference_images/)).toHaveLength(0);
    const [, insertParams] = queries(/INSERT INTO reference_board_templates/)[0];
    const saved = JSON.parse(insertParams[4]);
    expect(saved[0].type).toBe("layout");
    expect(saved[1].data.layout.slots).toEqual([{}, {}]);
    expect(insertParams[6]).toBe(false);
  });

  it("refuses a bad name, no items, too much media and a full team", async () => {
    expect((await post("", { name: "", items: [imageItem(IMG_A)] })).status).toBe(400);
    expect((await post("", { name: "x".repeat(121), items: [imageItem(IMG_A)] })).status).toBe(400);
    expect((await post("", { name: "Ok", items: [] })).status).toBe(400);
    expect((await post("", { name: "Ok", items: [{ type: "nonsense" }] })).status).toBe(400);

    rows.projectFiles = [{ id: IMG_A, storage_key: "k", mime_type: "video/mp4", size: MAX_TEMPLATE_MEDIA_BYTES + 1 }];
    const tooLarge = await post("", { name: "Ok", items: [imageItem(IMG_A)] });
    expect(tooLarge.status).toBe(400);
    expect((await tooLarge.json()).message).toMatch(/500 MB/);

    rows.templateCount = 200;
    expect((await post("", { name: "Ok", items: [imageItem(IMG_A)] })).status).toBe(400);
    expect(mockCopy).not.toHaveBeenCalled();
    expect(queries(/INSERT INTO reference_board_templates/)).toHaveLength(0);
  });

  it("removes the copies when saving the template fails", async () => {
    rows.projectFiles = [{ id: IMG_A, storage_key: "source", mime_type: "image/png", size: 10 }];
    const answer = mockQuery.getMockImplementation() as (sql: string) => Promise<unknown>;
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO reference_board_templates")) throw new Error("database is down");
      return answer(sql);
    });

    const res = await post("", { name: "Lobby", items: [imageItem(IMG_A)] });

    expect((await res.json()).done).toBe(false);
    expect(mockCopy).toHaveBeenCalledTimes(1);
    expect(mockDelete).toHaveBeenCalledWith(mockCopy.mock.calls[0][1]);
  });

  it("lists the team's templates and says which ones the caller may manage", async () => {
    rows.list = [
      { id: TEMPLATE, name: "Mine", created_by: USER },
      { id: IMG_A, name: "Somebody else's", created_by: OTHER_USER },
    ];

    const body = await (await fetch(`${baseUrl}?search=lob`)).json();

    expect(body.body.map((row: { can_manage: boolean }) => row.can_manage)).toEqual([true, false]);
    const [sql, params] = queries(/ORDER BY t\.created_at DESC/)[0];
    expect(sql).toMatch(/WHERE t\.team_id = \$1/);
    expect(params).toEqual([TEAM, "lob"]);

    rows.isManager = true;
    const asManager = await (await fetch(baseUrl)).json();
    expect(asManager.body.map((row: { can_manage: boolean }) => row.can_manage)).toEqual([true, true]);
  });

  it("insert: copies the template's files into the project and returns items pointing at the copies", async () => {
    rows.template = { items: [imageItem(IMG_A), layoutItem([{ image_id: IMG_A }, { image_id: IMG_B }])] };
    rows.templateFiles = [{ id: IMG_A, storage_key: "tpl/a.png", mime_type: "image/png", size: 10 }];

    const res = await post(`/${TEMPLATE}/insert`, {});
    const body = await res.json();

    expect(body.done).toBe(true);
    // Only templates of this project's team can be inserted.
    const [, templateParams] = queries(/SELECT items FROM reference_board_templates/)[0];
    expect(templateParams).toEqual([TEMPLATE, TEAM]);
    expect(mockCopy).toHaveBeenCalledTimes(1);
    expect(mockCopy.mock.calls[0][0]).toBe("tpl/a.png");
    expect(mockCopy.mock.calls[0][1]).toMatch(new RegExp(`^root/${TEAM}/projects/${PROJECT}/reference/[0-9a-f-]{36}\\.png$`));
    const [, imageParams] = queries(/INSERT INTO project_reference_images/)[0];
    expect(imageParams.slice(1)).toEqual([PROJECT, TEAM, USER]);
    const newId = JSON.parse(imageParams[0])[0].id;
    expect(body.body.items[0].data.image_id).toBe(newId);
    // The file without a copy leaves an empty slot.
    expect(body.body.items[1].data.layout.slots).toEqual([{ image_id: newId }, {}]);
  });

  it("insert, rename and delete answer 404 for a template of another team", async () => {
    rows.template = null;
    expect((await post(`/${TEMPLATE}/insert`, {})).status).toBe(404);
    expect((await post(`/${TEMPLATE}`, { name: "New" }, "PUT")).status).toBe(404);
    expect((await post(`/${TEMPLATE}`, {}, "DELETE")).status).toBe(404);
    expect(mockCopy).not.toHaveBeenCalled();
    expect(queries(/^\s*(UPDATE|DELETE)/)).toHaveLength(0);
  });

  it("rename and delete: the author, Owners/Admins and Project Managers only", async () => {
    rows.template = { created_by: OTHER_USER, thumbnail_key: "tpl/thumbnail.png" };
    rows.templateFiles = [{ storage_key: "tpl/a.png" }];

    // A plain member who is not the author.
    expect((await post(`/${TEMPLATE}`, { name: "New" }, "PUT")).status).toBe(403);
    expect((await post(`/${TEMPLATE}`, {}, "DELETE")).status).toBe(403);
    expect(queries(/^\s*(UPDATE|DELETE)/)).toHaveLength(0);
    expect(mockDelete).not.toHaveBeenCalled();

    // A Project Manager.
    rows.isManager = true;
    expect((await post(`/${TEMPLATE}`, { name: "New" }, "PUT")).status).toBe(200);
    rows.isManager = false;

    // An Admin of the team.
    user = { id: USER, team_id: TEAM, is_admin: true };
    expect((await post(`/${TEMPLATE}`, {}, "DELETE")).status).toBe(200);
    expect(mockDelete).toHaveBeenCalledWith("tpl/a.png");
    expect(mockDelete).toHaveBeenCalledWith("tpl/thumbnail.png");

    // The author.
    jest.clearAllMocks();
    user = { id: OTHER_USER, team_id: TEAM };
    expect((await post(`/${TEMPLATE}`, { name: "Renamed" }, "PUT")).status).toBe(200);
    const [, updateParams] = queries(/^\s*UPDATE reference_board_templates/)[0];
    expect(updateParams).toEqual(["Renamed", null, TEMPLATE, TEAM]);
  });
});
