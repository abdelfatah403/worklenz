/**
 * Copying board pictures to the system clipboard, so they can be pasted into
 * other programs (chat apps, documents, image editors), not only back on the board.
 */

/** Size of the last picture this board put on the system clipboard. */
export interface IClipboardStamp {
  width: number;
  height: number;
}

export const canWriteImagesToClipboard = (): boolean =>
  typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard?.write === 'function';

/** Re-encodes any picture as PNG, the one image format every browser can put on the clipboard. */
export const toPng = async (blob: Blob): Promise<{ png: Blob; width: number; height: number }> => {
  const bitmap = await createImageBitmap(blob);
  const { width, height } = bitmap;
  if (blob.type === 'image/png') {
    bitmap.close();
    return { png: blob, width, height };
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available');
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const png = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(result => (result ? resolve(result) : reject(new Error('PNG encoding failed'))), 'image/png')
  );
  return { png, width, height };
};

/**
 * Puts a picture on the system clipboard. The picture may still be loading:
 * the clipboard is claimed at once (browsers only allow that right after the
 * key press) and filled when the picture is ready. Resolves with the size of
 * what was written, for recognising it when it is pasted back on the board.
 */
export const writeImageToClipboard = async (picture: Promise<Blob>): Promise<IClipboardStamp> => {
  const converted = picture.then(toPng);
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': converted.then(result => result.png) })]);
  const { width, height } = await converted;
  return { width, height };
};

/** True when a pasted file is the picture described by `stamp`. */
export const matchesClipboardStamp = async (file: Blob, stamp: IClipboardStamp | null): Promise<boolean> => {
  if (!stamp || file.type !== 'image/png') return false;
  try {
    const bitmap = await createImageBitmap(file);
    const isSame = bitmap.width === stamp.width && bitmap.height === stamp.height;
    bitmap.close();
    return isSame;
  } catch {
    return false;
  }
};

const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

/** File name for a downloaded board picture: "<board> - image 3.jpg". */
export const imageFileName = (base: string, index: number, total: number, mime: string): string =>
  `${base} - image${total > 1 ? ` ${index + 1}` : ''}.${EXTENSIONS[mime] ?? 'png'}`;
