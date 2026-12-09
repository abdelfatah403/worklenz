import { IReferenceItem } from '@/types/project/reference-board.types';
import { arrowHeadPath, getBounds, pathFromPoints, smoothPathFromPoints } from './board-utils';

const MAX_SIDE = 8192;
const MAX_PIXELS = 48_000_000;
const LINE_HEIGHT = 1.3;

/** Display order: frames first, then by z-index (same as on screen). */
export const sortForDisplay = (items: IReferenceItem[]): IReferenceItem[] =>
  [...items].sort(
    (a, b) => Number(b.type === 'frame') - Number(a.type === 'frame') || a.z_index - b.z_index
  );

const wrapText = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] => {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(' ')) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(candidate).width > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    lines.push(line);
  }
  return lines;
};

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

  const drawText = (item: IReferenceItem, inset: number, isCentered: boolean) => {
    const { data } = item;
    if (!data.text) return;
    const fontSize = data.font_size ?? 16;
    ctx.font = `${data.bold ? 600 : 400} ${fontSize}px ${fontFamily}`;
    ctx.fillStyle = data.color ?? (item.type === 'text' ? textColor : '#1a1a1a');
    ctx.textBaseline = 'top';
    const align = data.align ?? (item.type === 'text' ? 'left' : 'center');
    ctx.textAlign = align;
    const maxWidth = Math.max(1, item.width - inset * 2);
    const lines = wrapText(ctx, data.text, maxWidth);
    const lineHeight = fontSize * LINE_HEIGHT;
    const blockHeight = lines.length * lineHeight;
    const x =
      align === 'center' ? item.x + item.width / 2 : align === 'right' ? item.x + item.width - inset : item.x + inset;
    let y = isCentered ? item.y + (item.height - blockHeight) / 2 : item.y;
    y += (lineHeight - fontSize) / 2;
    for (const line of lines) {
      ctx.fillText(line, x, y);
      y += lineHeight;
    }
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
        ctx.fillStyle = data.fill ?? '#ffffff';
        ctx.fillRect(item.x, item.y, item.width, item.height);
        if (data.text) {
          const fontSize = data.font_size ?? 16;
          ctx.font = `400 ${fontSize}px ${fontFamily}`;
          ctx.fillStyle = data.color ?? textColor;
          ctx.textBaseline = 'bottom';
          ctx.fillText(data.text, item.x, item.y - fontSize * 0.3);
        }
      } else if (item.type === 'text') {
        drawText(item, 0, false);
      } else {
        // note / shape
        const fontSize = data.font_size ?? 16;
        const path = new Path2D();
        if (item.type === 'shape' && data.shape === 'ellipse') {
          path.ellipse(item.x + item.width / 2, item.y + item.height / 2, item.width / 2, item.height / 2, 0, 0, Math.PI * 2);
        } else if (item.type === 'shape' && data.shape === 'diamond') {
          path.moveTo(item.x + item.width / 2, item.y);
          path.lineTo(item.x + item.width, item.y + item.height / 2);
          path.lineTo(item.x + item.width / 2, item.y + item.height);
          path.lineTo(item.x, item.y + item.height / 2);
          path.closePath();
        } else if (item.type === 'shape') {
          path.roundRect(item.x, item.y, item.width, item.height, Math.min(item.width, item.height) * 0.12);
        } else {
          path.rect(item.x, item.y, item.width, item.height);
        }
        ctx.fillStyle = data.fill ?? (item.type === 'note' ? '#fff59d' : '#ffffff');
        ctx.fill(path);
        if (item.type === 'shape') {
          ctx.lineWidth = data.stroke_width ?? 2;
          ctx.strokeStyle = data.stroke ?? '#595959';
          ctx.stroke(path);
        }
        ctx.clip(path);
        const inset =
          item.type === 'shape' && data.shape === 'diamond' ? item.width * 0.25 : fontSize * (item.type === 'note' ? 0.6 : 0.4);
        drawText(item, inset, true);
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
