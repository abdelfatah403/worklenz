import { strToU8, zipSync } from 'fflate';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { openBoardArchive, readZipDirectory, readZipEntry } from './board-archive';

// Two archives written by the server's ZIP library (archiver) from streams, entries stored, sizes in
// data descriptors: one plain, one with ZIP64 records. Both hold board.json, images/i1.png, videos/v1.webm.
const SERVER_ZIP =
  'UEsDBBQACAAAAE9uiV0AAAAAAAAAAAAAAAANAAAAaW1hZ2VzL2kxLnBuZ1BORy1CWVRFUy0xUEsHCMV0iM0LAAAACwAAAFBLAwQUAAgAAABPboldAAAAAAAAAAAAAAAADgAAAHZpZGVvcy92MS53ZWJtV0VCTS1WSURFTy1CWVRFU1BLBwi5ZrZlEAAAABAAAABQSwMEFAAIAAgAT26JXQAAAAAAAAAAAAAAAAoAAABib2FyZC5qc29ubZFLboNAEETvUus2bsD5zTmyShShSWjhkQ2DYAzYiF1yliiL7HMUfJuIjx1H8mqkUaleVXWLSorS2AzKJ5R2V7wJFGpbbLaSHUCQJreFkzjSDgoBB7cLP1jww6MfKmbF7DHzEwjGSVpCPbdw+3wwMalOBIQGymfCHipgQm1it4YKmQlrMcnaDf9MOEQmi2UQE2LtNFTb0Wwym5VL43t5lqCjM6UysdiJshps/mNW95eYu0tMcMZg9IgynY7d9Xbj1fKaghDvCu3GdULvpqNJCDW95bLyT8Lclk6KU+lrOTPr5jGmkOMA8xhj/+tjhH8pnTTDCY4fx/f+s//uf/ovdN1L9wtQSwcIKoTnygQBAADEAQAAUEsBAi0DFAAIAAAAT26JXcV0iM0LAAAACwAAAA0AAAAAAAAAAAAgAKSBAAAAAGltYWdlcy9pMS5wbmdQSwECLQMUAAgAAABPbolduWa2ZRAAAAAQAAAADgAAAAAAAAAAACAApIFGAAAAdmlkZW9zL3YxLndlYm1QSwECLQMUAAgACABPboldKoTnygQBAADEAQAACgAAAAAAAAAAACAApIGSAAAAYm9hcmQuanNvblBLBQYAAAAAAwADAK8AAADOAQAAAAA=';
const SERVER_ZIP64 =
  'UEsDBBQACAAAAE9uiV0AAAAAAAAAAAAAAAANAAAAaW1hZ2VzL2kxLnBuZ1BORy1CWVRFUy0xUEsHCMV0iM0LAAAACwAAAFBLAwQUAAgAAABPboldAAAAAAAAAAAAAAAADgAAAHZpZGVvcy92MS53ZWJtV0VCTS1WSURFTy1CWVRFU1BLBwi5ZrZlEAAAABAAAABQSwMEFAAIAAgAT26JXQAAAAAAAAAAAAAAAAoAAABib2FyZC5qc29ubZFLboNAEETvUus2bsD5zTmyShShSWjhkQ2DYAzYiF1yliiL7HMUfJuIjx1H8mqkUaleVXWLSorS2AzKJ5R2V7wJFGpbbLaSHUCQJreFkzjSDgoBB7cLP1jww6MfKmbF7DHzEwjGSVpCPbdw+3wwMalOBIQGymfCHipgQm1it4YKmQlrMcnaDf9MOEQmi2UQE2LtNFTb0Wwym5VL43t5lqCjM6UysdiJshps/mNW95eYu0tMcMZg9IgynY7d9Xbj1fKaghDvCu3GdULvpqNJCDW95bLyT8Lclk6KU+lrOTPr5jGmkOMA8xhj/+tjhH8pnTTDCY4fx/f+s//uf/ovdN1L9wtQSwcIKoTnygQBAADEAQAAUEsBAi0DFAAIAAAAT26JXcV0iM0LAAAACwAAAA0AAAAAAAAAAAAgAKSBAAAAAGltYWdlcy9pMS5wbmdQSwECLQMUAAgAAABPbolduWa2ZRAAAAAQAAAADgAAAAAAAAAAACAApIFGAAAAdmlkZW9zL3YxLndlYm1QSwECLQMUAAgACABPboldKoTnygQBAADEAQAACgAAAAAAAAAAACAApIGSAAAAYm9hcmQuanNvblBLBgYsAAAAAAAAAC0ALQAAAAAAAAAAAAMAAAAAAAAAAwAAAAAAAACvAAAAAAAAAM4BAAAAAAAAUEsGBwAAAAB9AgAAAAAAAAEAAABQSwUGAAAAAP///////////////wAA';

const fromBase64 = (text: string) => Uint8Array.from(atob(text), char => char.charCodeAt(0));
const blobOf = (bytes: Uint8Array) => new Blob([bytes as BlobPart], { type: 'application/zip' });
const textOf = async (blob: Blob) => new TextDecoder().decode(await blob.arrayBuffer());

const manifest = (items: unknown[]) => strToU8(JSON.stringify({ version: 1, items }));

/**
 * A minimal ZIP64 writer for tests: every entry is stored, and its sizes and offset are written as
 * 0xFFFFFFFF in the directory with the real values in the ZIP64 extra field, as in a file over 4 GB.
 */
const zip64Of = (files: Record<string, Uint8Array>): Uint8Array => {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const push = (list: Uint8Array[], bytes: Uint8Array) => {
    list.push(bytes);
    return bytes.length;
  };
  for (const [name, data] of Object.entries(files)) {
    const nameBytes = strToU8(name);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 45, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true);
    const start = offset;
    offset += push(parts, new Uint8Array(local.buffer)) + push(parts, nameBytes) + push(parts, data);

    const header = new DataView(new ArrayBuffer(46));
    header.setUint32(0, 0x02014b50, true);
    header.setUint16(4, 45, true);
    header.setUint16(6, 45, true);
    header.setUint32(20, 0xffffffff, true);
    header.setUint32(24, 0xffffffff, true);
    header.setUint16(28, nameBytes.length, true);
    header.setUint16(30, 28, true);
    header.setUint32(42, 0xffffffff, true);
    const extra = new DataView(new ArrayBuffer(28));
    extra.setUint16(0, 1, true);
    extra.setUint16(2, 24, true);
    extra.setBigUint64(4, BigInt(data.length), true);
    extra.setBigUint64(12, BigInt(data.length), true);
    extra.setBigUint64(20, BigInt(start), true);
    central.push(new Uint8Array(header.buffer), nameBytes, new Uint8Array(extra.buffer));
  }
  const directoryOffset = offset;
  const directorySize = central.reduce((sum, bytes) => sum + bytes.length, 0);
  const count = Object.keys(files).length;

  const record = new DataView(new ArrayBuffer(56));
  record.setUint32(0, 0x06064b50, true);
  record.setBigUint64(4, 44n, true);
  record.setBigUint64(24, BigInt(count), true);
  record.setBigUint64(32, BigInt(count), true);
  record.setBigUint64(40, BigInt(directorySize), true);
  record.setBigUint64(48, BigInt(directoryOffset), true);
  const locator = new DataView(new ArrayBuffer(20));
  locator.setUint32(0, 0x07064b50, true);
  locator.setBigUint64(8, BigInt(directoryOffset + directorySize), true);
  locator.setUint32(16, 1, true);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, 0xffff, true);
  end.setUint16(10, 0xffff, true);
  end.setUint32(12, 0xffffffff, true);
  end.setUint32(16, 0xffffffff, true);

  const all = [...parts, ...central, new Uint8Array(record.buffer), new Uint8Array(locator.buffer), new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((sum, bytes) => sum + bytes.length, 0));
  let at = 0;
  all.forEach(bytes => {
    out.set(bytes, at);
    at += bytes.length;
  });
  return out;
};

beforeAll(() => {
  // jsdom's Blob may lack arrayBuffer(); browsers have it.
  if (!Blob.prototype.arrayBuffer) {
    Blob.prototype.arrayBuffer = function (this: Blob) {
      return new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(this);
      });
    };
  }
});

describe('openBoardArchive', () => {
  it('reads a board file written by the server, with its image, video and poster', async () => {
    const archive = await openBoardArchive(blobOf(fromBase64(SERVER_ZIP)));

    expect(archive.items.map(item => item.type)).toEqual(['image', 'video', 'note']);
    expect(archive.items[0]).toMatchObject({ x: 10, y: 20, width: 300, height: 200, image: 'images/i1.png' });
    expect(archive.items[1]).toMatchObject({
      video: 'videos/v1.webm',
      poster: 'images/i1.png',
      data: { video_name: 'walk.webm', duration: 3.5 },
    });
    expect(archive.items[2].data.text).toBe('ملاحظة');

    const video = await archive.getFile('videos/v1.webm');
    expect(video.type).toBe('video/webm');
    expect(await textOf(video)).toBe('WEBM-VIDEO-BYTES');
    const image = await archive.getFile('images/i1.png');
    expect(image.type).toBe('image/png');
    expect(await textOf(image)).toBe('PNG-BYTES-1');
  });

  it('reads the same board from a ZIP64 file', async () => {
    const archive = await openBoardArchive(blobOf(fromBase64(SERVER_ZIP64)));

    expect(archive.items.map(item => item.type)).toEqual(['image', 'video', 'note']);
    expect(await textOf(await archive.getFile('videos/v1.webm'))).toBe('WEBM-VIDEO-BYTES');
    expect(await textOf(await archive.getFile('images/i1.png'))).toBe('PNG-BYTES-1');
  });

  it('finds entries whose size and position are only in the ZIP64 fields, as past 4 GB', async () => {
    const bytes = zip64Of({
      'videos/big.mp4': strToU8('BIG-VIDEO'),
      'board.json': manifest([{ type: 'video', x: 0, y: 0, width: 480, height: 270, video: 'videos/big.mp4' }]),
    });
    const file = blobOf(bytes);

    const entries = await readZipDirectory(file);
    expect(entries.get('videos/big.mp4')).toMatchObject({ method: 0, size: 9, compressedSize: 9, offset: 0 });
    expect(entries.get('board.json')?.offset).toBeGreaterThan(0);

    const archive = await openBoardArchive(file);
    expect(archive.items).toHaveLength(1);
    expect(await textOf(await archive.getFile('videos/big.mp4'))).toBe('BIG-VIDEO');
  });

  it('reads board files made by the older in-browser export, stored or compressed', async () => {
    const files = {
      'board.json': manifest([
        { type: 'note', x: 1, y: 2, width: 30, height: 40, z_index: 2, data: { text: 'hi', locked: true } },
        { type: 'image', x: 5, y: 6, width: 70, height: 80, z_index: 1, data: {}, image: 'images/img-1.png' },
      ]),
      'images/img-1.png': new Uint8Array([137, 80, 78, 71, 1, 2, 3]),
    };
    for (const level of [0, 6] as const) {
      const archive = await openBoardArchive(blobOf(zipSync(files, { level })));
      expect(archive.items).toHaveLength(2);
      expect(archive.items[0]).toMatchObject({ type: 'note', x: 1, y: 2, data: { text: 'hi', locked: true } });
      const image = await archive.getFile('images/img-1.png');
      expect(Array.from(new Uint8Array(await image.arrayBuffer()))).toEqual([137, 80, 78, 71, 1, 2, 3]);
    }
  });

  it('drops invalid items and items whose file is not in the archive', async () => {
    const archive = await openBoardArchive(
      blobOf(
        zipSync({
          'board.json': manifest([
            { type: 'text', x: 1, y: 2, width: 3, height: 4, data: { text: 'Pan 01' } },
            { type: 'image', x: 0, y: 0, width: 10, height: 10, image: 'images/a.jpg' },
            { type: 'image', x: 0, y: 0, width: 10, height: 10, image: 'images/missing.jpg' },
            { type: 'video', x: 0, y: 0, width: 10, height: 10, video: 'videos/missing.mp4' },
            { type: 'video', x: 0, y: 0, width: 10, height: 10, video: 'videos/v.mp4', poster: 'images/missing.jpg' },
            { type: 'script', x: 0, y: 0, width: 1, height: 1 },
            { type: 'note', x: 'NaN', y: 0, width: 1, height: 1 },
          ]),
          'images/a.jpg': new Uint8Array([1, 2, 3]),
          'videos/v.mp4': new Uint8Array([4, 5, 6]),
        })
      )
    );

    expect(archive.items.map(item => item.type)).toEqual(['text', 'image', 'video']);
    expect(archive.items[1].image).toBe('images/a.jpg');
    expect(archive.items[2].video).toBe('videos/v.mp4');
    expect(archive.items[2].poster).toBeUndefined();
    await expect(archive.getFile('images/missing.jpg')).rejects.toThrow();
  });

  it('never loads the whole file: it reads slices, and hands a video out as a slice', async () => {
    const file = blobOf(fromBase64(SERVER_ZIP));
    const whole = vi.spyOn(file, 'arrayBuffer');
    const slice = vi.spyOn(file, 'slice');

    const archive = await openBoardArchive(file);
    const entries = await readZipDirectory(file);
    const entry = entries.get('videos/v1.webm');
    if (!entry) throw new Error('entry missing');
    const video = await readZipEntry(file, entry, 'video/webm');

    expect(archive.items).toHaveLength(3);
    expect(whole).not.toHaveBeenCalled();
    // The video comes back as exactly one slice of the original file, of the video's own size.
    expect(video.size).toBe(16);
    expect(slice.mock.calls.some(([start, end]) => (end as number) - (start as number) === 16)).toBe(true);
  });

  it('rejects files that are not board exports', async () => {
    await expect(openBoardArchive(blobOf(zipSync({ 'x.txt': strToU8('x') })))).rejects.toThrow('board.json missing');
    await expect(openBoardArchive(blobOf(strToU8('this is not a zip file at all')))).rejects.toThrow('Not a ZIP file');
    await expect(openBoardArchive(blobOf(zipSync({ 'board.json': strToU8('{"items":5}') })))).rejects.toThrow();
  });

  it('rejects a file that was cut short', async () => {
    const bytes = fromBase64(SERVER_ZIP);
    await expect(openBoardArchive(blobOf(bytes.slice(0, bytes.length - 40)))).rejects.toThrow();
  });
});
