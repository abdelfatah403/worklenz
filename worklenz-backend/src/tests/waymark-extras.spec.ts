/**
 * Waymark, second part: node authors, website copies (paths and sandbox headers) and copying the
 * Waymark tab with a project. The database and storage are mocked.
 */

jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn(), pool: { connect: jest.fn() } },
}));
jest.mock("../shared/utils", () => ({ log_error: jest.fn() }));
jest.mock("../shared/storage", () => ({
  getRootDir: () => "local-server",
  uploadFile: jest.fn(),
  uploadBuffer: jest.fn(),
  getObjectBuffer: jest.fn(),
  getObjectSize: jest.fn(),
  getObjectStream: jest.fn(),
  deleteObject: jest.fn(),
}));

import { Readable, Writable } from "stream";
import db from "../config/db";
import { getObjectStream } from "../shared/storage";
import ProjectWaymarkMediaController from "../controllers/project-waymark-media-controller";
import { IWaymarkBoard, nextNodeAuthors } from "../shared/waymark/waymark-board";
import { chooseEntry, cleanSitePath, siteContentType, stripCommonFolder } from "../shared/waymark/waymark-site";
import { copyWaymarkBoards, IWaymarkFileJob } from "../services/waymark-copy.service";
import { createMockRequest } from "./utils/express-mock";
import { createQueryResult } from "./utils/db-mock";

const mockedQuery = db.query as jest.Mock;
const mockedStream = getObjectStream as jest.Mock;

const node = (id: string, title: string, x = 0) => ({ id, type: "text", x, y: 0, title, body: "", status: "unplanned" });
const board = (...nodes: Array<Record<string, unknown>>): IWaymarkBoard => ({ version: 1, title: "B", nodes, edges: [] });

describe("Waymark node authors", () => {
  it("records who added a node and who changed it, but not who only moved it", () => {
    const first = nextNodeAuthors(null, board(node("a", "One")), {}, "Kareem", "2026-12-01T00:00:00Z");
    expect(first.a).toEqual({ createdBy: "Kareem", createdAt: "2026-12-01T00:00:00Z" });

    const moved = nextNodeAuthors(board(node("a", "One")), board(node("a", "One", 300)), first, "Amr", "2026-12-02T00:00:00Z");
    expect(moved.a).toEqual(first.a);

    const edited = nextNodeAuthors(board(node("a", "One")), board(node("a", "Two")), first, "Amr", "2026-12-03T00:00:00Z");
    expect(edited.a).toEqual({ ...first.a, updatedBy: "Amr", updatedAt: "2026-12-03T00:00:00Z" });
  });

  it("forgets removed nodes", () => {
    const authors = nextNodeAuthors(null, board(node("a", "One"), node("b", "Two")), {}, "Kareem");
    expect(Object.keys(nextNodeAuthors(board(node("a", "One"), node("b", "Two")), board(node("a", "One")), authors, "X"))).toEqual(["a"]);
  });
});

describe("Waymark website copies", () => {
  it("keeps paths inside the folder", () => {
    expect(cleanSitePath("tour/./img/a.png")).toBe("tour/img/a.png");
    expect(cleanSitePath("tour\\img\\a.png")).toBe("tour/img/a.png");
    expect(cleanSitePath("../etc/passwd")).toBeNull();
    expect(cleanSitePath("a/../../b")).toBeNull();
    expect(cleanSitePath("")).toBeNull();
  });

  it("drops the picked folder's name and opens the right page", () => {
    const paths = stripCommonFolder(["Tour/index.html", "Tour/img/a.jpg"]);
    expect(paths).toEqual(["index.html", "img/a.jpg"]);
    expect(chooseEntry(paths)).toBe("index.html");
    expect(chooseEntry(["b/deep.html", "Walkthrough.html", "x.css"])).toBe("Walkthrough.html");
    expect(chooseEntry(["a.css"])).toBeNull();
    expect(stripCommonFolder(["page.html"])).toEqual(["page.html"]);
  });

  it("gives files their real content type", () => {
    expect(siteContentType("a/b.MJS")).toContain("text/javascript");
    expect(siteContentType("x.unknown")).toBe("application/octet-stream");
  });

  it("serves a file of a copy by its token, in a sandbox, readable from the copy's opaque origin", async () => {
    mockedQuery.mockResolvedValueOnce(
      createQueryResult([{ files: { "index.html": { key: "k/0", size: 5 }, "js/app.js": { key: "k/1", size: 2 } } }])
    );
    mockedStream.mockResolvedValueOnce(Readable.from([Buffer.from("ok")]));
    const headers: Record<string, string> = {};
    const res = Object.assign(new Writable({ write: (_c, _e, done) => done() }), {
      statusCode: 200,
      setHeader: (name: string, value: string) => { headers[name] = value; },
      removeHeader: jest.fn(),
      status(code: number) { this.statusCode = code; return this; },
    });
    const req = createMockRequest({ params: { token: "a".repeat(32), 0: "js/app.js" } });
    await ProjectWaymarkMediaController.serveSite(req, res as never);
    expect(res.statusCode).toBe(200);
    expect(headers["Content-Security-Policy"]).toMatch(/^sandbox /);
    expect(headers["Content-Security-Policy"]).not.toContain("allow-same-origin");
    expect(headers["Access-Control-Allow-Origin"]).toBe("*");
    expect(headers["Content-Type"]).toContain("text/javascript");
    expect(res.removeHeader).toHaveBeenCalledWith("X-Frame-Options");
  });

  it("answers 404 to an unknown token or file, and to a malformed token without a query", async () => {
    const end = jest.fn();
    const res = { status: jest.fn().mockReturnThis(), end, removeHeader: jest.fn(), setHeader: jest.fn() };
    await ProjectWaymarkMediaController.serveSite(createMockRequest({ params: { token: "bad", 0: "index.html" } }), res as never);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(mockedQuery).not.toHaveBeenCalled();

    mockedQuery.mockResolvedValueOnce(createQueryResult([]));
    await ProjectWaymarkMediaController.serveSite(createMockRequest({ params: { token: "b".repeat(32), 0: "index.html" } }), res as never);
    expect(res.status).toHaveBeenLastCalledWith(404);
  });
});

describe("Copying the Waymark tab with a project", () => {
  it("gives boards, files and website copies new ids, keeps node links and queues the files", async () => {
    const client = { query: jest.fn() };
    const SOURCE = "00000000-0000-4000-8000-0000000000a1";
    const TARGET = "00000000-0000-4000-8000-0000000000a2";
    const PANO = "00000000-0000-4000-8000-0000000000c1";
    const SITE = "00000000-0000-4000-8000-0000000000d1";
    const BOARD = "00000000-0000-4000-8000-0000000000b1";
    client.query
      .mockResolvedValueOnce(createQueryResult([{ id: PANO, mode: "file", mime_types: ["x"], names: ["a"], storage_keys: [`r/t/projects/${SOURCE}/waymark/${PANO}-0.bin`], size: 1, created_by: null }]))
      .mockResolvedValueOnce(createQueryResult([]))
      .mockResolvedValueOnce(createQueryResult([{ id: SITE, entry: "index.html", files: { "index.html": { key: `r/t/projects/${SOURCE}/waymark-sites/${SITE}/0`, size: 3 } }, size: 3, created_by: null }]))
      .mockResolvedValueOnce(createQueryResult([]))
      .mockResolvedValueOnce(createQueryResult([{ id: BOARD, board: board({ ...node("n1", "Pic"), type: "panorama", panoramaId: PANO }, { ...node("n2", "Site"), type: "showcase", showcaseId: SITE }, { ...node("n3", "Gone"), type: "panorama", panoramaId: "00000000-0000-4000-8000-0000000000ff" }), node_authors: { n1: { createdBy: "Kareem" } } }]))
      .mockResolvedValueOnce(createQueryResult([]))
      .mockResolvedValueOnce(createQueryResult([{ layout: { nodes: [{ id: BOARD, x: 1, y: 2 }] } }]))
      .mockResolvedValueOnce(createQueryResult([]));
    const jobs: IWaymarkFileJob[] = [];
    const count = await copyWaymarkBoards(client as never, SOURCE, TARGET, "user-1", jobs);

    expect(count).toBe(1);
    expect(jobs).toHaveLength(2);
    for (const job of jobs) {
      expect(job.destinationKey).toContain(TARGET);
      expect(job.destinationKey).not.toContain(PANO);
      expect(job.destinationKey).not.toContain(SITE);
    }
    const newPano = client.query.mock.calls[1][1][0];
    const newSite = client.query.mock.calls[3][1][0];
    expect(client.query.mock.calls[3][1][2]).toMatch(/^[A-Za-z0-9_-]{32}$/);
    const copied = JSON.parse(client.query.mock.calls[5][1][2]);
    expect(copied.nodes[0].panoramaId).toBe(newPano);
    expect(copied.nodes[1].showcaseId).toBe(newSite);
    expect(copied.nodes[2].panoramaId).toBeUndefined();
    expect(JSON.parse(client.query.mock.calls[5][1][3])).toEqual({ n1: { createdBy: "Kareem" } });
    const newBoard = client.query.mock.calls[5][1][0];
    expect(client.query.mock.calls[7][1][1]).toContain(newBoard);
    expect(client.query.mock.calls[7][1][1]).not.toContain(BOARD);
  });
});
