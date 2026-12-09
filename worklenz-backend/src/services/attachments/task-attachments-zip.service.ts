import archiver from "archiver";
import { Writable } from "stream";

import { sanitizeFilename } from "../../shared/sanitize-filename";

/** One task attachment to put in the ZIP. */
export interface IZipAttachment {
  /** File name as uploaded (normally with its extension). */
  name: string;
  /** File extension without the dot, as stored with the attachment. */
  type?: string | null;
  /** Storage key of the file. */
  key: string;
}

/** How much ZIP data may wait for the client before the next file is read. */
const MAX_BUFFERED_BYTES = 16 * 1024 * 1024;

export interface IZipResult {
  added: number;
  /** Entry names of the files that could not be read from storage. */
  missing: string[];
  /** True when the client went away before the ZIP was complete. */
  aborted: boolean;
}

/**
 * A safe, unique file name for a ZIP entry. Keeps the uploaded name, makes sure it carries the stored
 * extension, and adds " (n)" before the extension when two attachments share a name.
 */
export const uniqueZipEntryName = (
  name: string | null | undefined,
  type: string | null | undefined,
  usedNames: Set<string>
): string => {
  let safeName = sanitizeFilename(name || "attachment");
  const extension = (type || "").trim().toLowerCase();
  if (extension && !safeName.toLowerCase().endsWith(`.${extension}`)) {
    safeName = `${safeName}.${extension}`;
  }

  const lastDot = safeName.lastIndexOf(".");
  const base = lastDot > 0 ? safeName.slice(0, lastDot) : safeName;
  const ext = lastDot > 0 ? safeName.slice(lastDot) : "";

  let candidate = safeName;
  let suffix = 1;
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${base} (${suffix})${ext}`;
    suffix += 1;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
};

/**
 * Writes the attachments to `output` as one ZIP, reading a single file at a time so memory use stays at
 * about one attachment whatever the size of the task. Files that cannot be read are listed in a
 * `missing-files.txt` entry instead of failing the whole download.
 */
export const streamAttachmentsZip = async (
  output: Writable,
  attachments: IZipAttachment[],
  readFile: (key: string) => Promise<Buffer | null>
): Promise<IZipResult> => {
  // Photos and videos are already compressed, so a fast level is enough.
  const archive = archiver("zip", { zlib: { level: 1 } });
  const result: IZipResult = { added: 0, missing: [], aborted: false };
  const usedNames = new Set<string>();

  let failure: Error | null = null;
  let wake: (() => void) | null = null;
  const wakeUp = () => {
    const resume = wake;
    wake = null;
    if (resume) resume();
  };

  archive.on("error", (error: Error) => {
    failure = error;
    wakeUp();
  });
  archive.on("entry", wakeUp);
  // The client closed the download: stop reading files.
  output.on("close", () => {
    if (output.writableFinished) return;
    result.aborted = true;
    archive.abort();
    wakeUp();
  });

  archive.pipe(output);

  // A slow client must not make the server hold file after file in memory.
  const waitForOutput = async () => {
    while (!result.aborted && !failure && archive.readableLength > MAX_BUFFERED_BYTES) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };

  for (const attachment of attachments) {
    await waitForOutput();
    if (result.aborted || failure) break;

    const entryName = uniqueZipEntryName(attachment.name, attachment.type, usedNames);
    const buffer = await readFile(attachment.key);
    if (result.aborted || failure) break;
    if (!buffer) {
      result.missing.push(entryName);
      continue;
    }

    // Wait until this file is written before reading the next one.
    await new Promise<void>((resolve) => {
      wake = resolve;
      archive.append(buffer, { name: entryName });
    });
    if (!result.aborted && !failure) result.added += 1;
  }

  if (failure) throw failure;
  if (result.aborted) return result;

  if (result.missing.length) {
    archive.append(
      `These files could not be read from storage and are not in this ZIP:\n${result.missing.join("\n")}\n`,
      { name: "missing-files.txt" }
    );
  }
  await archive.finalize();
  if (failure) throw failure;
  return result;
};
