import { strToU8, zipSync } from 'fflate';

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
  textColor: string;
  background: string;
  fontFamily: string;
}

/** Draws the whole board into a PNG, scaled down when the board is very large. */
export const renderBoardToPng = async (
  items: IReferenceItem[],
  { getImage, textColor, background, fontFamily }: IRenderOptions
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

const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

/**
 * Packs the board into the same .zip format the Import button reads
 * (`board.json` + image files), for backups or copying to another project.
 */
export const buildBoardArchive = async (
  items: IReferenceItem[],
  getImage: (imageId: string) => Promise<Blob>
): Promise<Blob> => {
  const files: Record<string, [Uint8Array, { level: 0 }]> = {};
  const names = new Map<string, string>();

  for (const item of items) {
    const imageId = item.type === 'image' ? item.data.image_id : undefined;
    if (!imageId || names.has(imageId)) continue;
    try {
      const blob = await getImage(imageId);
      const name = `images/${imageId}.${EXTENSIONS[blob.type] ?? 'jpg'}`;
      files[name] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
      names.set(imageId, name);
    } catch {
      // Missing image: the item is left out of the archive below.
    }
  }

  const manifest = {
    version: 1,
    source: 'worklenz',
    exported_at: new Date().toISOString(),
    items: items
      .filter(item => item.type !== 'image' || names.has(item.data.image_id ?? ''))
      .map(({ type, x, y, width, height, z_index, data }) => {
        const { image_id: imageId, ...rest } = data;
        return {
          type,
          x,
          y,
          width,
          height,
          z_index,
          data: rest,
          ...(type === 'image' && imageId ? { image: names.get(imageId) } : {}),
        };
      }),
  };

  const zipped = zipSync({ 'board.json': strToU8(JSON.stringify(manifest)), ...files });
  return new Blob([zipped as BlobPart], { type: 'application/zip' });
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
