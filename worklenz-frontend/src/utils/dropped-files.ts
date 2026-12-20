import dayjs from 'dayjs';

/** The name browsers give every pasted screenshot, which would make them all look the same in a list. */
const PASTED_IMAGE_NAME = /^image\.(\w+)$/i;

const withClearName = (file: File, index: number): File => {
  const extension = PASTED_IMAGE_NAME.exec(file.name)?.[1];
  if (file.name && !extension) return file;
  const suffix = index > 0 ? `-${index + 1}` : '';
  const name = `image-${dayjs().format('YYYYMMDD-HHmmss')}${suffix}.${extension || file.type.split('/')[1] || 'png'}`;
  return new File([file], name, { type: file.type });
};

const readFiles = (data: DataTransfer): File[] => {
  const items = Array.from(data.items ?? []).filter(item => item.kind === 'file');
  if (items.length === 0) return Array.from(data.files ?? []);
  return items
    .filter(item => !item.webkitGetAsEntry?.()?.isDirectory)
    .map(item => item.getAsFile())
    .filter((file): file is File => file !== null);
};

/** The files dropped on the page, without folders. */
export const getDroppedFiles = (data: DataTransfer | null): File[] => (data ? readFiles(data) : []);

/**
 * The files being pasted. Empty when text is: Word and Excel put a picture of the copied text
 * next to it, and it is the text that is wanted. Read it inside the paste event, later it is gone.
 */
export const getPastedFiles = (data: DataTransfer | null): File[] => {
  if (!data) return [];
  const files = readFiles(data);
  if (files.length === 0) return [];
  // Files copied on a Mac come with their names as text.
  const text = data.getData('text/plain').trim();
  const isOnlyNames = files.some(file => text.includes(file.name));
  if (text && !isOnlyNames && files.every(file => file.type.startsWith('image/'))) return [];
  return files.map(withClearName);
};

export const hasDraggedFiles = (data: DataTransfer | null): boolean =>
  Array.from(data?.types ?? []).includes('Files');
