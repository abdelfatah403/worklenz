import { inflateSync } from 'fflate';

import { IBoardArchiveItem, mimeFromName, readManifestItems } from './board-utils';

/**
 * Reads a board export (.zip) straight from the user's file, a slice at a time.
 *
 * A board file can hold videos of several gigabytes, more than a browser tab can
 * load into memory at once. So only the ZIP directory and the small `board.json`
 * are read; every image or video is handed out as a slice of the original file,
 * which the browser streams from disk when it is uploaded.
 */

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const SIG_EOCD64 = 0x06064b50;
const SIG_EOCD64_LOCATOR = 0x07064b50;
const U16_MAX = 0xffff;
const U32_MAX = 0xffffffff;
const EOCD_SIZE = 22;
const EOCD64_LOCATOR_SIZE = 20;
const METHOD_STORED = 0;
const METHOD_DEFLATE = 8;
/** Compressed entries up to this size are inflated in memory; larger ones are streamed. */
const INFLATE_IN_MEMORY_MAX = 64 * 1024 * 1024;

export interface IZipEntry {
  name: string;
  /** 0 = stored, 8 = deflated. */
  method: number;
  compressedSize: number;
  size: number;
  /** Where the entry's local header starts in the file. */
  offset: number;
}

const readView = async (file: Blob, start: number, end: number): Promise<DataView> =>
  new DataView(await file.slice(start, end).arrayBuffer());

const readUint64 = (view: DataView, at: number): number => {
  const value = view.getBigUint64(at, true);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('ZIP file is too large');
  return Number(value);
};

/** Reads the list of entries (the central directory) of a ZIP file, including ZIP64 files over 4 GB. */
export const readZipDirectory = async (file: Blob): Promise<Map<string, IZipEntry>> => {
  // The directory's position is written at the very end, after an optional comment.
  const tailStart = Math.max(0, file.size - (EOCD_SIZE + U16_MAX + EOCD64_LOCATOR_SIZE));
  const tail = await readView(file, tailStart, file.size);
  let eocd = -1;
  for (let i = tail.byteLength - EOCD_SIZE; i >= 0; i -= 1) {
    if (tail.getUint32(i, true) === SIG_EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a ZIP file');

  let count = tail.getUint16(eocd + 10, true);
  let directorySize = tail.getUint32(eocd + 12, true);
  let directoryOffset = tail.getUint32(eocd + 16, true);
  if (count === U16_MAX || directorySize === U32_MAX || directoryOffset === U32_MAX) {
    const locator = eocd - EOCD64_LOCATOR_SIZE;
    if (locator < 0 || tail.getUint32(locator, true) !== SIG_EOCD64_LOCATOR) throw new Error('Invalid ZIP64 file');
    const recordOffset = readUint64(tail, locator + 8);
    const record = await readView(file, recordOffset, recordOffset + 56);
    if (record.byteLength < 56 || record.getUint32(0, true) !== SIG_EOCD64) throw new Error('Invalid ZIP64 file');
    count = readUint64(record, 32);
    directorySize = readUint64(record, 40);
    directoryOffset = readUint64(record, 48);
  }

  const directory = await readView(file, directoryOffset, directoryOffset + directorySize);
  const decoder = new TextDecoder();
  const entries = new Map<string, IZipEntry>();
  let at = 0;
  for (let i = 0; i < count; i += 1) {
    if (at + 46 > directory.byteLength || directory.getUint32(at, true) !== SIG_CENTRAL) {
      throw new Error('Invalid ZIP directory');
    }
    const method = directory.getUint16(at + 10, true);
    let compressedSize = directory.getUint32(at + 20, true);
    let size = directory.getUint32(at + 24, true);
    const nameLength = directory.getUint16(at + 28, true);
    const extraLength = directory.getUint16(at + 30, true);
    const commentLength = directory.getUint16(at + 32, true);
    let offset = directory.getUint32(at + 42, true);
    const name = decoder.decode(new Uint8Array(directory.buffer, directory.byteOffset + at + 46, nameLength));

    // Values that do not fit in 32 bits live in the ZIP64 extra field, in this fixed order.
    const extraEnd = at + 46 + nameLength + extraLength;
    let field = at + 46 + nameLength;
    while (field + 4 <= extraEnd) {
      const id = directory.getUint16(field, true);
      const length = directory.getUint16(field + 2, true);
      if (id === 1) {
        let value = field + 4;
        if (size === U32_MAX) {
          size = readUint64(directory, value);
          value += 8;
        }
        if (compressedSize === U32_MAX) {
          compressedSize = readUint64(directory, value);
          value += 8;
        }
        if (offset === U32_MAX) offset = readUint64(directory, value);
      }
      field += 4 + length;
    }

    entries.set(name, { name, method, compressedSize, size, offset });
    at = extraEnd + commentLength;
  }
  return entries;
};

/**
 * Returns one entry's content. A stored entry (how board exports keep images and
 * videos) is a slice of the file and is not loaded into memory.
 */
export const readZipEntry = async (file: Blob, entry: IZipEntry, type = ''): Promise<Blob> => {
  const header = await readView(file, entry.offset, entry.offset + 30);
  if (header.byteLength < 30 || header.getUint32(0, true) !== SIG_LOCAL) throw new Error('Invalid ZIP entry');
  const start = entry.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
  const raw = file.slice(start, start + entry.compressedSize, type);
  if (raw.size !== entry.compressedSize) throw new Error('ZIP file is cut short');

  if (entry.method === METHOD_STORED) return raw;
  if (entry.method !== METHOD_DEFLATE) throw new Error('Unsupported ZIP compression');
  if (entry.compressedSize <= INFLATE_IN_MEMORY_MAX) {
    return new Blob([inflateSync(new Uint8Array(await raw.arrayBuffer())) as BlobPart], { type });
  }
  if (typeof DecompressionStream !== 'function') throw new Error('This browser cannot read a file this large');
  const inflated = raw.stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Blob([await new Response(inflated).blob()], { type });
};

export interface IOpenBoardArchive {
  items: IBoardArchiveItem[];
  /** Content of an image or video named by an item (`image`, `video` or `poster`). */
  getFile: (name: string) => Promise<Blob>;
}

/**
 * Opens a board archive (.zip with a `board.json` manifest and its image and video files).
 * Throws when the file is not a valid board export.
 */
export const openBoardArchive = async (file: Blob): Promise<IOpenBoardArchive> => {
  const entries = await readZipDirectory(file);
  const manifest = entries.get('board.json');
  if (!manifest) throw new Error('board.json missing');

  const text = new TextDecoder().decode(await (await readZipEntry(file, manifest)).arrayBuffer());
  const items = readManifestItems(JSON.parse(text) as unknown, name => entries.has(name));

  return {
    items,
    getFile: async name => {
      const entry = entries.get(name);
      if (!entry) throw new Error(`Missing file in archive: ${name}`);
      return readZipEntry(file, entry, mimeFromName(name));
    },
  };
};
