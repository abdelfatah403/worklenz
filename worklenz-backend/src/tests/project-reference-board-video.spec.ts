import fs from "fs";
import os from "os";
import path from "path";
import { AddressInfo } from "net";
import { Server } from "http";
import express from "express";

import db from "../config/db";
import { getObjectStream, uploadFile } from "../shared/storage";
import { parseRangeHeader, sniffVideoType } from "../controllers/project-reference-board-controller";
import projectReferenceBoardApiRouter from "../routes/apis/project-reference-board-api-router";

jest.mock("../config/db", () => ({ query: jest.fn() }));
jest.mock("../shared/storage", () => ({
  getRootDir: () => "test-root",
  uploadBuffer: jest.fn(),
  uploadFile: jest.fn(),
  deleteObject: jest.fn(),
  getObjectBuffer: jest.fn(),
  getObjectSize: jest.fn(),
  getObjectStream: jest.fn(),
}));
jest.mock("../shared/project-access", () => ({ getProjectAccessForRequest: jest.fn() }));
jest.mock("../shared/utils", () => ({ log_error: jest.fn() }));
// Access is decided by this middleware for every board route; here it lets a
// request through unless the test asks it to refuse.
const mockAccess = { isAllowed: true };
jest.mock("../middlewares/verify-project-access", () => ({
  verifyNonGuestProjectAccess: () => (_req: unknown, res: express.Response, next: express.NextFunction) =>
    mockAccess.isAllowed ? next() : res.status(403).send({ done: false }),
}));
// A small limit so the "too large" path can be exercised without a 3 GB upload.
jest.mock("../controllers/project-reference-board-controller", () => {
  const actual = jest.requireActual("../controllers/project-reference-board-controller");
  return { ...actual, __esModule: true, default: actual.default, MAX_REFERENCE_VIDEO_BYTES: 4096 };
});

const mockQuery = db.query as jest.Mock;
const mockUploadFile = uploadFile as jest.Mock;
const mockGetObjectStream = getObjectStream as jest.Mock;

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const VIDEO_ID = "22222222-2222-4222-8222-222222222222";

const mp4Header = (brand = "isom") =>
  Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from(`ftyp${brand}`, "latin1"), Buffer.alloc(52)]);
const webmHeader = (docType = "webm") =>
  Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x84]), Buffer.from(docType, "latin1"), Buffer.alloc(40)]);

const tempVideoFiles = () => fs.readdirSync(os.tmpdir()).filter(name => name.startsWith("worklenz-reference-video-"));

/**
 * The temporary upload is removed right after the response is sent, so the
 * check waits a moment for it rather than racing the server.
 */
const expectNoTempVideoFiles = async () => {
  for (let attempt = 0; attempt < 100 && tempVideoFiles().length; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  expect(tempVideoFiles()).toEqual([]);
};

describe("sniffVideoType", () => {
  it("recognises MP4, QuickTime and WebM by their first bytes", () => {
    expect(sniffVideoType(mp4Header("isom"))).toBe("video/mp4");
    expect(sniffVideoType(mp4Header("mp42"))).toBe("video/mp4");
    expect(sniffVideoType(mp4Header("qt  "))).toBe("video/quicktime");
    expect(sniffVideoType(webmHeader())).toBe("video/webm");
  });

  it("rejects other files, whatever the client says they are", () => {
    expect(sniffVideoType(Buffer.from("not a video at all, just text"))).toBeNull();
    expect(sniffVideoType(webmHeader("matroska"))).toBeNull();
    expect(sniffVideoType(mp4Header("M4A "))).toBeNull();
    expect(sniffVideoType(mp4Header("heic"))).toBeNull();
    expect(sniffVideoType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull();
    expect(sniffVideoType(Buffer.alloc(4))).toBeNull();
  });
});

describe("parseRangeHeader", () => {
  it("reads closed, open-ended and suffix ranges", () => {
    expect(parseRangeHeader("bytes=0-99", 1000)).toEqual({ start: 0, end: 99 });
    expect(parseRangeHeader("bytes=500-", 1000)).toEqual({ start: 500, end: 999 });
    expect(parseRangeHeader("bytes=-100", 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRangeHeader("bytes=900-5000", 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRangeHeader("bytes=-5000", 1000)).toEqual({ start: 0, end: 999 });
  });

  it("flags ranges outside the file", () => {
    expect(parseRangeHeader("bytes=1000-", 1000)).toBe("unsatisfiable");
    expect(parseRangeHeader("bytes=10-5", 1000)).toBe("unsatisfiable");
    expect(parseRangeHeader("bytes=-0", 1000)).toBe("unsatisfiable");
  });

  it("ignores missing, malformed and multi-part ranges", () => {
    expect(parseRangeHeader(undefined, 1000)).toBeNull();
    expect(parseRangeHeader("bytes=-", 1000)).toBeNull();
    expect(parseRangeHeader("items=0-5", 1000)).toBeNull();
    expect(parseRangeHeader("bytes=0-5,10-15", 1000)).toBeNull();
  });
});

describe("reference board video routes", () => {
  let server: Server;
  let baseUrl: string;
  let storedFile: string;
  const stored = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251));

  beforeAll(async () => {
    storedFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "wl-ref-video-test-")), "video.mp4");
    fs.writeFileSync(storedFile, stored);

    const app = express();
    app.use(express.json());
    app.use("/projects/:projectId/reference-board", projectReferenceBoardApiRouter);
    server = app.listen(0);
    await new Promise(resolve => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/projects/${PROJECT_ID}/reference-board`;
  });

  afterAll(async () => {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(path.dirname(storedFile), { recursive: true, force: true });
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockAccess.isAllowed = true;
    mockGetObjectStream.mockImplementation(async (_key: string, range?: { start: number; end: number }) =>
      fs.createReadStream(storedFile, range)
    );
  });

  const upload = (content: Buffer, type = "video/mp4") => {
    const form = new FormData();
    form.append("file", new Blob([content], { type }), "clip.mp4");
    return fetch(`${baseUrl}/videos`, { method: "POST", body: form });
  };

  describe("upload", () => {
    it("stores a valid video from disk and records it for the project", async () => {
      await expectNoTempVideoFiles();
      mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ team_id: "team-1" }] }).mockResolvedValueOnce({ rowCount: 1 });
      let sizeOnDisk = -1;
      mockUploadFile.mockImplementation(async (sourcePath: string) => {
        sizeOnDisk = fs.statSync(sourcePath).size;
        return true;
      });

      const res = await upload(mp4Header());
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.done).toBe(true);
      expect(body.body.mime_type).toBe("video/mp4");
      expect(sizeOnDisk).toBe(64);
      const [, mimeType, storageKey, size] = mockUploadFile.mock.calls[0];
      expect(mimeType).toBe("video/mp4");
      expect(storageKey).toBe(`test-root/team-1/projects/${PROJECT_ID}/reference/${body.body.id}.mp4`);
      expect(size).toBe(64);
      const insert = mockQuery.mock.calls[1];
      expect(insert[0]).toContain("INSERT INTO project_reference_images");
      expect(insert[1].slice(0, 6)).toEqual([body.body.id, PROJECT_ID, "team-1", storageKey, "video/mp4", 64]);
      // The temporary upload is removed once it has been stored.
      await expectNoTempVideoFiles();
    });

    it("uses the sniffed type, not the one the client declared", async () => {
      mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ team_id: "team-1" }] }).mockResolvedValueOnce({ rowCount: 1 });
      mockUploadFile.mockResolvedValue(true);
      const res = await upload(webmHeader(), "video/mp4");
      expect((await res.json()).body.mime_type).toBe("video/webm");
      expect(mockUploadFile.mock.calls[0][2]).toMatch(/\.webm$/);
    });

    it("rejects a file that is not MP4, WEBM or MOV", async () => {
      await expectNoTempVideoFiles();
      const res = await upload(Buffer.from("#!/bin/sh\necho definitely not a video file, padded".padEnd(80, ".")), "video/mp4");
      expect(res.status).toBe(400);
      expect((await res.json()).message).toBe("Only MP4, WEBM or MOV videos are allowed");
      expect(mockUploadFile).not.toHaveBeenCalled();
      expect(mockQuery).not.toHaveBeenCalled();
      await expectNoTempVideoFiles();
    });

    it("rejects a video over the size limit", async () => {
      await expectNoTempVideoFiles();
      const res = await upload(Buffer.concat([mp4Header(), Buffer.alloc(8192)]));
      expect(res.status).toBe(400);
      expect((await res.json()).message).toBe("Max video size is 3 GB.");
      expect(mockUploadFile).not.toHaveBeenCalled();
      await expectNoTempVideoFiles();
    });

    it("rejects a request without a file", async () => {
      const res = await fetch(`${baseUrl}/videos`, { method: "POST", body: new FormData() });
      expect(res.status).toBe(400);
      expect(mockUploadFile).not.toHaveBeenCalled();
    });

    it("reports a storage failure and records nothing", async () => {
      mockQuery.mockResolvedValueOnce({ rowCount: 1, rows: [{ team_id: "team-1" }] });
      mockUploadFile.mockResolvedValue(false);
      const res = await upload(mp4Header());
      expect(res.status).toBe(500);
      expect(mockQuery).toHaveBeenCalledTimes(1);
    });

    it("is refused without project access, before anything is stored", async () => {
      await expectNoTempVideoFiles();
      mockAccess.isAllowed = false;
      const res = await upload(mp4Header());
      expect(res.status).toBe(403);
      expect(mockUploadFile).not.toHaveBeenCalled();
      await expectNoTempVideoFiles();
    });
  });

  describe("serving", () => {
    const videoRow = (overrides = {}) => ({
      rowCount: 1,
      rows: [{ storage_key: "key/video.mp4", mime_type: "video/mp4", size: String(stored.length), ...overrides }],
    });

    it("sends the whole file when no range is asked for", async () => {
      mockQuery.mockResolvedValueOnce(videoRow());
      const res = await fetch(`${baseUrl}/videos/${VIDEO_ID}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("accept-ranges")).toBe("bytes");
      expect(res.headers.get("content-type")).toBe("video/mp4");
      expect(res.headers.get("content-length")).toBe("1000");
      expect(Buffer.from(await res.arrayBuffer()).equals(stored)).toBe(true);
      expect(mockQuery.mock.calls[0][1]).toEqual([VIDEO_ID, PROJECT_ID]);
      expect(mockGetObjectStream).toHaveBeenCalledWith("key/video.mp4", undefined);
    });

    it("answers a range request with 206 and only those bytes", async () => {
      mockQuery.mockResolvedValueOnce(videoRow());
      const res = await fetch(`${baseUrl}/videos/${VIDEO_ID}`, { headers: { Range: "bytes=100-199" } });
      expect(res.status).toBe(206);
      expect(res.headers.get("content-range")).toBe("bytes 100-199/1000");
      expect(res.headers.get("content-length")).toBe("100");
      expect(Buffer.from(await res.arrayBuffer()).equals(stored.subarray(100, 200))).toBe(true);
      expect(mockGetObjectStream).toHaveBeenCalledWith("key/video.mp4", { start: 100, end: 199 });
    });

    it("answers open-ended and suffix ranges", async () => {
      mockQuery.mockResolvedValueOnce(videoRow());
      const open = await fetch(`${baseUrl}/videos/${VIDEO_ID}`, { headers: { Range: "bytes=990-" } });
      expect(open.status).toBe(206);
      expect(open.headers.get("content-range")).toBe("bytes 990-999/1000");
      expect(Buffer.from(await open.arrayBuffer()).equals(stored.subarray(990))).toBe(true);

      mockQuery.mockResolvedValueOnce(videoRow());
      const suffix = await fetch(`${baseUrl}/videos/${VIDEO_ID}`, { headers: { Range: "bytes=-10" } });
      expect(suffix.status).toBe(206);
      expect(suffix.headers.get("content-range")).toBe("bytes 990-999/1000");
    });

    it("answers 416 for a range past the end of the file", async () => {
      mockQuery.mockResolvedValueOnce(videoRow());
      const res = await fetch(`${baseUrl}/videos/${VIDEO_ID}`, { headers: { Range: "bytes=5000-" } });
      expect(res.status).toBe(416);
      expect(res.headers.get("content-range")).toBe("bytes */1000");
      expect(mockGetObjectStream).not.toHaveBeenCalled();
    });

    it("answers 404 for an unknown video, another project's video, or an image id", async () => {
      mockQuery.mockResolvedValueOnce({ rowCount: 0, rows: [] });
      expect((await fetch(`${baseUrl}/videos/${VIDEO_ID}`)).status).toBe(404);

      mockQuery.mockResolvedValueOnce(videoRow({ mime_type: "image/png" }));
      expect((await fetch(`${baseUrl}/videos/${VIDEO_ID}`)).status).toBe(404);
      expect(mockGetObjectStream).not.toHaveBeenCalled();
    });

    it("answers 404 when the stored file is gone", async () => {
      mockQuery.mockResolvedValueOnce(videoRow());
      mockGetObjectStream.mockResolvedValueOnce(null);
      expect((await fetch(`${baseUrl}/videos/${VIDEO_ID}`)).status).toBe(404);
    });

    it("rejects a malformed id without querying", async () => {
      const res = await fetch(`${baseUrl}/videos/not-a-uuid`);
      expect(res.status).toBe(400);
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it("is refused without project access", async () => {
      mockAccess.isAllowed = false;
      const res = await fetch(`${baseUrl}/videos/${VIDEO_ID}`);
      expect(res.status).toBe(403);
      expect(mockQuery).not.toHaveBeenCalled();
    });
  });

  describe("items", () => {
    it("accepts a video item", async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ id: VIDEO_ID }] });
      const res = await fetch(`${baseUrl}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: [{ id: VIDEO_ID, type: "video", x: 1, y: 2, width: 640, height: 360, z_index: 3, data: { video_id: VIDEO_ID } }],
        }),
      });
      expect(res.status).toBe(200);
      const rows = JSON.parse(mockQuery.mock.calls[0][1][0]);
      expect(rows[0]).toMatchObject({ type: "video", width: 640, height: 360, data: { video_id: VIDEO_ID } });
    });

    it("keeps videos and their posters when unused files are purged", async () => {
      mockQuery.mockResolvedValue({ rows: [] });
      await fetch(baseUrl);
      const purge = mockQuery.mock.calls.map(call => call[0] as string).find(sql => sql.includes("DELETE FROM project_reference_images"));
      expect(purge).toContain("i.data->>'image_id'");
      expect(purge).toContain("i.data->>'video_id'");
      expect(purge).toContain("i.data->>'poster_id'");
    });
  });
});
