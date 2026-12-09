import { AddressInfo } from "net";
import { Server } from "http";
import { PassThrough, Readable, Writable } from "stream";
import { inflateRawSync } from "zlib";
import compression from "compression";
import express from "express";

import db from "../config/db";
import { getObjectSize, getObjectStream } from "../shared/storage";
import { log_error } from "../shared/utils";
import projectReferenceBoardApiRouter from "../routes/apis/project-reference-board-api-router";
import {
  attachmentContentDisposition,
  IReferenceBoardFileRow,
  IReferenceBoardItemRow,
  referenceBoardZipFileName,
  referencedFileIds,
  streamReferenceBoardZip,
} from "../services/reference-board/reference-board-export.service";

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
// Access is decided by this middleware for every board route; here it lets a request through unless
// the test asks it to refuse. The arguments it was built with are kept on the middleware itself.
const mockAccess = { isAllowed: true };
jest.mock("../middlewares/verify-project-access", () => ({
  verifyNonGuestProjectAccess: (...guardArgs: unknown[]) =>
    Object.assign(
      (_req: unknown, res: express.Response, next: express.NextFunction) =>
        mockAccess.isAllowed ? next() : res.status(403).send({ done: false }),
      { guardArgs }
    ),
}));

const mockQuery = db.query as jest.Mock;
const mockGetObjectSize = getObjectSize as jest.Mock;
const mockGetObjectStream = getObjectStream as jest.Mock;
const mockLogError = log_error as jest.Mock;

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_PROJECT_ID = "99999999-9999-4999-8999-999999999999";
const fileId = (n: number) => `${String(n).padStart(8, "0")}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`;
const IMAGE_ID = fileId(1);
const VIDEO_ID = fileId(2);
const POSTER_ID = fileId(3);

const keyOf = (id: string) => `store/${id}`;
const file = (id: string, mimeType: string): IReferenceBoardFileRow => ({
  id,
  storage_key: keyOf(id),
  mime_type: mimeType,
});

/** A board item row as the database returns it, with the columns an export must not copy. */
const item = (type: string, data: Record<string, unknown>, overrides: Partial<IReferenceBoardItemRow> = {}) => ({
  id: "77777777-7777-4777-8777-777777777777",
  type,
  x: 10,
  y: 20,
  width: 300,
  height: 200,
  z_index: 0,
  data,
  created_by: "88888888-8888-4888-8888-888888888888",
  created_at: "2026-12-01T10:00:00.000Z",
  updated_at: "2026-12-01T10:00:00.000Z",
  ...overrides,
});

/** Content that differs from file to file and from byte to byte. */
const bytes = (length: number, seed = 1) => Buffer.from(Array.from({ length }, (_, i) => (i * 7 + seed * 31) % 251));

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

const crc32 = (data: Buffer): number => {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
};

interface IZipEntry {
  name: string;
  /** 0 = stored, 8 = deflated. */
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  offset: number;
}

const EOCD_SIGNATURE = Buffer.from([0x50, 0x4b, 0x05, 0x06]);

/** The entries of a complete ZIP, read from its central directory. Throws when the ZIP has no end record. */
const readZipEntries = (zip: Buffer): IZipEntry[] => {
  const eocd = zip.lastIndexOf(EOCD_SIGNATURE);
  if (eocd < 0) throw new Error("ZIP has no end record");
  const count = zip.readUInt16LE(eocd + 10);
  let at = zip.readUInt32LE(eocd + 16);
  const entries: IZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error("Invalid ZIP directory");
    const nameLength = zip.readUInt16LE(at + 28);
    entries.push({
      name: zip.subarray(at + 46, at + 46 + nameLength).toString("utf8"),
      method: zip.readUInt16LE(at + 10),
      crc: zip.readUInt32LE(at + 16),
      compressedSize: zip.readUInt32LE(at + 20),
      size: zip.readUInt32LE(at + 24),
      offset: zip.readUInt32LE(at + 42),
    });
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  // The directory must run right up to the end record: nothing was cut or left over.
  if (at !== eocd) throw new Error("ZIP directory does not end at the end record");
  return entries;
};

/** One entry's content, checked against the size and checksum the ZIP records for it. */
const readZipEntry = (zip: Buffer, entry: IZipEntry): Buffer => {
  if (zip.readUInt32LE(entry.offset) !== 0x04034b50) throw new Error("Invalid ZIP entry");
  const start = entry.offset + 30 + zip.readUInt16LE(entry.offset + 26) + zip.readUInt16LE(entry.offset + 28);
  const raw = zip.subarray(start, start + entry.compressedSize);
  const content = entry.method === 0 ? Buffer.from(raw) : inflateRawSync(raw);
  expect(content.length).toBe(entry.size);
  expect(crc32(content)).toBe(entry.crc);
  return content;
};

interface IManifest {
  version: number;
  source: string;
  exported_at: string;
  items: Array<Record<string, unknown>>;
}

const openZip = (zip: Buffer) => {
  const entries = readZipEntries(zip);
  const names = entries.map(entry => entry.name);
  const read = (name: string): Buffer => {
    const entry = entries.find(candidate => candidate.name === name);
    if (!entry) throw new Error(`No ${name} in the ZIP`);
    return readZipEntry(zip, entry);
  };
  const manifestText = read("board.json").toString("utf8");
  return { entries, names, read, manifestText, manifest: JSON.parse(manifestText) as IManifest };
};

/** A storage read that hands its content out a piece at a time, like a download does. */
const chunkedStream = (content: Buffer, chunkSize = 16 * 1024): Readable => {
  let at = 0;
  return new Readable({
    read() {
      setImmediate(() => {
        if (this.destroyed) return;
        if (at >= content.length) {
          this.push(null);
          return;
        }
        this.push(content.subarray(at, at + chunkSize));
        at += chunkSize;
      });
    },
  });
};

/** A storage read that never ends on its own: a large file still being downloaded. */
const endlessStream = (): Readable =>
  new Readable({
    read() {
      setTimeout(() => {
        if (!this.destroyed) this.push(Buffer.alloc(16 * 1024, 5));
      }, 2);
    },
  });

/** A storage read that fails after its first piece. */
const failingStream = (error: Error): Readable => {
  let isStarted = false;
  return new Readable({
    read() {
      if (isStarted) return;
      isStarted = true;
      this.push(Buffer.alloc(4096, 9));
      setTimeout(() => this.destroy(error), 10);
    },
  });
};

/** In-memory storage that records what is read from it, and when. */
const fakeStorage = (objects: Record<string, Buffer>, open: (key: string, content: Buffer) => Readable = (_key, content) => chunkedStream(content)) => {
  const log: string[] = [];
  const streams: Readable[] = [];
  const counters = { open: 0, maxOpen: 0 };
  const getSize = jest.fn(async (key: string) => (key in objects ? objects[key].length : null));
  const openStream = jest.fn(async (key: string): Promise<Readable | null> => {
    if (!(key in objects)) return null;
    const stream = open(key, objects[key]);
    counters.open += 1;
    counters.maxOpen = Math.max(counters.maxOpen, counters.open);
    log.push(`open ${key}`);
    stream.once("close", () => {
      counters.open -= 1;
      log.push(`close ${key}`);
    });
    streams.push(stream);
    return stream;
  });
  return { getSize, openStream, log, streams, counters };
};

const collect = (stream: PassThrough): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });

const waitFor = async (condition: () => boolean): Promise<void> => {
  for (let attempt = 0; attempt < 400 && !condition(); attempt++) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  expect(condition()).toBe(true);
};

describe("referencedFileIds", () => {
  it("lists each image, video and poster once and leaves out ids that are not UUIDs", () => {
    const ids = referencedFileIds([
      item("image", { image_id: IMAGE_ID }),
      item("image", { image_id: IMAGE_ID.toUpperCase() }),
      item("video", { video_id: VIDEO_ID, poster_id: POSTER_ID }),
      item("image", { image_id: "1; DROP TABLE projects" }),
      item("image", { image_id: 42 }),
      item("image", {}),
      item("note", { image_id: fileId(9), text: "not an image item" }),
      { ...item("text", {}), data: null },
    ]);
    expect(ids).toEqual([IMAGE_ID, VIDEO_ID, POSTER_ID]);
  });
});

describe("referenceBoardZipFileName and attachmentContentDisposition", () => {
  it("names the file after the project and keeps the name safe", () => {
    expect(referenceBoardZipFileName("Tower A")).toBe("Tower A-reference-board.zip");
    expect(referenceBoardZipFileName("برج النخيل")).toBe("برج النخيل-reference-board.zip");
    expect(referenceBoardZipFileName('../etc/"passwd"\r\nX-Evil: 1')).not.toMatch(/[/\\"\r\n:]/);
    expect(referenceBoardZipFileName("")).toBe("project-reference-board.zip");
    expect(referenceBoardZipFileName(null)).toBe("project-reference-board.zip");
    expect(Array.from(referenceBoardZipFileName("ب".repeat(500))).length).toBe(80 + "-reference-board.zip".length);
  });

  it("sends an ASCII name and the real name per RFC 5987", () => {
    expect(attachmentContentDisposition("Tower A-reference-board.zip")).toBe(
      `attachment; filename="Tower A-reference-board.zip"; filename*=UTF-8''Tower%20A-reference-board.zip`
    );

    const name = "برج (1) Café-reference-board.zip";
    const header = attachmentContentDisposition(name);
    const match = /^attachment; filename="([^"]*)"; filename\*=UTF-8''(\S+)$/.exec(header);
    expect(match).not.toBeNull();
    expect(match?.[1]).toBe("___ (1) Caf_-reference-board.zip");
    // Only the characters RFC 5987 allows unescaped, and it decodes back to the real name.
    expect(match?.[2]).toMatch(/^[A-Za-z0-9!#$&+\-.^_`|~%]+$/);
    expect(decodeURIComponent(match?.[2] ?? "")).toBe(name);
    // eslint-disable-next-line no-control-regex
    expect(header).toMatch(/^[\x20-\x7E]+$/);
  });
});

describe("streamReferenceBoardZip", () => {
  const run = async (
    items: IReferenceBoardItemRow[],
    files: IReferenceBoardFileRow[],
    storage: ReturnType<typeof fakeStorage>
  ) => {
    const output = new PassThrough();
    const zip = collect(output);
    const result = await streamReferenceBoardZip(output, items, files, storage);
    return { result, zip: await zip };
  };

  it("writes the files, then a board.json in the shape the board's Import reads", async () => {
    const image = bytes(70_000, 1);
    const video = bytes(200_000, 2);
    const poster = bytes(9_000, 3);
    const storage = fakeStorage({ [keyOf(IMAGE_ID)]: image, [keyOf(VIDEO_ID)]: video, [keyOf(POSTER_ID)]: poster });
    const before = Date.now();

    const { result, zip } = await run(
      [
        item("text", { text: "عنوان", color: "#111111" }, { x: -5.5, y: 0, width: 120.25, height: 40, z_index: 0 }),
        item("image", { image_id: IMAGE_ID, natural_width: 800 }, { z_index: 1 }),
        item("video", { video_id: VIDEO_ID, poster_id: POSTER_ID, video_size: 200_000 }, { z_index: 2 }),
        item("shape", { shape: "rect" }, { z_index: 3 }),
      ],
      [file(IMAGE_ID, "image/png"), file(VIDEO_ID, "video/mp4"), file(POSTER_ID, "image/jpeg")],
      storage
    );

    expect(result).toEqual({ items: 4, files: 3, skippedItems: 0, aborted: false });

    const { entries, names, read, manifest, manifestText } = openZip(zip);
    // board.json is the last entry; every file before it is stored, not compressed.
    expect(names).toEqual([
      `images/${IMAGE_ID}.png`,
      `videos/${VIDEO_ID}.mp4`,
      `images/${POSTER_ID}.jpg`,
      "board.json",
    ]);
    for (const entry of entries.slice(0, -1)) {
      expect(entry.method).toBe(0);
      expect(entry.compressedSize).toBe(entry.size);
    }
    expect(read(`images/${IMAGE_ID}.png`).equals(image)).toBe(true);
    expect(read(`videos/${VIDEO_ID}.mp4`).equals(video)).toBe(true);
    expect(read(`images/${POSTER_ID}.jpg`).equals(poster)).toBe(true);

    expect(Object.keys(manifest)).toEqual(["version", "source", "exported_at", "items"]);
    expect(manifest.version).toBe(1);
    expect(manifest.source).toBe("worklenz");
    expect(manifest.exported_at).toBe(new Date(manifest.exported_at).toISOString());
    expect(new Date(manifest.exported_at).getTime()).toBeGreaterThanOrEqual(before);
    expect(new Date(manifest.exported_at).getTime()).toBeLessThanOrEqual(Date.now());

    // Exactly these keys: no row id, author or dates, and no file ids left in `data`.
    expect(manifest.items).toEqual([
      { type: "text", x: -5.5, y: 0, width: 120.25, height: 40, z_index: 0, data: { text: "عنوان", color: "#111111" } },
      {
        type: "image",
        x: 10,
        y: 20,
        width: 300,
        height: 200,
        z_index: 1,
        data: { natural_width: 800 },
        image: `images/${IMAGE_ID}.png`,
      },
      {
        type: "video",
        x: 10,
        y: 20,
        width: 300,
        height: 200,
        z_index: 2,
        data: { video_size: 200_000 },
        video: `videos/${VIDEO_ID}.mp4`,
        poster: `images/${POSTER_ID}.jpg`,
      },
      { type: "shape", x: 10, y: 20, width: 300, height: 200, z_index: 3, data: { shape: "rect" } },
    ]);
    expect(Object.keys(manifest.items[2])).toEqual([
      "type",
      "x",
      "y",
      "width",
      "height",
      "z_index",
      "data",
      "video",
      "poster",
    ]);
    expect(manifestText).not.toMatch(/image_id|video_id|poster_id/);
  });

  it("writes positions and sizes as JSON numbers, even when a row holds them as text", async () => {
    const storage = fakeStorage({});
    const textRow = { ...item("note", { text: "n" }), x: "12.5", y: "-3", width: "200", height: "80.75", z_index: "7" };

    const { zip } = await run([textRow as unknown as IReferenceBoardItemRow], [], storage);

    const { manifest, manifestText } = openZip(zip);
    expect(manifest.items).toEqual([
      { type: "note", x: 12.5, y: -3, width: 200, height: 80.75, z_index: 7, data: { text: "n" } },
    ]);
    for (const key of ["x", "y", "width", "height", "z_index"]) {
      expect(typeof manifest.items[0][key]).toBe("number");
    }
    expect(manifestText).toContain('"x":12.5,"y":-3,"width":200,"height":80.75,"z_index":7');
  });

  it("writes a valid ZIP with an empty board.json for a board without items", async () => {
    const { result, zip } = await run([], [], fakeStorage({}));
    const { names, manifest } = openZip(zip);
    expect(result).toEqual({ items: 0, files: 0, skippedItems: 0, aborted: false });
    expect(names).toEqual(["board.json"]);
    expect(manifest.items).toEqual([]);
  });

  it("packs a file once when several items use it", async () => {
    const storage = fakeStorage({
      [keyOf(IMAGE_ID)]: bytes(5000, 1),
      [keyOf(VIDEO_ID)]: bytes(6000, 2),
      [keyOf(POSTER_ID)]: bytes(700, 3),
    });

    const { result, zip } = await run(
      [
        item("image", { image_id: IMAGE_ID }),
        item("video", { video_id: VIDEO_ID, poster_id: POSTER_ID }),
        item("image", { image_id: IMAGE_ID.toUpperCase() }),
        item("video", { video_id: VIDEO_ID, poster_id: POSTER_ID }),
        // The poster is an ordinary board image, so an image item can show the same file.
        item("image", { image_id: POSTER_ID }),
        item("image", { image_id: IMAGE_ID }),
      ],
      [file(IMAGE_ID, "image/webp"), file(VIDEO_ID, "video/webm"), file(POSTER_ID, "image/jpeg")],
      storage
    );

    const { names, manifest } = openZip(zip);
    expect(names).toEqual([
      `images/${IMAGE_ID}.webp`,
      `videos/${VIDEO_ID}.webm`,
      `images/${POSTER_ID}.jpg`,
      "board.json",
    ]);
    expect(storage.openStream.mock.calls.map(call => call[0])).toEqual([keyOf(IMAGE_ID), keyOf(VIDEO_ID), keyOf(POSTER_ID)]);
    expect(result).toEqual({ items: 6, files: 3, skippedItems: 0, aborted: false });
    expect(manifest.items.map(entry => entry.image ?? entry.video)).toEqual([
      `images/${IMAGE_ID}.webp`,
      `videos/${VIDEO_ID}.webm`,
      `images/${IMAGE_ID}.webp`,
      `videos/${VIDEO_ID}.webm`,
      `images/${POSTER_ID}.jpg`,
      `images/${IMAGE_ID}.webp`,
    ]);
    expect(manifest.items.map(entry => entry.poster)).toEqual([
      undefined,
      `images/${POSTER_ID}.jpg`,
      undefined,
      `images/${POSTER_ID}.jpg`,
      undefined,
      undefined,
    ]);
  });

  it("names files by their type: images/ and videos/ with the extension of the mime type", async () => {
    const images = ["image/png", "image/jpeg", "image/webp", "image/gif", "application/octet-stream"];
    const videos = ["video/mp4", "video/webm", "video/quicktime", "application/octet-stream"];
    const files = [
      ...images.map((mimeType, i) => file(fileId(10 + i), mimeType)),
      ...videos.map((mimeType, i) => file(fileId(20 + i), mimeType)),
      file(fileId(30), "image/png"),
    ];
    const storage = fakeStorage(Object.fromEntries(files.map((row, i) => [row.storage_key, bytes(100 + i, i)])));

    const { zip } = await run(
      [
        ...images.map((_, i) => item("image", { image_id: fileId(10 + i) })),
        ...videos.map((_, i) => item("video", { video_id: fileId(20 + i), ...(i === 0 ? { poster_id: fileId(30) } : {}) })),
      ],
      files,
      storage
    );

    expect(openZip(zip).names).toEqual([
      `images/${fileId(10)}.png`,
      `images/${fileId(11)}.jpg`,
      `images/${fileId(12)}.webp`,
      `images/${fileId(13)}.gif`,
      `images/${fileId(14)}.jpg`,
      `videos/${fileId(20)}.mp4`,
      `images/${fileId(30)}.png`,
      `videos/${fileId(21)}.webm`,
      `videos/${fileId(22)}.mov`,
      `videos/${fileId(23)}.mp4`,
      "board.json",
    ]);
  });

  it("leaves out an image or a video whose file is missing, and keeps a video without its poster", async () => {
    const [imageNoRow, imageNoObject, imageUnreadable, imageOk] = [fileId(40), fileId(41), fileId(42), fileId(43)];
    const [videoNoRow, videoNoObject, videoOk, videoOk2] = [fileId(50), fileId(51), fileId(52), fileId(53)];
    const [posterOfMissingVideo, posterNoRow, posterNoObject] = [fileId(60), fileId(61), fileId(62)];
    const storage = fakeStorage({
      [keyOf(imageUnreadable)]: bytes(10),
      [keyOf(imageOk)]: bytes(1234, 4),
      [keyOf(videoOk)]: bytes(4321, 5),
      [keyOf(videoOk2)]: bytes(2222, 6),
      [keyOf(posterOfMissingVideo)]: bytes(50),
    });
    // The object is listed but cannot be opened (deleted between the two calls, or unreadable).
    storage.openStream.mockImplementationOnce(async () => null);

    const { result, zip } = await run(
      [
        item("image", { image_id: imageUnreadable }, { z_index: 0 }),
        item("image", { image_id: imageNoRow }, { z_index: 1 }),
        item("image", { image_id: imageNoObject }, { z_index: 2 }),
        item("image", { image_id: "not-a-uuid" }, { z_index: 3 }),
        item("image", {}, { z_index: 4 }),
        item("image", { image_id: imageOk }, { z_index: 5 }),
        item("video", { video_id: videoNoRow, poster_id: posterOfMissingVideo }, { z_index: 6 }),
        item("video", { video_id: videoNoObject, poster_id: posterOfMissingVideo }, { z_index: 7 }),
        item("video", { video_id: videoOk, poster_id: posterNoRow }, { z_index: 8 }),
        item("video", { video_id: videoOk2, poster_id: posterNoObject }, { z_index: 9 }),
        item("note", { text: "kept" }, { z_index: 10 }),
        // A missing file stays missing when another item asks for it again.
        item("image", { image_id: imageNoObject }, { z_index: 11 }),
      ],
      [
        file(imageUnreadable, "image/png"),
        file(imageNoObject, "image/png"),
        file(imageOk, "image/png"),
        file(videoNoObject, "video/mp4"),
        file(videoOk, "video/mp4"),
        file(videoOk2, "video/mp4"),
        file(posterOfMissingVideo, "image/jpeg"),
        file(posterNoObject, "image/jpeg"),
      ],
      storage
    );

    // The ZIP is complete and readable, with only the files that exist.
    const { names, manifest, read } = openZip(zip);
    expect(names).toEqual([`images/${imageOk}.png`, `videos/${videoOk}.mp4`, `videos/${videoOk2}.mp4`, "board.json"]);
    expect(read(`images/${imageOk}.png`).equals(bytes(1234, 4))).toBe(true);
    expect(manifest.items).toEqual([
      { type: "image", x: 10, y: 20, width: 300, height: 200, z_index: 5, data: {}, image: `images/${imageOk}.png` },
      { type: "video", x: 10, y: 20, width: 300, height: 200, z_index: 8, data: {}, video: `videos/${videoOk}.mp4` },
      { type: "video", x: 10, y: 20, width: 300, height: 200, z_index: 9, data: {}, video: `videos/${videoOk2}.mp4` },
      { type: "note", x: 10, y: 20, width: 300, height: 200, z_index: 10, data: { text: "kept" } },
    ]);
    expect(result).toEqual({ items: 4, files: 3, skippedItems: 8, aborted: false });
    // The poster of a video that is left out is not read, and a missing object is asked for once.
    expect(storage.getSize).not.toHaveBeenCalledWith(keyOf(posterOfMissingVideo));
    expect(storage.getSize.mock.calls.filter(call => call[0] === keyOf(imageNoObject))).toHaveLength(1);
    // Nothing is opened unless storage says the object is there.
    expect(storage.openStream.mock.calls.map(call => call[0])).toEqual([
      keyOf(imageUnreadable),
      keyOf(imageOk),
      keyOf(videoOk),
      keyOf(videoOk2),
    ]);
  });

  it("reads one file at a time: the next is opened only after the one before is fully read", async () => {
    const ids = [fileId(70), fileId(71), fileId(72), fileId(73)];
    const storage = fakeStorage(Object.fromEntries(ids.map((id, i) => [keyOf(id), bytes(150_000, i)])));

    const { result, zip } = await run(
      ids.map(id => item("image", { image_id: id })),
      ids.map(id => file(id, "image/png")),
      storage
    );

    expect(result.files).toBe(4);
    expect(storage.counters.maxOpen).toBe(1);
    expect(storage.log).toEqual(ids.flatMap(id => [`open ${keyOf(id)}`, `close ${keyOf(id)}`]));
    expect(openZip(zip).names).toHaveLength(5);
  });

  it("opens the next file only when the client has taken the one before", async () => {
    const SIZE = 300_000;
    const ids = [fileId(80), fileId(81), fileId(82)];
    const storage = fakeStorage(Object.fromEntries(ids.map((id, i) => [keyOf(id), bytes(SIZE, i)])));
    // A slow client: it takes one piece every millisecond.
    let taken = 0;
    const output = new Writable({
      highWaterMark: 1024,
      write(chunk: Buffer, _encoding, done) {
        taken += chunk.length;
        setTimeout(done, 1);
      },
    });
    const takenWhenOpened: number[] = [];
    const openStream = jest.fn(async (key: string) => {
      takenWhenOpened.push(taken);
      return storage.openStream(key);
    });

    const result = await streamReferenceBoardZip(
      output,
      ids.map(id => item("image", { image_id: id })),
      ids.map(id => file(id, "image/png")),
      { getSize: storage.getSize, openStream }
    );

    expect(result).toEqual({ items: 3, files: 3, skippedItems: 0, aborted: false });
    expect(storage.counters.maxOpen).toBe(1);
    // Allow for the little a stream may still hold on its way to the client.
    const slack = 64 * 1024;
    expect(takenWhenOpened[0]).toBe(0);
    expect(takenWhenOpened[1]).toBeGreaterThanOrEqual(SIZE - slack);
    expect(takenWhenOpened[2]).toBeGreaterThanOrEqual(2 * SIZE - slack);
    expect(taken).toBeGreaterThan(3 * SIZE);
  });

  it("stops reading from storage and destroys the open stream when the client disconnects", async () => {
    const ids = [fileId(90), fileId(91), fileId(92), fileId(93)];
    const storage = fakeStorage(
      Object.fromEntries(ids.map((id, i) => [keyOf(id), bytes(20_000, i)])),
      (key, content) => (key === keyOf(ids[1]) ? endlessStream() : chunkedStream(content))
    );
    const output = new PassThrough();
    output.on("error", () => undefined);
    // The client leaves in the middle of the second file.
    let received = 0;
    output.on("data", (chunk: Buffer) => {
      received += chunk.length;
      if (received > 150_000) output.destroy();
    });

    const result = await streamReferenceBoardZip(
      output,
      ids.map(id => item("image", { image_id: id })),
      ids.map(id => file(id, "image/png")),
      storage
    );

    expect(result.aborted).toBe(true);
    expect(result.items).toBe(0);
    expect(storage.openStream.mock.calls.map(call => call[0])).toEqual([keyOf(ids[0]), keyOf(ids[1])]);
    expect(storage.getSize).not.toHaveBeenCalledWith(keyOf(ids[2]));
    expect(storage.streams[1].destroyed).toBe(true);
    await waitFor(() => storage.counters.open === 0);
    // Nothing is read later either.
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(storage.openStream).toHaveBeenCalledTimes(2);
  });

  it("destroys a file that storage opens after the client has left", async () => {
    const storage = fakeStorage({ [keyOf(IMAGE_ID)]: bytes(5000) });
    const output = new PassThrough();
    output.on("error", () => undefined);
    output.resume();
    const late = chunkedStream(bytes(5000));
    const openStream = jest.fn(async () => {
      output.destroy();
      await new Promise(resolve => setTimeout(resolve, 20));
      return late;
    });

    const result = await streamReferenceBoardZip(
      output,
      [item("image", { image_id: IMAGE_ID }), item("image", { image_id: POSTER_ID })],
      [file(IMAGE_ID, "image/png"), file(POSTER_ID, "image/png")],
      { getSize: storage.getSize, openStream }
    );

    expect(result.aborted).toBe(true);
    expect(late.destroyed).toBe(true);
    expect(openStream).toHaveBeenCalledTimes(1);
  });

  it("does nothing for a client that is already gone", async () => {
    const storage = fakeStorage({ [keyOf(IMAGE_ID)]: bytes(5000) });
    const output = new PassThrough();
    output.destroy();

    const result = await streamReferenceBoardZip(output, [item("image", { image_id: IMAGE_ID })], [file(IMAGE_ID, "image/png")], storage);

    expect(result.aborted).toBe(true);
    expect(storage.getSize).not.toHaveBeenCalled();
    expect(storage.openStream).not.toHaveBeenCalled();
  });

  it("cuts the download, without ending the ZIP, when storage fails in the middle of a file", async () => {
    const ids = [fileId(95), fileId(96), fileId(97)];
    const failure = new Error("storage connection lost");
    const storage = fakeStorage(
      Object.fromEntries(ids.map((id, i) => [keyOf(id), bytes(20_000, i)])),
      (key, content) => (key === keyOf(ids[1]) ? failingStream(failure) : chunkedStream(content))
    );
    const output = new PassThrough();
    const chunks: Buffer[] = [];
    output.on("data", (chunk: Buffer) => chunks.push(chunk));
    const isEnded = jest.fn();
    output.on("end", isEnded);
    output.on("finish", isEnded);

    await expect(
      streamReferenceBoardZip(
        output,
        ids.map(id => item("image", { image_id: id })),
        ids.map(id => file(id, "image/png")),
        storage
      )
    ).rejects.toBe(failure);

    expect(output.destroyed).toBe(true);
    expect(output.writableEnded).toBe(false);
    await new Promise(resolve => setTimeout(resolve, 60));
    expect(isEnded).not.toHaveBeenCalled();
    // What was sent is not a complete ZIP: there is no directory and no board.json.
    const sent = Buffer.concat(chunks);
    expect(sent.length).toBeGreaterThan(20_000);
    expect(sent.includes(EOCD_SIGNATURE)).toBe(false);
    expect(sent.includes(Buffer.from("board.json"))).toBe(false);
    expect(() => readZipEntries(sent)).toThrow("ZIP has no end record");
    // The file after the failed one is never read.
    expect(storage.openStream.mock.calls.map(call => call[0])).toEqual([keyOf(ids[0]), keyOf(ids[1])]);
    expect(storage.streams[1].destroyed).toBe(true);
  });
});

describe("GET /projects/:projectId/reference-board/export", () => {
  let server: Server;
  let baseUrl: string;

  // What the mocked database and storage hold for a test.
  let projects: Array<{ id: string; name: string }>;
  let itemRows: ReturnType<typeof item>[];
  let fileRows: Array<IReferenceBoardFileRow & { project_id: string }>;
  let objects: Record<string, Buffer>;
  let openStorageStream: (key: string) => Readable;
  let openedStreams: Readable[];

  beforeAll(async () => {
    const app = express();
    // As in app.ts: the response passes through the compression middleware.
    app.use(compression());
    app.use(express.json());
    app.use("/projects/:projectId/reference-board", projectReferenceBoardApiRouter);
    server = app.listen(0);
    await new Promise(resolve => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/projects/${PROJECT_ID}/reference-board`;
  });

  afterAll(async () => {
    await new Promise(resolve => server.close(resolve));
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockAccess.isAllowed = true;
    projects = [{ id: PROJECT_ID, name: "برج النخيل" }];
    itemRows = [];
    fileRows = [];
    objects = {};
    openedStreams = [];
    openStorageStream = key => chunkedStream(objects[key]);

    // Answers each query the way the real tables would for the rows above.
    mockQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (sql.includes("FROM projects")) {
        const rows = projects.filter(project => project.id === params[0]).map(({ name }) => ({ name }));
        return { rowCount: rows.length, rows };
      }
      if (sql.includes("FROM project_reference_items")) return { rowCount: itemRows.length, rows: itemRows };
      if (sql.includes("FROM project_reference_images")) {
        const ids = params[1] as string[];
        const rows = fileRows
          .filter(row => row.project_id === params[0] && ids.includes(row.id))
          .map(({ id, storage_key, mime_type }) => ({ id, storage_key, mime_type }));
        return { rowCount: rows.length, rows };
      }
      return { rowCount: 0, rows: [] };
    });
    mockGetObjectSize.mockImplementation(async (key: string) => (key in objects ? objects[key].length : null));
    mockGetObjectStream.mockImplementation(async (key: string) => {
      if (!(key in objects)) return null;
      const stream = openStorageStream(key);
      openedStreams.push(stream);
      return stream;
    });
  });

  const queriesOf = (table: string) => mockQuery.mock.calls.filter(call => (call[0] as string).includes(`FROM ${table}`));

  const addFile = (id: string, mimeType: string, content: Buffer, projectId = PROJECT_ID) => {
    fileRows.push({ ...file(id, mimeType), project_id: projectId });
    objects[keyOf(id)] = content;
  };

  it("is registered behind the board's access middleware", () => {
    interface ILayer {
      route?: { path: string; methods: Record<string, boolean> };
      handle: { guardArgs?: unknown[] };
    }
    const { stack } = projectReferenceBoardApiRouter as unknown as { stack: ILayer[] };
    const guardAt = stack.findIndex(layer => !layer.route);
    const exportAt = stack.findIndex(layer => layer.route?.path === "/export");

    // The guard is the router's first layer, built for the project in the URL; the route comes after it.
    expect(guardAt).toBe(0);
    expect(stack[guardAt].handle.guardArgs).toEqual(["params", "projectId"]);
    expect(exportAt).toBeGreaterThan(guardAt);
    expect(stack[exportAt].route?.methods).toEqual({ get: true });
  });

  it("is refused without project access, before anything is read", async () => {
    mockAccess.isAllowed = false;
    addFile(IMAGE_ID, "image/png", bytes(100));
    itemRows = [item("image", { image_id: IMAGE_ID })];

    const res = await fetch(`${baseUrl}/export`);

    expect(res.status).toBe(403);
    expect(res.headers.get("content-type")).not.toContain("zip");
    expect(mockQuery).not.toHaveBeenCalled();
    expect(mockGetObjectSize).not.toHaveBeenCalled();
    expect(mockGetObjectStream).not.toHaveBeenCalled();
  });

  it("streams the board as a ZIP download named after the project", async () => {
    const image = bytes(40_000, 1);
    const video = bytes(120_000, 2);
    const poster = bytes(3000, 3);
    addFile(IMAGE_ID, "image/gif", image);
    addFile(VIDEO_ID, "video/quicktime", video);
    addFile(POSTER_ID, "image/jpeg", poster);
    itemRows = [
      item("frame", { title: "Lobby" }, { z_index: 0, width: 900, height: 600 }),
      item("video", { video_id: VIDEO_ID, poster_id: POSTER_ID, video_size: 120_000 }, { z_index: 1, x: 40.5 }),
      item("image", { image_id: IMAGE_ID }, { z_index: 2 }),
    ];

    const res = await fetch(`${baseUrl}/export`);
    const zip = Buffer.from(await res.arrayBuffer());

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("content-disposition")).toBe(
      `attachment; filename="___ ______-reference-board.zip"; filename*=UTF-8''${encodeURIComponent("برج النخيل")}-reference-board.zip`
    );
    expect(res.headers.get("cache-control")).toBe("no-store");
    // Sent as it is produced: no length up front, and not compressed a second time on the way out.
    expect(res.headers.get("content-length")).toBeNull();
    expect(res.headers.get("transfer-encoding")).toBe("chunked");
    expect(res.headers.get("content-encoding")).toBeNull();

    const { entries, names, read, manifest } = openZip(zip);
    expect(names).toEqual([
      `videos/${VIDEO_ID}.mov`,
      `images/${POSTER_ID}.jpg`,
      `images/${IMAGE_ID}.gif`,
      "board.json",
    ]);
    expect(entries.slice(0, -1).map(entry => entry.method)).toEqual([0, 0, 0]);
    expect(read(`videos/${VIDEO_ID}.mov`).equals(video)).toBe(true);
    expect(read(`images/${POSTER_ID}.jpg`).equals(poster)).toBe(true);
    expect(read(`images/${IMAGE_ID}.gif`).equals(image)).toBe(true);
    expect(manifest.version).toBe(1);
    expect(manifest.source).toBe("worklenz");
    expect(manifest.items).toEqual([
      { type: "frame", x: 10, y: 20, width: 900, height: 600, z_index: 0, data: { title: "Lobby" } },
      {
        type: "video",
        x: 40.5,
        y: 20,
        width: 300,
        height: 200,
        z_index: 1,
        data: { video_size: 120_000 },
        video: `videos/${VIDEO_ID}.mov`,
        poster: `images/${POSTER_ID}.jpg`,
      },
      { type: "image", x: 10, y: 20, width: 300, height: 200, z_index: 2, data: {}, image: `images/${IMAGE_ID}.gif` },
    ]);

    // Files are looked up for this project only, by the ids the items use.
    const [filesQuery] = queriesOf("project_reference_images");
    expect(filesQuery[0]).toContain("project_id = $1 AND id = ANY($2::uuid[])");
    expect(filesQuery[1]).toEqual([PROJECT_ID, [VIDEO_ID, POSTER_ID, IMAGE_ID]]);
    expect(mockGetObjectStream.mock.calls.map(call => call[0])).toEqual([keyOf(VIDEO_ID), keyOf(POSTER_ID), keyOf(IMAGE_ID)]);
    expect(mockLogError).not.toHaveBeenCalled();
  });

  it("reads the items with the same query, in the same order, as the board itself", async () => {
    await fetch(baseUrl);
    const [boardQuery] = queriesOf("project_reference_items").filter(call => (call[0] as string).startsWith("SELECT"));
    mockQuery.mockClear();

    // The rows carry who added each item (the board shows it); board.json leaves that out.
    const uploader = { created_by_name: "Kareem Salah", created_by_avatar: "https://example.test/a.png" };
    itemRows = [
      { ...item("note", { text: "third" }, { z_index: 5 }), ...uploader },
      { ...item("note", { text: "first" }, { z_index: 9 }), ...uploader },
      { ...item("note", { text: "second" }, { z_index: 1 }), ...uploader },
    ];
    const res = await fetch(`${baseUrl}/export`);
    const { manifest } = openZip(Buffer.from(await res.arrayBuffer()));

    const [exportQuery] = queriesOf("project_reference_items");
    expect(exportQuery).toEqual(boardQuery);
    expect(exportQuery[0]).toContain("ORDER BY i.z_index, i.created_at");
    for (const entry of manifest.items) {
      expect(Object.keys(entry).sort()).toEqual(["data", "height", "type", "width", "x", "y", "z_index"]);
    }
    // Rows are written in the order the query returned them, not sorted again.
    expect(manifest.items.map(entry => (entry.data as { text: string }).text)).toEqual(["third", "first", "second"]);
    // Without files to look up, the files table is not queried at all.
    expect(queriesOf("project_reference_images")).toHaveLength(0);
  });

  it("treats a file that belongs to another project as missing", async () => {
    const foreignImage = fileId(5);
    const foreignVideo = fileId(6);
    const foreignPoster = fileId(7);
    addFile(IMAGE_ID, "image/png", bytes(800, 1));
    addFile(VIDEO_ID, "video/mp4", bytes(900, 2));
    addFile(foreignImage, "image/png", bytes(500, 3), OTHER_PROJECT_ID);
    addFile(foreignVideo, "video/mp4", bytes(600, 4), OTHER_PROJECT_ID);
    addFile(foreignPoster, "image/jpeg", bytes(700, 5), OTHER_PROJECT_ID);
    itemRows = [
      item("image", { image_id: foreignImage }, { z_index: 0 }),
      item("video", { video_id: foreignVideo }, { z_index: 1 }),
      item("image", { image_id: IMAGE_ID }, { z_index: 2 }),
      item("video", { video_id: VIDEO_ID, poster_id: foreignPoster }, { z_index: 3 }),
    ];

    const res = await fetch(`${baseUrl}/export`);
    const { names, manifest } = openZip(Buffer.from(await res.arrayBuffer()));

    expect(res.status).toBe(200);
    expect(names).toEqual([`images/${IMAGE_ID}.png`, `videos/${VIDEO_ID}.mp4`, "board.json"]);
    expect(manifest.items).toEqual([
      { type: "image", x: 10, y: 20, width: 300, height: 200, z_index: 2, data: {}, image: `images/${IMAGE_ID}.png` },
      { type: "video", x: 10, y: 20, width: 300, height: 200, z_index: 3, data: {}, video: `videos/${VIDEO_ID}.mp4` },
    ]);
    // The other project's files are never touched in storage.
    for (const id of [foreignImage, foreignVideo, foreignPoster]) {
      expect(mockGetObjectSize).not.toHaveBeenCalledWith(keyOf(id));
      expect(mockGetObjectStream).not.toHaveBeenCalledWith(keyOf(id));
    }
  });

  it("leaves out items whose stored object is gone and still sends a complete ZIP", async () => {
    addFile(IMAGE_ID, "image/png", bytes(800, 1));
    addFile(VIDEO_ID, "video/mp4", bytes(900, 2));
    addFile(POSTER_ID, "image/jpeg", bytes(300, 3));
    addFile(fileId(8), "image/png", bytes(100, 4));
    delete objects[keyOf(fileId(8))];
    delete objects[keyOf(POSTER_ID)];
    itemRows = [
      item("image", { image_id: fileId(8) }, { z_index: 0 }),
      item("video", { video_id: VIDEO_ID, poster_id: POSTER_ID }, { z_index: 1 }),
      item("image", { image_id: IMAGE_ID }, { z_index: 2 }),
    ];

    const res = await fetch(`${baseUrl}/export`);
    const { names, manifest } = openZip(Buffer.from(await res.arrayBuffer()));

    expect(names).toEqual([`videos/${VIDEO_ID}.mp4`, `images/${IMAGE_ID}.png`, "board.json"]);
    expect(manifest.items.map(entry => [entry.type, entry.image ?? entry.video, entry.poster])).toEqual([
      ["video", `videos/${VIDEO_ID}.mp4`, undefined],
      ["image", `images/${IMAGE_ID}.png`, undefined],
    ]);
    expect(mockGetObjectStream).not.toHaveBeenCalledWith(keyOf(fileId(8)));
    expect(mockLogError).not.toHaveBeenCalled();
  });

  it("answers 404 for an unknown project", async () => {
    projects = [];
    const res = await fetch(`${baseUrl}/export`);
    expect(res.status).toBe(404);
    expect((await res.json()).done).toBe(false);
    expect(queriesOf("project_reference_items")).toHaveLength(0);
    expect(mockGetObjectStream).not.toHaveBeenCalled();
  });

  it("answers a HEAD request with the headers only, reading nothing from storage", async () => {
    addFile(IMAGE_ID, "image/png", bytes(800, 1));
    itemRows = [item("image", { image_id: IMAGE_ID })];

    const res = await fetch(`${baseUrl}/export`, { method: "HEAD" });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("content-disposition")).toContain("attachment;");
    expect(mockGetObjectSize).not.toHaveBeenCalled();
    expect(mockGetObjectStream).not.toHaveBeenCalled();
  });

  it("stops reading from storage when the client disconnects", async () => {
    const ids = [fileId(90), fileId(91), fileId(92)];
    ids.forEach((id, i) => addFile(id, "video/mp4", bytes(1000, i)));
    itemRows = ids.map((id, i) => item("video", { video_id: id }, { z_index: i }));
    // The first video is large: it is still being sent when the client leaves.
    openStorageStream = () => endlessStream();

    const controller = new AbortController();
    const res = await fetch(`${baseUrl}/export`, { signal: controller.signal });
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);
    controller.abort();
    await reader.read().catch(() => undefined);

    await waitFor(() => openedStreams.length === 1 && openedStreams[0].destroyed);
    await new Promise(resolve => setTimeout(resolve, 80));
    expect(mockGetObjectStream).toHaveBeenCalledTimes(1);
    expect(mockGetObjectSize).toHaveBeenCalledTimes(1);
    // A client that leaves is not an error.
    expect(mockLogError).not.toHaveBeenCalled();
  });

  it("breaks the download and logs the error when storage fails in the middle of a file", async () => {
    const failure = new Error("storage connection lost");
    const ids = [fileId(95), fileId(96)];
    ids.forEach((id, i) => addFile(id, "video/mp4", bytes(1000, i)));
    itemRows = ids.map((id, i) => item("video", { video_id: id }, { z_index: i }));
    openStorageStream = () => failingStream(failure);

    const res = await fetch(`${baseUrl}/export`);
    expect(res.status).toBe(200);
    // The body never completes: the client sees a failed download, not a short ZIP.
    await expect(res.arrayBuffer()).rejects.toThrow();

    await waitFor(() => mockLogError.mock.calls.length === 1);
    expect(mockLogError).toHaveBeenCalledWith(failure);
    expect(mockGetObjectStream).toHaveBeenCalledTimes(1);
    expect(openedStreams[0].destroyed).toBe(true);
  });
});
