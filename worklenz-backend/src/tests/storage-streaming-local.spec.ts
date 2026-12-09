import fs from "fs";
import os from "os";
import path from "path";
import { Readable } from "stream";

jest.mock("../shared/constants", () => ({
  ...jest.requireActual("../shared/constants"),
  STORAGE_PROVIDER: "local",
}));
jest.mock("../shared/utils", () => ({
  isProduction: () => false,
  isTestServer: () => false,
  log_error: jest.fn(),
}));

import { getObjectStream, uploadFile } from "../shared/storage";

const read = async (stream: Readable): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
};

describe("streaming storage helpers (local provider)", () => {
  const content = Buffer.from(Array.from({ length: 500 }, (_, i) => i % 256));
  let workDir: string;
  let sourceFile: string;
  let cwdSpy: jest.SpyInstance;

  beforeEach(() => {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), "wl-storage-test-"));
    sourceFile = path.join(workDir, "upload.tmp");
    fs.writeFileSync(sourceFile, content);
    // The local provider keeps files under <cwd>/storage.
    cwdSpy = jest.spyOn(process, "cwd").mockReturnValue(workDir);
  });

  afterEach(() => {
    cwdSpy.mockRestore();
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  it("stores a file from disk and streams it back whole or by byte range", async () => {
    expect(await uploadFile(sourceFile, "video/mp4", "team/projects/p/reference/v.mp4", content.length)).toBe(true);
    expect(fs.readFileSync(path.join(workDir, "storage/team/projects/p/reference/v.mp4")).equals(content)).toBe(true);

    const whole = await getObjectStream("team/projects/p/reference/v.mp4");
    expect((await read(whole as Readable)).equals(content)).toBe(true);

    const part = await getObjectStream("team/projects/p/reference/v.mp4", { start: 10, end: 19 });
    expect((await read(part as Readable)).equals(content.subarray(10, 20))).toBe(true);
  });

  it("refuses keys that escape the storage directory", async () => {
    expect(await uploadFile(sourceFile, "video/mp4", "../outside.mp4", content.length)).toBe(false);
    expect(fs.existsSync(path.join(workDir, "outside.mp4"))).toBe(false);
    expect(await getObjectStream("../upload.tmp")).toBeNull();
  });

  it("returns null for a missing object", async () => {
    expect(await getObjectStream("team/missing.mp4")).toBeNull();
  });
});
