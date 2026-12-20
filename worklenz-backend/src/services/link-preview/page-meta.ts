export interface IPageMeta {
  title: string | null;
  description: string | null;
  siteName: string | null;
  imageUrl: string | null;
}

// Pages can be written to be slow to read, so only so much of one is looked at.
const MAX_TAG_LENGTH = 3_000;
const MAX_META_TAGS = 300;

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", laquo: "«", raquo: "»", middot: "·", bull: "•", copy: "©", reg: "®", trade: "™",
};

const decodeEntities = (text: string): string =>
  text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi, (entity, decimal, hex, name) => {
    if (name) return NAMED_ENTITIES[name.toLowerCase()] ?? entity;
    const code = decimal ? parseInt(decimal, 10) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });

/** The end of a tag, skipping any ">" inside quotes; -1 when it has none within reach. */
const findTagEnd = (html: string, start: number): number => {
  let quote = "";
  const limit = Math.min(html.length, start + MAX_TAG_LENGTH);
  for (let i = start; i < limit; i++) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === ">") return i;
  }
  return -1;
};

const readAttributes = (tag: string): Record<string, string> => {
  const attributes: Record<string, string> = {};
  for (const [, name, double, single, bare] of tag.matchAll(/([a-z:-]{1,40})\s{0,3}=\s{0,3}(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) {
    attributes[name.toLowerCase()] ??= double ?? single ?? bare ?? "";
  }
  return attributes;
};

const clean = (value: string | undefined, maxLength: number): string | null => {
  const text = decodeEntities(value ?? "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.length > maxLength ? `${text.slice(0, maxLength - 1).trimEnd()}…` : text;
};

/** Decodes a page with the charset it names; older Arabic sites still use windows-1256. */
export const decodePage = (body: Buffer, contentType: string): string => {
  const named =
    /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ??
    /<meta[^<>]{0,200}charset=["']?([\w-]+)/i.exec(body.subarray(0, 4096).toString("latin1"))?.[1];
  try {
    return new TextDecoder(named || "utf-8").decode(body);
  } catch {
    return body.toString("utf8");
  }
};

/** Reads what a page says about itself for previews (Open Graph, then Twitter, then plain HTML). */
export const readPageMeta = (html: string, pageUrl: string): IPageMeta => {
  const meta: Record<string, string> = {};
  const lower = html.toLowerCase();
  let count = 0;
  for (let at = lower.indexOf("<meta"); at !== -1 && count < MAX_META_TAGS; at = lower.indexOf("<meta", at + 5)) {
    count += 1;
    const end = findTagEnd(html, at);
    if (end === -1) continue;
    const attributes = readAttributes(html.slice(at + 5, end));
    const key = (attributes.property || attributes.name || "").toLowerCase();
    if (key && attributes.content && !(key in meta)) meta[key] = attributes.content;
  }

  const titleStart = lower.indexOf("<title");
  const titleOpen = titleStart === -1 ? -1 : findTagEnd(html, titleStart);
  const titleEnd = titleOpen === -1 ? -1 : lower.indexOf("</title", titleOpen);
  const titleTag = titleEnd === -1 ? undefined : html.slice(titleOpen + 1, Math.min(titleEnd, titleOpen + 1000));

  const image = meta["og:image:secure_url"] || meta["og:image"] || meta["og:image:url"] || meta["twitter:image"] || meta["twitter:image:src"];
  let imageUrl: string | null = null;
  if (image) {
    try {
      imageUrl = new URL(decodeEntities(image).trim(), pageUrl).href;
    } catch {
      // not an address
    }
  }
  return {
    title: clean(meta["og:title"], 200) ?? clean(meta["twitter:title"], 200) ?? clean(titleTag, 200),
    description:
      clean(meta["og:description"], 300) ?? clean(meta["twitter:description"], 300) ?? clean(meta.description, 300),
    siteName: clean(meta["og:site_name"], 80),
    imageUrl,
  };
};
