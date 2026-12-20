import { createHash } from "crypto";
import sharp from "sharp";
import db from "../../config/db";
import { getPublicUrl, getRootDir, uploadBuffer } from "../../shared/storage";
import { extractUrls } from "../../shared/url-extractor";
import { decodePage, readPageMeta } from "./page-meta";
import { fetchPublic, parsePublicUrl } from "./public-http";

export interface ILinkPreview {
  url: string;
  title: string | null;
  description: string | null;
  site_name: string;
  image_url: string | null;
  image_width: number | null;
  image_height: number | null;
}

const PAGE_TIMEOUT_MS = 6_000;
const IMAGE_TIMEOUT_MS = 5_000;
const MAX_PAGE_BYTES = 1_500_000;
const MAX_IMAGE_BYTES = 6_000_000;
/** Pictures are shown at most this wide, twice over for sharp screens. */
const IMAGE_WIDTH = 640;
/** A page that could not be read is tried again sooner than one that was. */
const FOUND_FOR = "7 days";
const NOT_FOUND_FOR = "1 hour";

const IS_FRESH = `fetched_at > NOW() - (CASE WHEN is_found THEN INTERVAL '${FOUND_FOR}' ELSE INTERVAL '${NOT_FOUND_FOR}' END)`;

const hashOf = (url: string) => createHash("sha256").update(url).digest("hex");

/** The same link with or without its #part is one page. */
const toPageUrl = (value: unknown): string | null => {
  const url = parsePublicUrl(value);
  if (!url) return null;
  url.hash = "";
  return url.href;
};

const toPreview = (row: any): ILinkPreview | null =>
  row.is_found
    ? {
      url: row.url,
      title: row.title,
      description: row.description,
      site_name: row.site_name || new URL(row.url).hostname.replace(/^www\./, ""),
      image_url: row.image_key ? getPublicUrl(row.image_key) : null,
      image_width: row.image_width,
      image_height: row.image_height,
    }
    : null;

export class LinkPreviewService {

  private static readonly running = new Map<string, Promise<ILinkPreview | null>>();

  /** The preview of a link, read from its page the first time. Null when it has nothing to show. */
  public static async get(value: unknown): Promise<ILinkPreview | null> {
    const url = toPageUrl(value);
    if (!url) return null;
    const saved = await db.query(`SELECT * FROM link_previews WHERE url_hash = $1 AND ${IS_FRESH}`, [hashOf(url)]);
    if (saved.rows[0]) return toPreview(saved.rows[0]);

    // A link sent to a group is asked for by everyone at once: read it once.
    let reading = this.running.get(url);
    if (!reading) {
      reading = this.read(url).finally(() => this.running.delete(url));
      this.running.set(url, reading);
    }
    return reading;
  }

  /**
   * Puts `link_preview` on messages whose link is already known, so a chat opens with its previews in
   * place. Left out for a link never read before (the page asks for it), null when there is none to show.
   */
  public static async attach<T extends { content?: string; hide_link_preview?: boolean; is_deleted?: boolean }>(
    messages: T[]
  ): Promise<(T & { link_preview?: ILinkPreview | null })[]> {
    const links = messages.map(message =>
      message.is_deleted || message.hide_link_preview ? null : toPageUrl(extractUrls(message.content || "")[0])
    );
    const hashes = [...new Set(links.filter((url): url is string => !!url).map(hashOf))];
    const known = new Map<string, ILinkPreview | null>();
    if (hashes.length) {
      const result = await db.query("SELECT * FROM link_previews WHERE url_hash = ANY($1::CHAR(64)[])", [hashes]);
      for (const row of result.rows) known.set(row.url_hash, toPreview(row));
    }
    return messages.map((message, index) => {
      const url = links[index];
      if (!url) return { ...message, link_preview: null };
      const hash = hashOf(url);
      return known.has(hash) ? { ...message, link_preview: known.get(hash) } : message;
    });
  }

  private static async read(url: string): Promise<ILinkPreview | null> {
    let preview: Awaited<ReturnType<typeof LinkPreviewService.readPage>> = null;
    try {
      preview = await this.readPage(url);
    } catch {
      // Not there, too slow or not allowed: remembered as a link without a preview.
    }
    const result = await db.query(
      `INSERT INTO link_previews (url_hash, url, title, description, site_name, image_key, image_width, image_height, is_found)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (url_hash) DO UPDATE
         SET title = EXCLUDED.title, description = EXCLUDED.description, site_name = EXCLUDED.site_name,
             image_key = EXCLUDED.image_key, image_width = EXCLUDED.image_width, image_height = EXCLUDED.image_height,
             is_found = EXCLUDED.is_found, fetched_at = NOW()
       RETURNING *`,
      [
        hashOf(url), url, preview?.title ?? null, preview?.description ?? null, preview?.siteName ?? null,
        preview?.image?.key ?? null, preview?.image?.width ?? null, preview?.image?.height ?? null, !!preview,
      ]
    );
    return toPreview(result.rows[0]);
  }

  private static async readPage(url: string) {
    const page = await fetchPublic(url, {
      accept: "text/html,application/xhtml+xml,image/*;q=0.8",
      isWanted: type => /^(text\/html|application\/xhtml\+xml|image\/)/.test(type),
      maxBytes: MAX_PAGE_BYTES,
      canBeCut: true,
      isEnough: chunk => chunk.includes("</head>"),
      signal: AbortSignal.timeout(PAGE_TIMEOUT_MS),
    });
    if (!page) return null;

    // A link straight to a picture.
    if (page.contentType.startsWith("image/")) {
      const image = await this.saveImage(url, url);
      return image && { title: null, description: null, siteName: null, image };
    }

    const meta = readPageMeta(decodePage(page.body, page.contentType), page.url);
    if (!meta.title) return null;
    const image = meta.imageUrl ? await this.saveImage(url, meta.imageUrl) : null;
    return { title: meta.title, description: meta.description, siteName: meta.siteName, image };
  }

  /**
   * Keeps a small copy of the picture. Loading the original in the chat would tell that site who
   * reads the message and when.
   */
  private static async saveImage(pageUrl: string, imageUrl: string) {
    try {
      const file = await fetchPublic(imageUrl, {
        accept: "image/*",
        // Not SVG: it is a document that can load other things.
        isWanted: type => type.startsWith("image/") && !type.includes("svg"),
        maxBytes: MAX_IMAGE_BYTES,
        signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
      });
      if (!file) return null;
      const { data, info } = await sharp(file.body, { limitInputPixels: 50_000_000 })
        .rotate()
        .resize({ width: IMAGE_WIDTH, height: IMAGE_WIDTH, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 78 })
        .toBuffer({ resolveWithObject: true });
      // A tracking dot is not a picture.
      if (info.width < 32 || info.height < 32) return null;
      const key = `${getRootDir()}/link-previews/${hashOf(pageUrl)}.webp`;
      return (await uploadBuffer(data, "image/webp", key)) ? { key, width: info.width, height: info.height } : null;
    } catch {
      return null;
    }
  }
}
