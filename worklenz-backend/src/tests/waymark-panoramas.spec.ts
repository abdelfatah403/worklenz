/**
 * Images and files of Waymark nodes: what is accepted, the 3 GB file cap, and that a file can only
 * be read through the project that owns it. The database and the storage are mocked; uploads are
 * real temporary files, as multer writes them.
 */

jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn(), pool: { connect: jest.fn() } },
}));
jest.mock("../shared/utils", () => ({ log_error: jest.fn() }));
jest.mock("../shared/storage", () => ({
  getRootDir: () => "local-server",
  uploadFile: jest.fn(),
  getObjectSize: jest.fn(),
  getObjectStream: jest.fn(),
  deleteObject: jest.fn(),
}));

import fs from "fs";
import os from "os";
import path from "path";
import { Readable, Writable } from "stream";
import db from "../config/db";
import { deleteObject, getObjectStream, uploadFile } from "../shared/storage";
import ProjectWaymarkMediaController from "../controllers/project-waymark-media-controller";
import { MAX_FILE_BYTES, panoramaImageCount, sniffPanoramaImageType } from "../shared/waymark/waymark-panorama";
import { createMockRequest, createMockResponse } from "./utils/express-mock";
import { createQueryResult } from "./utils/db-mock";

const mockedQuery = db.query as jest.Mock;
const mockedUpload = uploadFile as jest.Mock;
const mockedStream = getObjectStream as jest.Mock;

const PROJECT = "00000000-0000-4000-8000-0000000000a1";
const PANORAMA = "00000000-0000-4000-8000-0000000000c1";

const jpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32)]);

/** A file as multer leaves it: on disk. `size` may claim more than is written (to test the caps). */
function file(content: Buffer, size = content.length) {
  const filePath = path.join(os.tmpdir(), `waymark-spec-${Math.random().toString(36).slice(2)}`);
  fs.writeFileSync(filePath, content);
  return { path: filePath, size } as Express.Multer.File;
}

const upload = (mode: string, files: Express.Multer.File[]) => {
  const req = createMockRequest({ params: { projectId: PROJECT }, body: { mode } });
  req.files = files;
  return req;
};

/** A response that can be streamed into, recording its headers. */
function streamResponse() {
  const headers: Record<string, string> = {};
  const res = Object.assign(new Writable({ write: (_c, _e, done) => done() }), {
    statusCode: 200,
    headers,
    setHeader: (name: string, value: string) => { headers[name] = value; },
    status(code: number) { this.statusCode = code; return this; },
    send: jest.fn(),
  });
  return res;
}

describe("Waymark image rules", () => {
  it("needs one image, or six for a cube, or one file", () => {
    expect(panoramaImageCount("equirectangular")).toBe(1);
    expect(panoramaImageCount("cube")).toBe(6);
    expect(panoramaImageCount("file")).toBe(1);
    expect(panoramaImageCount("video")).toBe(0);
  });

  it("recognises images by their first bytes, not by their name", () => {
    expect(sniffPanoramaImageType(jpeg())).toBe("image/jpeg");
    expect(sniffPanoramaImageType(Buffer.from("<html><script>alert(1)</script></html>"))).toBeNull();
  });
});

describe("Waymark upload", () => {
  it("stores an image under the project and removes the temporary file", async () => {
    mockedQuery
      .mockResolvedValueOnce(createQueryResult([{ team_id: "team-1" }]))
      .mockResolvedValueOnce(createQueryResult([]));
    mockedUpload.mockResolvedValueOnce(true);
    const image = file(jpeg());
    const res = createMockResponse();
    await ProjectWaymarkMediaController.createPanorama(upload("equirectangular", [image]), res);
    expect(res.statusCode).toBe(201);
    expect(mockedUpload.mock.calls[0][2]).toContain(`team-1/projects/${PROJECT}/waymark/`);
    expect(fs.existsSync(image.path)).toBe(false);
  });

  it("refuses a wrong number of images and a file that is not an image", async () => {
    const few = createMockResponse();
    await ProjectWaymarkMediaController.createPanorama(upload("cube", [file(jpeg())]), few);
    expect(few.statusCode).toBe(400);
    const notImage = createMockResponse();
    await ProjectWaymarkMediaController.createPanorama(upload("image", [file(Buffer.from("<html>not an image</html>"))]), notImage);
    expect(notImage.statusCode).toBe(400);
    expect(mockedUpload).not.toHaveBeenCalled();
  });

  it("keeps any file as it is, under a safe name, and allows it up to 3 GB", async () => {
    mockedQuery
      .mockResolvedValueOnce(createQueryResult([{ team_id: "team-1" }]))
      .mockResolvedValueOnce(createQueryResult([]));
    mockedUpload.mockResolvedValueOnce(true);
    const req = upload("file", [file(Buffer.from("<html><script>alert(1)</script></html>"), MAX_FILE_BYTES)]);
    req.body.names = JSON.stringify(["../a/b\\c.html"]);
    const res = createMockResponse();
    await ProjectWaymarkMediaController.createPanorama(req, res);
    expect(res.statusCode).toBe(201);
    expect(mockedUpload.mock.calls[0][1]).toBe("application/octet-stream");
    expect(mockedUpload.mock.calls[0][2]).toMatch(/-0\.bin$/);
    expect(mockedQuery.mock.calls[1][1][4]).toEqual(["..abc.html"]);
  });

  it("refuses a file over 3 GB and images over 72 MB", async () => {
    const big = createMockResponse();
    await ProjectWaymarkMediaController.createPanorama(upload("file", [file(Buffer.from("x"), MAX_FILE_BYTES + 1)]), big);
    expect(big.statusCode).toBe(400);
    const image = createMockResponse();
    await ProjectWaymarkMediaController.createPanorama(upload("image", [file(jpeg(), 73 * 1024 * 1024)]), image);
    expect(image.statusCode).toBe(400);
    expect(mockedUpload).not.toHaveBeenCalled();
  });

  it("removes what it already stored when the record cannot be saved", async () => {
    mockedQuery
      .mockResolvedValueOnce(createQueryResult([{ team_id: "team-1" }]))
      .mockRejectedValueOnce(new Error("insert failed"));
    mockedUpload.mockResolvedValueOnce(true);
    const res = createMockResponse();
    await ProjectWaymarkMediaController.createPanorama(upload("image", [file(jpeg())]), res);
    expect(res.body?.done).toBe(false);
    expect(deleteObject).toHaveBeenCalledTimes(1);
  });
});

describe("Waymark read", () => {
  it("looks the file up inside the project of the URL", async () => {
    mockedQuery.mockResolvedValueOnce(createQueryResult([]));
    const res = createMockResponse();
    await ProjectWaymarkMediaController.panoramaImage(
      createMockRequest({ params: { projectId: PROJECT, panoramaId: PANORAMA, index: "0" } }),
      res
    );
    expect(res.statusCode).toBe(404);
    expect(mockedQuery.mock.calls[0][1]).toEqual([PANORAMA, PROJECT]);
  });

  it("streams an image with its real type", async () => {
    mockedQuery.mockResolvedValueOnce(
      createQueryResult([{ mode: "image", mime_types: ["image/jpeg"], storage_keys: ["k/0.jpg"], size: 4 }])
    );
    mockedStream.mockResolvedValueOnce(Readable.from([Buffer.from("abcd")]));
    const res = streamResponse();
    await ProjectWaymarkMediaController.panoramaImage(
      createMockRequest({ params: { projectId: PROJECT, panoramaId: PANORAMA, index: "0" } }),
      res as never
    );
    expect(res.headers["Content-Type"]).toBe("image/jpeg");
    expect(res.headers["Content-Length"]).toBe("4");
  });

  it("serves any file only as a download, and supports ranges for large ones", async () => {
    mockedQuery.mockResolvedValueOnce(
      createQueryResult([{ mode: "file", mime_types: ["application/octet-stream"], names: ["report.pdf"], storage_keys: ["k/0.bin"], size: 1000 }])
    );
    mockedStream.mockResolvedValueOnce(Readable.from([Buffer.alloc(100)]));
    const res = streamResponse();
    await ProjectWaymarkMediaController.panoramaImage(
      createMockRequest({ params: { projectId: PROJECT, panoramaId: PANORAMA, index: "0" }, headers: { range: "bytes=0-99" } }),
      res as never
    );
    expect(res.statusCode).toBe(206);
    expect(res.headers["Content-Range"]).toBe("bytes 0-99/1000");
    expect(res.headers["Content-Type"]).toBe("application/octet-stream");
    expect(res.headers["Content-Disposition"]).toBe("attachment; filename*=UTF-8''report.pdf");
    expect(res.headers["Content-Security-Policy"]).toBe("sandbox");
    expect(mockedStream.mock.calls[0][1]).toEqual({ start: 0, end: 99 });
  });

  it("refuses an index outside the six faces and a malformed id without a query", async () => {
    const res = createMockResponse();
    await ProjectWaymarkMediaController.panoramaImage(
      createMockRequest({ params: { projectId: PROJECT, panoramaId: PANORAMA, index: "9" } }),
      res
    );
    expect(res.statusCode).toBe(404);
    const bad = createMockResponse();
    await ProjectWaymarkMediaController.panoramaManifest(createMockRequest({ params: { projectId: PROJECT, panoramaId: "../x" } }), bad);
    expect(bad.statusCode).toBe(404);
    expect(mockedQuery).not.toHaveBeenCalled();
  });
});
