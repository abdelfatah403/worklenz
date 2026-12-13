import { IReferenceItem, ReferenceBorderStyle } from '@/types/project/reference-board.types';

/**
 * Text and box styling shared by the board (BoardItemView) and the PNG export (board-export),
 * so an item looks the same on screen and in the picture: where its text goes, how large the text
 * can be without being cut off, its fill opacity and its outline.
 */

export const TEXT_LINE_HEIGHT = 1.3;
export const DEFAULT_FONT_SIZE = 16;
/** Fill opacities offered in the selection toolbar (1 = opaque). */
export const FILL_OPACITIES = [1, 0.75, 0.5, 0.4, 0.25, 0.1];
/** Outline widths offered in the selection toolbar, in screen pixels at the zoom they are picked. */
export const BORDER_WIDTHS = [1, 2, 4, 6];
/** Pen and line widths offered for the tools and the selection, in screen pixels at the zoom they are picked. */
export const STROKE_WIDTHS = [1, 2, 3, 4, 6, 10];
export const DEFAULT_SHAPE_STROKE = '#595959';
/** The frame's own faint edge, kept while no outline was chosen for it. */
export const FRAME_EDGE = 'rgba(0,0,0,0.15)';
/** Items whose text can be aligned and is fitted to the box. Frames have a one-line title instead. */
export const FITTED_TEXT_TYPES = ['text', 'note', 'shape'];

/** Width of `text` at `fontSize` (board units). */
export type MeasureText = (text: string, fontSize: number) => number;

export interface ITextArea {
  /** Offsets from the item's top-left corner and the size of the area the text may use. */
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface IBorder {
  style: ReferenceBorderStyle;
  color: string;
  width: number;
}

/** Outline an item is drawn with; `style` 'none' means no outline (the frame then keeps its faint edge). */
export const resolveBorder = (item: IReferenceItem): IBorder => {
  const { data } = item;
  const style: ReferenceBorderStyle =
    data.border_style ?? (item.type === 'shape' ? 'solid' : 'none');
  return {
    style,
    color: data.stroke ?? DEFAULT_SHAPE_STROKE,
    width: style === 'none' ? 0 : Math.max(0, data.stroke_width ?? 2),
  };
};

/** A colour with the item's fill opacity applied: `#rgb` / `#rrggbb` become `rgba(...)`. */
export const withOpacity = (color: string, opacity: number | undefined): string => {
  if (opacity === undefined || opacity >= 1 || !Number.isFinite(opacity)) return color;
  const alpha = Math.max(0, Math.min(1, opacity));
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!match) return color;
  const hex = match[1].length === 3 ? match[1].replace(/./g, c => c + c) : match[1];
  const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16));
  return `rgba(${r},${g},${b},${Number(alpha.toFixed(3))})`;
};

/** Fill colour of a note, shape or frame (with its opacity), or null for items without a fill. */
export const resolveFill = (item: IReferenceItem): string | null => {
  const { data } = item;
  if (item.type === 'note') return withOpacity(data.fill ?? '#fff59d', data.fill_opacity);
  if (item.type === 'shape' || item.type === 'frame')
    return withOpacity(data.fill ?? '#ffffff', data.fill_opacity);
  return null;
};

/** Horizontal alignment of an item's text. */
export const resolveAlign = (item: IReferenceItem): 'left' | 'center' | 'right' =>
  item.data.align ?? (item.type === 'text' ? 'left' : 'center');

/**
 * The part of the item its text is laid out in. The inner space follows the box (never more than a
 * share of it), so a small note or shape still has room for its text and never grows past its box.
 */
export const textArea = (item: IReferenceItem): ITextArea => {
  const { width, height, data } = item;
  const fontSize = data.font_size ?? DEFAULT_FONT_SIZE;
  const border = resolveBorder(item).width;
  const shortSide = Math.max(0, Math.min(width, height));
  if (item.type === 'shape' && data.shape === 'diamond') {
    return { left: width * 0.25, top: height * 0.25, width: width * 0.5, height: height * 0.5 };
  }
  if (item.type === 'shape' && data.shape === 'ellipse') {
    // The largest box inside the ellipse.
    const insetX = (width * (1 - Math.SQRT1_2)) / 2 + border;
    const insetY = (height * (1 - Math.SQRT1_2)) / 2 + border;
    return {
      left: insetX,
      top: insetY,
      width: Math.max(0, width - insetX * 2),
      height: Math.max(0, height - insetY * 2),
    };
  }
  const pad =
    border +
    (item.type === 'note'
      ? Math.min(fontSize * 0.6, shortSide * 0.15)
      : item.type === 'shape'
        ? Math.min(fontSize * 0.4, shortSide * 0.15)
        : 0);
  return {
    left: pad,
    top: pad,
    width: Math.max(0, width - pad * 2),
    height: Math.max(0, height - pad * 2),
  };
};

/**
 * Splits `text` into the lines it takes in a box `maxWidth` wide: at spaces, and inside a word that
 * is wider than the box on its own (as `overflow-wrap: anywhere` does on screen).
 */
export const wrapLines = (
  text: string,
  maxWidth: number,
  measure: (line: string) => number
): string[] => {
  const lines: string[] = [];
  /** Starts a line with `word`; a word wider than the box is broken, its full lines pushed. */
  const startLine = (word: string): string => {
    if (measure(word) <= maxWidth) return word;
    let part = '';
    for (const char of word) {
      if (part && measure(part + char) > maxWidth) {
        lines.push(part);
        part = char;
      } else {
        part += char;
      }
    }
    return part;
  };
  for (const paragraph of text.split('\n')) {
    let line = '';
    paragraph.split(' ').forEach((word, index) => {
      const candidate = index ? `${line} ${word}` : word;
      if (measure(candidate) <= maxWidth) {
        line = candidate;
        return;
      }
      if (index) lines.push(line);
      line = startLine(word);
    });
    lines.push(line);
  }
  return lines;
};

/** Height the text takes at `fontSize` in a box `width` wide. */
export const textHeight = (
  text: string,
  fontSize: number,
  width: number,
  measure: MeasureText
): number =>
  wrapLines(text, width, line => measure(line, fontSize)).length * fontSize * TEXT_LINE_HEIGHT;

/**
 * The font size the text is shown at: its own size while it fits the area, otherwise the largest
 * size at which it does (the text shrinks with its box and is never cut off).
 */
export const fitFontSize = (
  text: string,
  fontSize: number,
  area: { width: number; height: number },
  measure: MeasureText
): number => {
  if (!text || fontSize <= 0 || area.width <= 0 || area.height <= 0) return fontSize;
  const fits = (size: number) => {
    const lines = wrapLines(text, area.width, line => measure(line, size));
    return (
      lines.length * size * TEXT_LINE_HEIGHT <= area.height + 1e-6 &&
      lines.every(line => measure(line, size) <= area.width + 1e-6)
    );
  };
  if (fits(fontSize)) return fontSize;
  let low = fontSize * 0.01;
  let high = fontSize;
  for (let i = 0; i < 18; i++) {
    const mid = (low + high) / 2;
    if (fits(mid)) low = mid;
    else high = mid;
  }
  return low;
};

let measureContext: CanvasRenderingContext2D | null | undefined;
let measureFont = '';

/**
 * Measures text with a canvas in the board's font, or returns null where there is no canvas
 * (the text is then shown at its own size).
 */
export const getTextMeasurer = (isBold = false): MeasureText | null => {
  if (measureContext === undefined) {
    measureContext = null;
    try {
      const isJsdom = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent);
      if (!isJsdom && typeof document !== 'undefined') {
        measureContext = document.createElement('canvas').getContext('2d');
        measureFont = getComputedStyle(document.body).fontFamily || 'sans-serif';
      }
    } catch {
      measureContext = null;
    }
  }
  const ctx = measureContext;
  if (!ctx) return null;
  // The canvas wraps a little differently from the page; a small margin keeps the text inside.
  return (text, fontSize) => {
    ctx.font = `${isBold ? 600 : 400} ${fontSize}px ${measureFont}`;
    return ctx.measureText(text).width * 1.04;
  };
};

/** The size an item's text is shown at on the board, fitted to its box (see `fitFontSize`). */
export const displayFontSize = (item: IReferenceItem, measure: MeasureText | null): number => {
  const fontSize = item.data.font_size ?? DEFAULT_FONT_SIZE;
  if (!measure || !FITTED_TEXT_TYPES.includes(item.type) || !item.data.text) return fontSize;
  return fitFontSize(item.data.text, fontSize, textArea(item), measure);
};
