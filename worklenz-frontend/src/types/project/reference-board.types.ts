export type ReferenceItemType =
  | 'image'
  | 'video'
  | 'text'
  | 'note'
  | 'shape'
  | 'frame'
  | 'line'
  | 'draw'
  | 'layout';

/** One cell of an image layout: empty, or a picture fitted into it. */
export interface IReferenceLayoutSlot {
  image_id?: string;
  /** How the picture fills the cell: cropped to cover it (default) or shown whole. */
  fit?: 'cover' | 'contain';
  /** Which part of a cropped picture shows: 0..1 across and down (0.5 = centred). */
  ox?: number;
  oy?: number;
  /** Extra zoom of the picture inside its cell (1 = fitted). */
  zoom?: number;
  /** The picture's own size in pixels (only the proportions matter). */
  w?: number;
  h?: number;
  caption?: string;
  /** Who put the picture in, and when (shown like the uploader label of an image item). */
  by?: string | null;
  by_name?: string | null;
  by_avatar?: string | null;
  at?: string;
}

/** A ready-made grid of image cells ("slots"). Columns and rows are proportions; sizes are board units. */
export interface IReferenceLayout {
  /** `grid` (equal cells) or the key of a mixed layout (see board-layouts.ts). */
  preset: string;
  cols: number[];
  rows: number[];
  /** One entry per cell, in reading order. */
  slots: IReferenceLayoutSlot[];
  gap: number;
  padding: number;
  radius: number;
  /** Shows a caption line under each picture. */
  captions?: boolean;
}

/** Type-specific payload of a board item. Points are normalized (0..1) to the item's box. */
export interface IReferenceItemData {
  image_id?: string;
  /** Video items: the stored video file. */
  video_id?: string;
  /** Video items: a stored image of the first frame, shown until the video is played. */
  poster_id?: string;
  /** Video items: the original file name, used as a label and when exporting. */
  video_name?: string;
  /** Video items: length in seconds, when the browser could read it. */
  duration?: number;
  text?: string;
  fill?: string;
  stroke?: string;
  stroke_width?: number;
  color?: string;
  font_size?: number;
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
  points?: number[][];
  /** Shape items: outline to draw (a rounded box when omitted). */
  shape?: 'rect' | 'ellipse' | 'diamond';
  /** Line items: draw an arrowhead at the end point. */
  arrow?: boolean;
  /** Locked items stay where they are until unlocked. */
  locked?: boolean;
  /** Opacity (0..1) of the fill colour of notes, shapes and frames; fully opaque when omitted. */
  fill_opacity?: number;
  /**
   * Outline of text, notes, shapes and frames. When omitted a shape has a solid one and the
   * others none (a frame keeps its faint edge). Colour and width come from `stroke` and `stroke_width`.
   */
  border_style?: ReferenceBorderStyle;
  /** Layout items: the grid and what its cells hold. */
  layout?: IReferenceLayout;
}

export type ReferenceBorderStyle = 'none' | 'solid' | 'dashed';

export interface IReferenceItem {
  id: string;
  type: ReferenceItemType;
  x: number;
  y: number;
  width: number;
  height: number;
  z_index: number;
  data: IReferenceItemData;
  created_by?: string | null;
  /** Name of the user who added the item; null when that user no longer exists. */
  created_by_name?: string | null;
  /** Avatar of the user who added the item, when they have one. */
  created_by_avatar?: string | null;
  created_at?: string;
  updated_at?: string;
}

/** The signed-in user, recorded on the items they add so the board can show who added them. */
export interface IReferenceUploader {
  id: string;
  name: string | null;
  avatar: string | null;
}

export type IReferenceItemPatch = Partial<Omit<IReferenceItem, 'id' | 'type'>> & { id: string };

export interface IReferenceComment {
  id: string;
  parent_id: string | null;
  x: number;
  y: number;
  body: string;
  is_resolved: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  author_name: string;
  author_avatar: string | null;
}

export interface IReferenceBoard {
  items: IReferenceItem[];
  comments: IReferenceComment[];
}

export interface IBoardView {
  x: number;
  y: number;
  scale: number;
}

/** A board (or part of one) saved for reuse by the whole team. */
export interface IReferenceBoardTemplate {
  id: string;
  name: string;
  description: string | null;
  item_count: number;
  has_media: boolean;
  has_thumbnail: boolean;
  created_by: string | null;
  created_by_name: string | null;
  created_by_avatar: string | null;
  created_at: string;
  updated_at: string;
  /** The signed-in user may rename or delete it (its author, an Owner/Admin or a Project Manager). */
  can_manage: boolean;
}

export interface ISaveBoardTemplateBody {
  name: string;
  description?: string;
  items: IReferenceItem[];
  /** False: pictures and videos are left out and become empty placeholders. */
  include_images: boolean;
  /** Small picture of the template as a `data:` URL (PNG or JPEG). */
  thumbnail?: string;
}
