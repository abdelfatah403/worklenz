/**
 * Rules for the images of Waymark nodes (panoramas, plain images, cubemap faces). These are the
 * rules of the Waymark app itself (panoramas.mjs): a single image or six cube faces, a few image
 * types checked by their first bytes, and a total size cap.
 */

export const PANORAMA_IMAGE_TYPES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/gif": "gif",
};

/** Mode of a node that holds any file (a PDF, a video, a zip...). It is stored and served as a download, never shown inline. */
export const FILE_MODE = "file";

const SINGLE_IMAGE_MODES = new Set(["image", "equirectangular", "atlas", "homestyler", FILE_MODE]);

/** The app's cap for one node: all its files together. */
export const MAX_PANORAMA_TOTAL_BYTES = 72 * 1024 * 1024;
/** A node of mode "file" may hold one file of up to 3 GB (the same cap as videos on the Reference board). */
export const MAX_FILE_BYTES = 3 * 1024 * 1024 * 1024;
export const GENERIC_FILE_TYPE = "application/octet-stream";

/** A file name that is safe to store and to put in a download header. */
export function cleanFileName(value: unknown, fallback = "file"): string {
  const text = typeof value === "string" ? value : "";
  // eslint-disable-next-line no-control-regex
  const cleaned = text.replace(/[\u0000-\u001f\u007f/\\"]/g, "").trim().slice(0, 200);
  return cleaned || fallback;
}

/** How many images a mode needs (0 for an unknown mode). */
export function panoramaImageCount(mode: unknown): number {
  if (typeof mode !== "string") return 0;
  if (SINGLE_IMAGE_MODES.has(mode)) return 1;
  return mode === "cube" ? 6 : 0;
}

/** Real image type from the first bytes (never the type the browser claims), or null. */
export function sniffPanoramaImageType(data: Buffer): string | null {
  if (data.length < 12) return null;
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "image/jpeg";
  if (data.toString("hex", 0, 8) === "89504e470d0a1a0a") return "image/png";
  if (data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  if (/^GIF8[79]a$/.test(data.toString("latin1", 0, 6))) return "image/gif";
  if (data.toString("latin1", 4, 8) === "ftyp" && /avif|avis/.test(data.toString("latin1", 8, Math.min(32, data.length)))) {
    return "image/avif";
  }
  return null;
}
