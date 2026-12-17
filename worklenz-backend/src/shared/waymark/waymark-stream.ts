import fs from "fs/promises";
import { pipeline } from "stream/promises";
import { Request, Response } from "express";

import { getObjectSize, getObjectStream } from "../storage";
import { parseRangeHeader } from "../../controllers/project-reference-board-controller";
import { log_error } from "../utils";

/** Reads the first bytes of an uploaded temporary file (to recognise images by their content). */
export async function readHead(filePath: string, length = 64): Promise<Buffer> {
  const handle = await fs.open(filePath, "r");
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/** Removes multer's temporary files. */
export async function removeTemporaryFiles(files: Array<{ path?: string }> | undefined): Promise<void> {
  await Promise.all((files ?? []).map(file => (file.path ? fs.unlink(file.path).catch(() => undefined) : undefined)));
}

/**
 * Streams a stored object, with `Range` support (large files and videos), never loading it into memory.
 * Returns false when the object is not in storage (the caller answers 404).
 */
export async function sendStoredObject(
  req: Request,
  res: Response,
  key: string,
  knownSize: number | null,
  headers: Record<string, string>
): Promise<boolean> {
  let size = Number(knownSize);
  if (!Number.isSafeInteger(size) || size <= 0) size = (await getObjectSize(key)) ?? 0;
  if (size <= 0) {
    const empty = await getObjectStream(key);
    if (!empty) return false;
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
    res.setHeader("Content-Length", "0");
    res.status(200).end();
    empty.destroy();
    return true;
  }
  const range = parseRangeHeader(req.headers.range, size);
  if (range === "unsatisfiable") {
    res.setHeader("Content-Range", `bytes */${size}`);
    res.status(416).end();
    return true;
  }
  const stream = await getObjectStream(key, range ?? undefined);
  if (!stream) return false;
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.setHeader("Accept-Ranges", "bytes");
  if (range) {
    res.setHeader("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
    res.setHeader("Content-Length", String(range.end - range.start + 1));
    res.status(206);
  } else {
    res.setHeader("Content-Length", String(size));
    res.status(200);
  }
  try {
    await pipeline(stream, res);
  } catch (error) {
    // A viewer that seeks or closes aborts the request: that is not an error.
    const code = (error as { code?: string } | null)?.code;
    if (code !== "ERR_STREAM_PREMATURE_CLOSE") log_error(error);
  }
  return true;
}
