import path from "path";

/**
 * Shared rules for inbox chat attachments uploaded straight from the browser to
 * object storage (presigned PUT). The file bytes never pass through Node, so
 * the limit is no longer bound by the JSON body parser or process memory.
 */

// Same ceiling as task attachments / project files (Business plan: 6 GB).
export const MAX_CHAT_UPLOAD_BYTES = 6 * 1024 * 1024 * 1024;
export const MAX_CHAT_UPLOAD_LABEL = "6 GB";

// Executables/scripts plus formats a browser would render inline from the
// storage origin (html/svg), which would otherwise allow stored XSS.
const BLOCKED_CHAT_EXTENSIONS = new Set([
  "exe", "bat", "cmd", "com", "pif", "scr", "vbs", "js", "jar", "app", "deb",
  "rpm", "dmg", "pkg", "sh", "ps1", "dll", "msi", "html", "htm", "xhtml", "svg",
]);

export interface IChatUploadMeta {
  extension: string;
  /** Present when the request was rejected. */
  error?: string;
}

export const validateChatUploadMeta = (fileName: unknown, size: unknown): IChatUploadMeta => {
  if (typeof fileName !== "string" || !fileName.trim()) {
    return { extension: "", error: "File name is required" };
  }
  if (typeof size !== "number" || !Number.isFinite(size) || size <= 0) {
    return { extension: "", error: "A valid file size is required" };
  }
  if (size > MAX_CHAT_UPLOAD_BYTES) {
    return { extension: "", error: `Max file size is ${MAX_CHAT_UPLOAD_LABEL} per file.` };
  }

  const extension = path.extname(fileName).replace(".", "").toLowerCase();
  if (!/^[a-z0-9]{1,16}$/.test(extension)) {
    return { extension: "", error: "A valid file extension is required." };
  }
  if (BLOCKED_CHAT_EXTENSIONS.has(extension)) {
    return { extension, error: `File type .${extension} is not allowed for security.` };
  }
  return { extension };
};
