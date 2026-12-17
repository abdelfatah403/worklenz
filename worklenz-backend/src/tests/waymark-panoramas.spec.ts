/**
 * Images of Waymark nodes: what is accepted, and that an image can only be read through the
 * project that owns it. The database and the storage are mocked.
 */

jest.mock("../config/db", () => ({
  __esModule: true,
  default: { query: jest.fn(), pool: { connect: jest.fn() } },
}));
jest.mock("../shared/utils", () => ({ log_error: jest.fn() }));
jest.mock("../shared/storage", () => ({
  getRootDir: () => "local-server",
  uploadBuffer: jest.fn(),
  getObjectBuffer: jest.fn(),
  deleteObject: jest.fn(),
}));

import db from "../config/db";
import { deleteObject, getObjectBuffer, uploadBuffer } from "../shared/storage";
import ProjectWaymarkMediaController from "../controllers/project-waymark-media-controller";
import { panoramaImageCount, sniffPanoramaImageType } from "../shared/waymark/waymark-panorama";
import { createMockRequest, createMockResponse } from "./utils/express-mock";
import { createQueryResult } from "./utils/db-mock";

const mockedQuery = db.query as jest.Mock;
const mockedUpload = uploadBuffer as jest.Mock;
const mockedRead = getObjectBuffer as jest.Mock;

const PROJECT = "00000000-0000-4000-8000-0000000000a1";
const PANORAMA = "00000000-0000-4000-8000-0000000000c1";

const jpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32)]);
const file = (buffer: Buffer) => ({ buffer, size: buffer.length }) as Express.Multer.File;

/** A request with uploaded files (the shared mock helper does not carry them). */
const upload = (mode: string, files: Express.Multer.File[]) => {
  const req = createMockRequest({ params: { projectId: PROJECT }, body: { mode } });
  req.files = files;
  return req;
};

describe("Waymark image rules", () => {
  it("needs one image, or six for a cube", () => {
    expect(panoramaImageCount("equirectangular")).toBe(1);
    expect(panoramaImageCount("image")).toBe(1);
    expect(panoramaImageCount("cube")).toBe(6);
    expect(panoramaImageCount("file")).toBe(1);
    expect(panoramaImageCount("video")).toBe(0);
    expect(panoramaImageCount(undefined)).toBe(0);
  });

  it("recognises images by their first bytes, not by their name", () => {
    expect(sniffPanoramaImageType(jpeg())).toBe("image/jpeg");
    expect(sniffPanoramaImageType(Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(8)]))).toBe("image/png");
    expect(sniffPanoramaImageType(Buffer.from("<html><script>alert(1)</script></html>"))).toBeNull();
  });
});

describe("Waymark image upload", () => {
  it("stores one image under the project and records it", async () => {
    mockedQuery
      .mockResolvedValueOnce(createQueryResult([{ team_id: "team-1" }]))
      .mockResolvedValueOnce(createQueryResult([]));
    mockedUpload.mockResolvedValueOnce("url");
    const res = createMockResponse();
    await ProjectWaymarkMediaController.createPanorama(
      upload("equirectangular", [file(jpeg())]),
      res
    );
    expect(res.statusCode).toBe(201);
    expect(res.body.body.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(mockedUpload.mock.calls[0][2]).toContain(`team-1/projects/${PROJECT}/waymark/`);
  });

  it("refuses a wrong number of images and a file that is not an image", async () => {
    const few = createMockResponse();
    await ProjectWaymarkMediaController.createPanorama(
      upload("cube", [file(jpeg())]),
      few
    );
    expect(few.statusCode).toBe(400);

    const notImage = createMockResponse();
    await ProjectWaymarkMediaController.createPanorama(
      upload("image", [file(Buffer.from("<html>not an image at all</html>"))]),
      notImage
    );
    expect(notImage.statusCode).toBe(400);
    expect(mockedUpload).not.toHaveBeenCalled();
  });

  it("keeps any file as it is, under a safe name, and never trusts its type", async () => {
    mockedQuery
      .mockResolvedValueOnce(createQueryResult([{ team_id: "team-1" }]))
      .mockResolvedValueOnce(createQueryResult([]));
    mockedUpload.mockResolvedValueOnce("url");
    const req = upload("file", [file(Buffer.from("<html><script>alert(1)</script></html>"))]);
    req.body.names = JSON.stringify(["../a/b\\c.html"]);
    const res = createMockResponse();
    await ProjectWaymarkMediaController.createPanorama(req, res);
    expect(res.statusCode).toBe(201);
    expect(mockedUpload.mock.calls[0][1]).toBe("application/octet-stream");
    expect(mockedUpload.mock.calls[0][2]).toMatch(/-0\.bin$/);
    const saved = mockedQuery.mock.calls[1][1];
    expect(saved[3]).toEqual(["application/octet-stream"]);
    expect(saved[4]).toEqual(["..abc.html"]);
  });

  it("serves a file only as a download", async () => {
    mockedQuery.mockResolvedValueOnce(
      createQueryResult([
        { mode: "file", mime_types: ["application/octet-stream"], names: ["report.pdf"], storage_keys: ["k/0.bin"] },
      ])
    );
    mockedRead.mockResolvedValueOnce(Buffer.from("data"));
    const res = createMockResponse();
    res.setHeader = jest.fn();
    res.end = jest.fn();
    await ProjectWaymarkMediaController.panoramaImage(
      createMockRequest({ params: { projectId: PROJECT, panoramaId: PANORAMA, index: "0" } }),
      res
    );
    expect(res.setHeader).toHaveBeenCalledWith("Content-Type", "application/octet-stream");
    expect(res.setHeader).toHaveBeenCalledWith("Content-Disposition", "attachment; filename*=UTF-8''report.pdf");
    expect(res.setHeader).toHaveBeenCalledWith("Content-Security-Policy", "sandbox");
  });

  it("removes what it already stored when the record cannot be saved", async () => {
    mockedQuery
      .mockResolvedValueOnce(createQueryResult([{ team_id: "team-1" }]))
      .mockRejectedValueOnce(new Error("insert failed"));
    mockedUpload.mockResolvedValueOnce("url");
    const res = createMockResponse();
    await ProjectWaymarkMediaController.createPanorama(
      upload("image", [file(jpeg())]),
      res
    );
    expect(res.body?.done).toBe(false);
    expect(deleteObject).toHaveBeenCalledTimes(1);
  });
});

describe("Waymark image read", () => {
  it("looks the image up inside the project of the URL", async () => {
    mockedQuery.mockResolvedValueOnce(createQueryResult([]));
    const res = createMockResponse();
    await ProjectWaymarkMediaController.panoramaImage(
      createMockRequest({ params: { projectId: PROJECT, panoramaId: PANORAMA, index: "0" } }),
      res
    );
    expect(res.statusCode).toBe(404);
    expect(mockedQuery.mock.calls[0][1]).toEqual([PANORAMA, PROJECT]);
  });

  it("serves the stored bytes with their real type", async () => {
    mockedQuery.mockResolvedValueOnce(
      createQueryResult([{ mime_types: ["image/jpeg"], storage_keys: ["k/0.jpg"] }])
    );
    mockedRead.mockResolvedValueOnce(jpeg());
    const res = createMockResponse();
    res.setHeader = jest.fn();
    res.end = jest.fn();
    await ProjectWaymarkMediaController.panoramaImage(
      createMockRequest({ params: { projectId: PROJECT, panoramaId: PANORAMA, index: "0" } }),
      res
    );
    expect(res.setHeader).toHaveBeenCalledWith("Content-Type", "image/jpeg");
    expect(res.setHeader).toHaveBeenCalledWith("X-Content-Type-Options", "nosniff");
  });

  it("refuses an index outside the six faces and a malformed id without a query", async () => {
    const res = createMockResponse();
    await ProjectWaymarkMediaController.panoramaImage(
      createMockRequest({ params: { projectId: PROJECT, panoramaId: PANORAMA, index: "9" } }),
      res
    );
    expect(res.statusCode).toBe(404);
    const bad = createMockResponse();
    await ProjectWaymarkMediaController.panoramaManifest(
      createMockRequest({ params: { projectId: PROJECT, panoramaId: "../x" } }),
      bad
    );
    expect(bad.statusCode).toBe(404);
    expect(mockedQuery).not.toHaveBeenCalled();
  });
});
