import { layoutSlots } from "./reference-board-export.service";

/**
 * Team templates of the reference board: pure helpers for the items a template holds.
 * A template's items are ordinary board items whose picture and video ids point at the template's
 * own stored copies; these helpers find those ids, swap them and take the media out.
 */

export interface ITemplateItem {
  id?: string;
  type?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  z_index?: number;
  data?: Record<string, unknown>;
}

/** Most items one template can hold. */
export const MAX_TEMPLATE_ITEMS = 1000;
/** Largest `items` JSON of one template. */
export const MAX_TEMPLATE_ITEMS_BYTES = 5 * 1024 * 1024;
/** Most stored files (pictures, videos, posters) one template can copy. */
export const MAX_TEMPLATE_FILES = 300;
/** Largest total size of the files one template copies. */
export const MAX_TEMPLATE_MEDIA_BYTES = 500 * 1024 * 1024;
/** Largest thumbnail (decoded). */
export const MAX_TEMPLATE_THUMBNAIL_BYTES = 400 * 1024;
/** Most templates one team can keep. */
export const MAX_TEMPLATES_PER_TEAM = 200;
export const MAX_TEMPLATE_NAME_LENGTH = 120;
export const MAX_TEMPLATE_DESCRIPTION_LENGTH = 1000;

const MEDIA_KEYS = ["image_id", "video_id", "poster_id"] as const;

const emptySlot = (slot: Record<string, unknown>): Record<string, unknown> =>
  typeof slot.caption === "string" ? { caption: slot.caption } : {};

/**
 * The items with every stored file id passed through `mapId`. A picture or video whose id maps to
 * nothing becomes an empty placeholder (see `withoutMedia`); a video only loses a missing poster.
 */
export const remapTemplateMedia = (items: ITemplateItem[], mapId: (id: string) => string | undefined): ITemplateItem[] =>
  items.map(item => {
    const data = item.data ?? {};
    const mapped = (value: unknown) => (typeof value === "string" ? mapId(value.toLowerCase()) : undefined);
    if (item.type === "image") {
      const imageId = mapped(data.image_id);
      return imageId ? { ...item, data: { ...data, image_id: imageId } } : placeholderFor(item);
    }
    if (item.type === "video") {
      const videoId = mapped(data.video_id);
      if (!videoId) return placeholderFor(item);
      const { poster_id: posterId, ...rest } = data;
      const poster = mapped(posterId);
      return { ...item, data: { ...rest, video_id: videoId, ...(poster ? { poster_id: poster } : {}) } };
    }
    if (item.type === "layout") {
      const slots = layoutSlots(data).map(slot => {
        if (slot.image_id === undefined) return slot;
        const imageId = mapped(slot.image_id);
        return imageId ? { ...slot, image_id: imageId } : emptySlot(slot);
      });
      return { ...item, data: { ...data, layout: { ...(data.layout as Record<string, unknown>), slots } } };
    }
    return item;
  });

/**
 * An image or video item as an empty placeholder of the same place and size: a one-slot layout,
 * so a picture can be dropped straight into it.
 */
export const placeholderFor = (item: ITemplateItem): ITemplateItem => ({
  ...item,
  type: "layout",
  data: {
    ...(item.data?.locked ? { locked: true } : {}),
    layout: { preset: "grid", cols: [1], rows: [1], slots: [{}], gap: 0, padding: 0, radius: 0 },
  },
});

/** The items without any picture or video: image and video items and layout slots become empty placeholders. */
export const withoutMedia = (items: ITemplateItem[]): ITemplateItem[] => remapTemplateMedia(items, () => undefined);

/** True when any item still points at a stored file. */
export const hasMedia = (items: ITemplateItem[]): boolean =>
  items.some(item => {
    const data = item.data ?? {};
    if (item.type === "layout") return layoutSlots(data).some(slot => typeof slot.image_id === "string");
    return MEDIA_KEYS.some(key => typeof data[key] === "string");
  });

/**
 * Reads a thumbnail sent as a `data:` URL (PNG or JPEG). Returns null when it is missing,
 * malformed, of another type or over the size limit: the template is then saved without one.
 */
export const readThumbnail = (value: unknown): { buffer: Buffer; mimeType: string; extension: string } | null => {
  if (typeof value !== "string") return null;
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(value);
  if (!match) return null;
  const buffer = Buffer.from(match[2], "base64");
  if (!buffer.length || buffer.length > MAX_TEMPLATE_THUMBNAIL_BYTES) return null;
  const isPng = buffer[0] === 0x89 && buffer.toString("latin1", 1, 4) === "PNG";
  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (!isPng && !isJpeg) return null;
  return isPng
    ? { buffer, mimeType: "image/png", extension: "png" }
    : { buffer, mimeType: "image/jpeg", extension: "jpg" };
};
