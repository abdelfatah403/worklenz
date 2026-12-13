import { IReferenceItem } from '@/types/project/reference-board.types';
import { arrowHeadPath, getBounds, pathFromPoints, smoothPathFromPoints } from './board-utils';
import {
  DEFAULT_FONT_SIZE,
  MeasureText,
  TEXT_LINE_HEIGHT,
  fitFontSize,
  resolveAlign,
  resolveBorder,
  resolveFill,
  textArea,
  wrapLines,
} from './board-style';
import { isSlotFilled, normalizeLayout, slotCrop, slotRects } from './board-layouts';
import { captionHeight, layoutBackground } from './BoardLayoutView';

const MAX_SIDE = 8192;
const MAX_PIXELS = 48_000_000;

/** Display order: frames first, then by z-index (same as on screen). */
export const sortForDisplay = (items: IReferenceItem[]): IReferenceItem[] =>
  [...items].sort(
    (a, b) => Number(b.type === 'frame') - Number(a.type === 'frame') || a.z_index - b.z_index
  );

const loadImageElement = (blob: Blob): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Image failed to load'));
    };
    img.src = url;
  });

export interface IRenderOptions {
  getImage: (imageId: string) => Promise<Blob>;
  /** Text drawn on a video that has no first-frame image (defaults to "Video"). */
  videoLabel?: string;
  textColor: string;
  background: string;
  fontFamily: string;
}

/** Draws the whole board into a PNG, scaled down when the board is very large. */
export const renderBoardToPng = async (
  items: IReferenceItem[],
  { getImage, textColor, background, fontFamily, videoLabel = 'Video' }: IRenderOptions
): Promise<Blob> => {
  const bounds = getBounds(items);
  if (!bounds) throw new Error('Nothing to export');

  const padding = Math.max(bounds.width, bounds.height) * 0.02;
  const width = bounds.width + padding * 2;
  const height = bounds.height + padding * 2;
  const scale = Math.min(2, MAX_SIDE / Math.max(width, height), Math.sqrt(MAX_PIXELS / (width * height)));

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available');

  ctx.fillStyle = background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(scale, 0, 0, scale, (padding - bounds.x) * scale, (padding - bounds.y) * scale);

  const measureWith =
    (weight: number): MeasureText =>
    (text, fontSize) => {
      ctx.font = `${weight} ${fontSize}px ${fontFamily}`;
      return ctx.measureText(text).width;
    };

  /** Text of a text item, note or shape, fitted to its box and aligned as on the board. */
  const drawText = (item: IReferenceItem, isCentered: boolean) => {
    const { data } = item;
    if (!data.text) return;
    const weight = data.bold ? 600 : 400;
    const area = textArea(item);
    const fontSize = fitFontSize(data.text, data.font_size ?? DEFAULT_FONT_SIZE, area, measureWith(weight));
    ctx.font = `${weight} ${fontSize}px ${fontFamily}`;
    ctx.fillStyle = data.color ?? (item.type === 'text' ? textColor : '#1a1a1a');
    ctx.textBaseline = 'top';
    const align = resolveAlign(item);
    ctx.textAlign = align;
    const lines = wrapLines(data.text, Math.max(1, area.width), line => ctx.measureText(line).width);
    const lineHeight = fontSize * TEXT_LINE_HEIGHT;
    const blockHeight = lines.length * lineHeight;
    const left = item.x + area.left;
    const x = align === 'center' ? left + area.width / 2 : align === 'right' ? left + area.width : left;
    let y = isCentered ? item.y + area.top + (area.height - blockHeight) / 2 : item.y + area.top;
    y += (lineHeight - fontSize) / 2;
    for (const line of lines) {
      ctx.fillText(line, x, y);
      y += lineHeight;
    }
  };

  /** The outline chosen for an item (solid or dashed), drawn inside its box as on the board. */
  const strokeBorder = (item: IReferenceItem, path: Path2D) => {
    const border = resolveBorder(item);
    if (border.style === 'none' || border.width <= 0) return;
    ctx.save();
    ctx.lineWidth = border.width;
    ctx.strokeStyle = border.color;
    ctx.setLineDash(border.style === 'dashed' ? [border.width * 3, border.width * 2] : []);
    ctx.stroke(path);
    ctx.restore();
  };

  /** The item's box inset by half its outline width, so the outline stays inside it as on screen. */
  const innerBox = (item: IReferenceItem): [number, number, number, number] => {
    const half = resolveBorder(item).width / 2;
    return [item.x + half, item.y + half, Math.max(0, item.width - half * 2), Math.max(0, item.height - half * 2)];
  };

  for (const item of sortForDisplay(items)) {
    const { data } = item;
    ctx.save();
    try {
      if (item.type === 'image') {
        if (data.image_id) {
          const img = await loadImageElement(await getImage(data.image_id));
          ctx.drawImage(img, item.x, item.y, item.width, item.height);
        }
      } else if (item.type === 'video') {
        // A video is exported as its first frame with a play mark, or as a labelled box.
        let hasPoster = false;
        if (data.poster_id) {
          try {
            const img = await loadImageElement(await getImage(data.poster_id));
            ctx.drawImage(img, item.x, item.y, item.width, item.height);
            hasPoster = true;
          } catch {
            // Fall through to the placeholder.
          }
        }
        const unit = Math.max(1, Math.min(item.width, item.height));
        const cx = item.x + item.width / 2;
        const cy = item.y + item.height / 2;
        if (!hasPoster) {
          ctx.fillStyle = '#1f1f1f';
          ctx.fillRect(item.x, item.y, item.width, item.height);
        }
        const radius = unit * 0.14;
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.moveTo(cx - radius * 0.35, cy - radius * 0.5);
        ctx.lineTo(cx + radius * 0.55, cy);
        ctx.lineTo(cx - radius * 0.35, cy + radius * 0.5);
        ctx.closePath();
        ctx.fill();
        if (!hasPoster) {
          const fontSize = unit * 0.07;
          ctx.font = `400 ${fontSize}px ${fontFamily}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.fillText(data.video_name || videoLabel, cx, cy + radius + fontSize * 0.6, item.width * 0.9);
        }
      } else if (item.type === 'layout') {
        // A layout: its background and outline, then each slot's picture cropped as on the board.
        const layout = normalizeLayout(data.layout);
        const frame = new Path2D();
        frame.roundRect(...innerBox(item), layout.radius);
        const background = layoutBackground(item);
        if (background) {
          ctx.fillStyle = background;
          ctx.fill(frame);
        }
        strokeBorder(item, frame);
        const rects = slotRects(layout, item.width, item.height);
        for (let index = 0; index < rects.length; index += 1) {
          const rect = rects[index];
          const slot = layout.slots[index];
          const caption = layout.captions ? captionHeight(rect.width, rect.height) : 0;
          const x = item.x + rect.x;
          const y = item.y + rect.y;
          const height = rect.height - caption;
          const cell = new Path2D();
          cell.roundRect(x, y, rect.width, height, layout.radius);
          let isDrawn = false;
          if (isSlotFilled(slot) && slot.image_id) {
            try {
              const img = await loadImageElement(await getImage(slot.image_id));
              const crop = slotCrop(img.naturalWidth, img.naturalHeight, rect.width, height, slot);
              ctx.save();
              ctx.clip(cell);
              ctx.drawImage(img, crop.sx, crop.sy, crop.sw, crop.sh, x + crop.dx, y + crop.dy, crop.dw, crop.dh);
              ctx.restore();
              isDrawn = true;
            } catch {
              // A picture that cannot be loaded leaves its slot as an empty one.
            }
          }
          if (!isDrawn) {
            const line = Math.max(1, Math.min(rect.width, height) * 0.012);
            ctx.save();
            ctx.globalAlpha = 0.45;
            ctx.lineWidth = line;
            ctx.strokeStyle = textColor;
            ctx.setLineDash([line * 4, line * 3]);
            ctx.stroke(cell);
            ctx.restore();
          }
          if (caption > 0 && slot.caption) {
            const fontSize = caption * 0.6;
            ctx.font = `400 ${fontSize}px ${fontFamily}`;
            ctx.fillStyle = data.color ?? textColor;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(slot.caption, x + rect.width / 2, y + height + caption / 2, rect.width);
          }
        }
      } else if (item.type === 'line' || item.type === 'draw') {
        const points = data.points ?? [];
        const strokeWidth = data.stroke_width ?? 2;
        const stroke = data.stroke ?? textColor;
        ctx.translate(item.x, item.y);
        ctx.lineWidth = strokeWidth;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = stroke;
        ctx.fillStyle = stroke;
        const d =
          item.type === 'draw'
            ? smoothPathFromPoints(points, item.width, item.height)
            : pathFromPoints(points, item.width, item.height);
        ctx.stroke(new Path2D(d));
        if (data.arrow) {
          const head = new Path2D(arrowHeadPath(points, item.width, item.height, strokeWidth * 5));
          ctx.fill(head);
          ctx.stroke(head);
        }
      } else if (item.type === 'frame') {
        ctx.fillStyle = resolveFill(item) ?? '#ffffff';
        ctx.fillRect(item.x, item.y, item.width, item.height);
        // Without a chosen outline the frame is exported as before: its fill only.
        if (data.border_style !== undefined) {
          const box = new Path2D();
          box.rect(...innerBox(item));
          strokeBorder(item, box);
        }
        if (data.text) {
          const fontSize = data.font_size ?? 16;
          ctx.font = `400 ${fontSize}px ${fontFamily}`;
          ctx.fillStyle = data.color ?? textColor;
          ctx.textBaseline = 'bottom';
          ctx.fillText(data.text, item.x, item.y - fontSize * 0.3);
        }
      } else if (item.type === 'text') {
        const box = new Path2D();
        box.rect(...innerBox(item));
        strokeBorder(item, box);
        drawText(item, false);
      } else {
        // note / shape
        const path = new Path2D();
        const [bx, by, bw, bh] = innerBox(item);
        if (item.type === 'shape' && data.shape === 'ellipse') {
          path.ellipse(bx + bw / 2, by + bh / 2, bw / 2, bh / 2, 0, 0, Math.PI * 2);
        } else if (item.type === 'shape' && data.shape === 'diamond') {
          path.moveTo(bx + bw / 2, by);
          path.lineTo(bx + bw, by + bh / 2);
          path.lineTo(bx + bw / 2, by + bh);
          path.lineTo(bx, by + bh / 2);
          path.closePath();
        } else if (item.type === 'shape') {
          path.roundRect(bx, by, bw, bh, Math.min(item.width, item.height) * 0.12);
        } else {
          path.rect(bx, by, bw, bh);
        }
        ctx.fillStyle = resolveFill(item) ?? '#ffffff';
        ctx.fill(path);
        strokeBorder(item, path);
        ctx.clip(path);
        drawText(item, true);
      }
    } catch {
      // A single broken item (e.g. a missing image) must not stop the export.
    }
    ctx.restore();
  }

  return new Promise((resolve, reject) =>
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Export failed'))), 'image/png')
  );
};

export const downloadBlob = (blob: Blob, fileName: string): void => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};
