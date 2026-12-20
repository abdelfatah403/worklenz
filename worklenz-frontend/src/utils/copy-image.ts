import {
  canWriteImagesToClipboard,
  writeImageToClipboard,
} from '@/pages/projects/projectView/reference/board-clipboard';

export const canCopyImages = canWriteImagesToClipboard;

const loadImage = async (url: string): Promise<Blob> => {
  // Not from the cache: the copy the page shows was loaded without permission to read it.
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`Could not load the image (${response.status})`);
  return response.blob();
};

/** Puts a picture that is on the page on the system clipboard. */
export const copyImage = async (url: string): Promise<void> => {
  await writeImageToClipboard(loadImage(url));
};
