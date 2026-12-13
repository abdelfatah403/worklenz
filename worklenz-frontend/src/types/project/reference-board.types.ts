export type ReferenceItemType =
  | 'image'
  | 'video'
  | 'text'
  | 'note'
  | 'shape'
  | 'frame'
  | 'line'
  | 'draw';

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
