import { PassThrough } from "stream";

import {
  IZipAttachment,
  streamAttachmentsZip,
  uniqueZipEntryName,
} from "../services/attachments/task-attachments-zip.service";

/** File names listed in a ZIP's central directory. */
const zipEntryNames = (zip: Buffer): string[] => {
  const names: string[] = [];
  let offset = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  while (offset !== -1) {
    const nameLength = zip.readUInt16LE(offset + 28);
    const extraLength = zip.readUInt16LE(offset + 30);
    const commentLength = zip.readUInt16LE(offset + 32);
    names.push(zip.subarray(offset + 46, offset + 46 + nameLength).toString("utf8"));
    const next = offset + 46 + nameLength + extraLength + commentLength;
    offset = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), next);
  }
  return names;
};

const collect = (stream: PassThrough): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });

const attachment = (name: string, type = "jpg"): IZipAttachment => ({ name, type, key: `files/${name}` });

describe("uniqueZipEntryName", () => {
  it("keeps the uploaded name and numbers repeated names", () => {
    const used = new Set<string>();
    expect(uniqueZipEntryName("plan.jpg", "jpg", used)).toBe("plan.jpg");
    expect(uniqueZipEntryName("plan.jpg", "jpg", used)).toBe("plan (1).jpg");
    expect(uniqueZipEntryName("PLAN.JPG", "jpg", used)).toBe("PLAN (2).JPG");
  });

  it("adds the stored extension when the name has none, and removes path characters", () => {
    const used = new Set<string>();
    expect(uniqueZipEntryName("site photo", "png", used)).toBe("site photo.png");
    expect(uniqueZipEntryName("../../etc/passwd", "txt", used)).not.toContain("/");
    expect(uniqueZipEntryName("واجهة المبنى.jpg", "jpg", used)).toBe("واجهة المبنى.jpg");
  });
});

describe("streamAttachmentsZip", () => {
  it("puts every attachment in one ZIP, reading one file at a time", async () => {
    const output = new PassThrough();
    const zip = collect(output);
    let reading = 0;
    let maxReading = 0;
    const readFile = jest.fn(async (key: string) => {
      reading += 1;
      maxReading = Math.max(maxReading, reading);
      await new Promise((resolve) => setTimeout(resolve, 5));
      reading -= 1;
      return Buffer.from(`content of ${key}`);
    });

    const result = await streamAttachmentsZip(
      output,
      [attachment("a.jpg"), attachment("b.jpg"), attachment("a.jpg")],
      readFile
    );

    expect(result).toEqual({ added: 3, missing: [], aborted: false });
    expect(maxReading).toBe(1);
    expect(zipEntryNames(await zip)).toEqual(["a.jpg", "b.jpg", "a (1).jpg"]);
  });

  it("lists files it could not read instead of failing the download", async () => {
    const output = new PassThrough();
    const zip = collect(output);
    const readFile = jest.fn(async (key: string) => (key.endsWith("gone.jpg") ? null : Buffer.from("x")));

    const result = await streamAttachmentsZip(output, [attachment("ok.jpg"), attachment("gone.jpg")], readFile);

    expect(result.added).toBe(1);
    expect(result.missing).toEqual(["gone.jpg"]);
    expect(zipEntryNames(await zip)).toEqual(["ok.jpg", "missing-files.txt"]);
  });

  it("stops reading files when the client closes the download", async () => {
    const output = new PassThrough();
    output.on("error", () => undefined);
    output.resume();
    const readFile = jest.fn(async () => {
      if (readFile.mock.calls.length === 2) output.destroy();
      return Buffer.from("x");
    });

    const result = await streamAttachmentsZip(
      output,
      [attachment("1.jpg"), attachment("2.jpg"), attachment("3.jpg"), attachment("4.jpg")],
      readFile
    );

    expect(result.aborted).toBe(true);
    expect(readFile.mock.calls.length).toBeLessThan(4);
  });
});
