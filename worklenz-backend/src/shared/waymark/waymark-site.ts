/**
 * Copies of local websites for Waymark's Web Showcase nodes: path rules and content types.
 * A copy is a folder the user picked in the browser (an HTML page and everything next to it).
 */

export const MAX_UPLOAD_BYTES = 3 * 1024 * 1024 * 1024;
export const MAX_SITE_FILES = 20000;

const CONTENT_TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8", cjs: "text/javascript; charset=utf-8",
  json: "application/json", webmanifest: "application/manifest+json", txt: "text/plain; charset=utf-8",
  xml: "application/xml", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
  avif: "image/avif", gif: "image/gif", webp: "image/webp", ico: "image/x-icon", bmp: "image/bmp",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf",
  mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav", mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime",
  wasm: "application/wasm", glb: "model/gltf-binary", gltf: "model/gltf+json", pdf: "application/pdf", csv: "text/csv",
  map: "application/json", ktx2: "image/ktx2",
};

export function siteContentType(filePath: string): string {
  const extension = filePath.split(".").pop()?.toLowerCase() ?? "";
  return CONTENT_TYPES[extension] ?? "application/octet-stream";
}

/** A relative path made safe: forward slashes, no empty, "." or ".." parts, no control characters. */
export function cleanSitePath(value: unknown): string | null {
  if (typeof value !== "string" || !value || value.length > 1024) return null;
  const parts = value.replace(/\\/g, "/").split("/").filter(part => part !== "" && part !== ".");
  // eslint-disable-next-line no-control-regex
  if (!parts.length || parts.some(part => part === ".." || /[\u0000-\u001f\u007f]/.test(part))) return null;
  return parts.join("/");
}

/** Drops the folder name the browser puts in front of every path when a whole folder is picked. */
export function stripCommonFolder(paths: string[]): string[] {
  if (paths.length < 2 && !paths[0]?.includes("/")) return paths;
  const first = paths[0].split("/")[0];
  const shared = paths.every(item => item.includes("/") && item.split("/")[0] === first);
  return shared ? paths.map(item => item.slice(first.length + 1)) : paths;
}

/** The page to open: the one asked for, else index.html at the top, else the shallowest HTML page. */
export function chooseEntry(paths: string[], wanted?: string | null): string | null {
  const isHtml = (item: string) => /\.html?$/i.test(item);
  if (wanted && paths.includes(wanted) && isHtml(wanted)) return wanted;
  const index = paths.find(item => /^index\.html?$/i.test(item));
  if (index) return index;
  const pages = paths.filter(isHtml).sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
  return pages[0] ?? null;
}

/** URL path of a file of a site, each part encoded. */
export function encodeSitePath(filePath: string): string {
  return filePath.split("/").map(encodeURIComponent).join("/");
}

/**
 * Headers of every file of a copied website. The sandbox without allow-same-origin gives the page an
 * opaque origin: it cannot read Worklenz cookies or storage, nor call the API as the user. Its own
 * files are public to anyone holding the token, so they may be read cross-origin (module scripts,
 * fetch and WebGL textures need that from an opaque origin).
 */
export const SITE_HEADERS: Record<string, string> = {
  "Content-Security-Policy":
    "sandbox allow-scripts allow-forms allow-popups allow-pointer-lock allow-modals allow-downloads allow-presentation",
  "Access-Control-Allow-Origin": "*",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "public, max-age=3600",
};
