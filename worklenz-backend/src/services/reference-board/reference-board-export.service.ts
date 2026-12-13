import archiver from "archiver";
import { Readable, Writable } from "stream";

import { sanitizeFilename } from "../../shared/sanitize-filename";

/** A board item, as the board's GET handler reads it from `project_reference_items`. */
export interface IReferenceBoardItemRow {
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  z_index: number;
  data: Record<string, unknown> | null;
}

/** A stored image, video or video poster of the project (`project_reference_images`). */
export interface IReferenceBoardFileRow {
  id: string;
  storage_key: string;
  mime_type: string;
}

/** How the export reads stored files (see `getObjectSize` and `getObjectStream` in shared/storage). */
export interface IReferenceBoardStorage {
  /** Size of the stored object, or null when it is not in storage. */
  getSize: (key: string) => Promise<number | null>;
  /** Opens the stored object for reading, or null when it cannot be read. */
  openStream: (key: string) => Promise<Readable | null>;
}

export interface IReferenceBoardZipResult {
  /** Items written to `board.json`. */
  items: number;
  /** Image, video and poster files written to the ZIP. */
  files: number;
  /** Image and video items left out because their file is missing. */
  skippedItems: number;
  /** True when the client went away before the ZIP was complete. */
  aborted: boolean;
}

/** One item of `board.json`, the shape the board's Import reads. */
interface IManifestItem {
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  z_index: number;
  data: Record<string, unknown>;
  image?: string;
  video?: string;
  poster?: string;
}

type FileKind = "image" | "video";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const IMAGE_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

const VIDEO_EXTENSIONS: Record<string, string> = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

const MAX_PROJECT_NAME_LENGTH = 80;

/** How often the output is looked at again while it still holds the previous file. */
const OUTPUT_POLL_MS = 20;

/** Path of a file inside the ZIP: `images/<id>.<ext>` for images and posters, `videos/<id>.<ext>` for videos. */
const zipEntryName = (kind: FileKind, file: IReferenceBoardFileRow): string =>
  kind === "video"
    ? `videos/${file.id}.${VIDEO_EXTENSIONS[file.mime_type] ?? "mp4"}`
    : `images/${file.id}.${IMAGE_EXTENSIONS[file.mime_type] ?? "jpg"}`;

/** The slots of a layout item's data (an empty list for anything else or a malformed layout). */
export const layoutSlots = (data: Record<string, unknown> | null | undefined): Record<string, unknown>[] => {
  const slots = (data?.layout as { slots?: unknown } | undefined)?.slots;
  return Array.isArray(slots) ? slots.map(slot => (slot && typeof slot === "object" ? (slot as Record<string, unknown>) : {})) : [];
};

/**
 * Ids of the stored files the items point at, each once: an image item's image, a video item's video
 * and poster. Ids that are not UUIDs are left out, so the list is safe to use in a `uuid[]` query.
 */
export const referencedFileIds = (items: IReferenceBoardItemRow[]): string[] => {
  const ids = new Set<string>();
  for (const item of items) {
    const data = item.data ?? {};
    const candidates =
      item.type === "image"
        ? [data.image_id]
        : item.type === "video"
          ? [data.video_id, data.poster_id]
          : item.type === "layout"
            ? layoutSlots(data).map(slot => slot.image_id)
            : [];
    for (const id of candidates) {
      if (typeof id === "string" && UUID_RE.test(id)) ids.add(id.toLowerCase());
    }
  }
  return [...ids];
};

/** `<project name>-reference-board.zip`, with the characters a file name cannot hold removed. */
export const referenceBoardZipFileName = (projectName: string | null | undefined): string => {
  const safeName = Array.from(sanitizeFilename((projectName ?? "").trim() || "project"))
    .slice(0, MAX_PROJECT_NAME_LENGTH)
    .join("")
    .trim();
  return `${safeName}-reference-board.zip`;
};

/**
 * `Content-Disposition` of a download: an ASCII-only `filename` for old clients and the real name in
 * `filename*` (RFC 5987), which is how a name in Arabic or any other script reaches the browser.
 */
export const attachmentContentDisposition = (fileName: string): string => {
  const asciiName = fileName.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "");
  const encodedName = encodeURIComponent(fileName).replace(
    /['()*]/g,
    char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `attachment; filename="${asciiName}"; filename*=UTF-8''${encodedName}`;
};

/**
 * Writes the board to `output` as one ZIP: every image, video and poster the items use, each once and
 * stored as it is (no compression), then `board.json`, which lists the items and names their files.
 *
 * Files are streamed from storage one at a time and the next one is opened only when the output has
 * taken the one before, so memory use does not grow with the size of the videos or of the board.
 * An image or video item whose file is missing is left out; a video keeps its place without its poster.
 *
 * `files` must hold rows of this project only: a file that is not in it counts as missing.
 *
 * When the client goes away, reading stops and the open storage stream is destroyed. When storage fails
 * in the middle of a file, the output is destroyed (never ended as if the ZIP were complete) and the
 * error is thrown.
 */
export const streamReferenceBoardZip = async (
  output: Writable,
  items: IReferenceBoardItemRow[],
  files: IReferenceBoardFileRow[],
  storage: IReferenceBoardStorage
): Promise<IReferenceBoardZipResult> => {
  const result: IReferenceBoardZipResult = { items: 0, files: 0, skippedItems: 0, aborted: false };
  if (output.destroyed) {
    result.aborted = true;
    return result;
  }

  // Media entries are stored one by one (`store: true` below); only board.json is deflated.
  const archive = archiver("zip");
  const filesById = new Map(files.map(file => [file.id.toLowerCase(), file]));
  /** Entry name -> whether that file made it into the ZIP. */
  const packed = new Map<string, boolean>();
  const state: {
    failure: Error | null;
    /** The storage stream being read. */
    source: Readable | null;
    /** Entries the archive has finished writing. */
    entries: number;
    wake: (() => void) | null;
  } = { failure: null, source: null, entries: 0, wake: null };

  const isStopped = () => result.aborted || state.failure !== null;

  const wakeUp = () => {
    const resume = state.wake;
    state.wake = null;
    if (resume) resume();
  };

  /** Waits for the next event of the archive or the output (or for `ms`, when given). */
  const pause = (ms?: number) =>
    new Promise<void>(resolve => {
      const timer = ms === undefined ? null : setTimeout(wakeUp, ms);
      state.wake = () => {
        if (timer) clearTimeout(timer);
        resolve();
      };
    });

  /** Stops reading from storage and detaches the output, so nothing can end it as a complete ZIP. */
  const stop = () => {
    archive.unpipe(output);
    if (state.source) state.source.destroy();
    state.source = null;
    archive.abort();
    archive.destroy();
    wakeUp();
  };

  const abort = () => {
    if (isStopped()) return;
    result.aborted = true;
    stop();
  };

  const fail = (error: Error) => {
    if (isStopped()) return;
    state.failure = error;
    stop();
    output.destroy();
  };

  archive.on("error", fail);
  archive.on("entry", () => {
    state.entries += 1;
    wakeUp();
  });
  output.on("drain", wakeUp);
  output.on("finish", wakeUp);
  output.on("error", abort);
  // The client closed the download.
  output.on("close", () => {
    if (!output.writableFinished) abort();
  });

  archive.pipe(output);

  /** The file before must have left the archive's buffers before the next one is opened. */
  const waitForOutput = async () => {
    const isBusy = () => archive.readableLength > 0 || archive.writableLength > 0 || output.writableNeedDrain;
    while (!isStopped() && isBusy()) await pause(OUTPUT_POLL_MS);
  };

  /** Puts the file in the ZIP (once) and returns its entry name, or null when the file is missing. */
  const pack = async (kind: FileKind, id: unknown): Promise<string | null> => {
    const file = typeof id === "string" ? filesById.get(id.toLowerCase()) : undefined;
    if (!file) return null;

    const name = zipEntryName(kind, file);
    const isPacked = packed.get(name);
    if (isPacked !== undefined) return isPacked ? name : null;

    // Asked before the file is appended: an object that is gone must not break the archive.
    let source: Readable | null = null;
    if ((await storage.getSize(file.storage_key)) !== null) {
      await waitForOutput();
      if (!isStopped()) source = await storage.openStream(file.storage_key);
    }
    if (isStopped()) {
      if (source) source.destroy();
      return null;
    }
    if (!source) {
      packed.set(name, false);
      return null;
    }

    // The archive reads the stream through a pipe, which does not pass errors on: without this
    // listener a failed read would leave the entry, and the download, waiting forever.
    let isRead = false;
    source.on("error", (error: Error) => {
      if (!isRead) fail(error);
    });
    state.source = source;

    // Wait until this file is written before going on to the next one.
    const written = state.entries + 1;
    archive.append(source, { name, store: true });
    while (state.entries < written && !isStopped()) await pause();
    if (isStopped()) return null;

    isRead = true;
    state.source = null;
    packed.set(name, true);
    result.files += 1;
    return name;
  };

  const manifestItems: IManifestItem[] = [];
  for (const item of items) {
    if (isStopped()) break;

    const { image_id: imageId, video_id: videoId, poster_id: posterId, ...data } = item.data ?? {};
    const entry: IManifestItem = {
      type: item.type,
      x: Number(item.x),
      y: Number(item.y),
      width: Number(item.width),
      height: Number(item.height),
      z_index: Number(item.z_index),
      data,
    };

    if (item.type === "image") {
      const image = await pack("image", imageId);
      if (isStopped()) break;
      if (!image) {
        result.skippedItems += 1;
        continue;
      }
      entry.image = image;
    } else if (item.type === "video") {
      const video = await pack("video", videoId);
      if (isStopped()) break;
      if (!video) {
        result.skippedItems += 1;
        continue;
      }
      entry.video = video;
      const poster = await pack("image", posterId);
      if (isStopped()) break;
      if (poster) entry.poster = poster;
    } else if (item.type === "layout") {
      // Each slot names its image file (`image`) in place of the stored id; a slot whose file is
      // missing is written as an empty slot, the layout itself is kept.
      const slots: Record<string, unknown>[] = [];
      for (const slot of layoutSlots(item.data)) {
        const { image_id: slotImageId, ...rest } = slot;
        const image = slotImageId ? await pack("image", slotImageId) : null;
        if (isStopped()) break;
        slots.push(image ? { ...rest, image } : typeof rest.caption === "string" ? { caption: rest.caption } : {});
      }
      if (isStopped()) break;
      entry.data = { ...data, layout: { ...(data.layout as Record<string, unknown>), slots } };
    }

    manifestItems.push(entry);
  }

  if (!isStopped()) {
    const manifest = {
      version: 1,
      source: "worklenz",
      exported_at: new Date().toISOString(),
      items: manifestItems,
    };
    archive.append(JSON.stringify(manifest), { name: "board.json" });
    // finalize() settles only once the output has taken the whole archive, which never happens when
    // the client leaves at this point: the end of the download is read from the output instead.
    archive.finalize().catch(fail);
    while (!output.writableFinished && !isStopped()) await pause();
  }

  if (state.failure) throw state.failure;
  if (!result.aborted) result.items = manifestItems.length;
  return result;
};
