import { afterEach, describe, expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';

import { IReferenceItem } from '@/types/project/reference-board.types';
import { buildBoardArchive, renderBoardToPng } from './board-export';
import { mimeFromName, parseBoardArchive } from './board-utils';
import {
  MAX_VIDEO_BYTES,
  buildVideoItem,
  checkVideoFile,
  formatDuration,
  isVideoFile,
  readVideoMeta,
  videoMimeFromName,
} from './board-video';

// jsdom's Blob cannot hand out its bytes; browsers can.
if (!Blob.prototype.arrayBuffer) {
  Blob.prototype.arrayBuffer = function arrayBuffer(this: Blob): Promise<ArrayBuffer> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  };
}

const file = (name: string, type: string, size = 1024) => ({ name, type, size });

describe('video file checks', () => {
  it('accepts MP4, WEBM and MOV up to the size limit', () => {
    expect(checkVideoFile(file('a.mp4', 'video/mp4'))).toBeNull();
    expect(checkVideoFile(file('a.webm', 'video/webm'))).toBeNull();
    expect(checkVideoFile(file('a.mov', 'video/quicktime'))).toBeNull();
    expect(checkVideoFile(file('a.mp4', 'video/mp4', MAX_VIDEO_BYTES))).toBeNull();
  });

  it('goes by the file name when the browser reports no type', () => {
    expect(checkVideoFile(file('clip.MOV', ''))).toBeNull();
    expect(checkVideoFile(file('clip.mp4', 'application/octet-stream'))).toBeNull();
    expect(videoMimeFromName('clip.MOV')).toBe('video/quicktime');
    expect(videoMimeFromName('clip')).toBeNull();
  });

  it('reports a video that is too large', () => {
    expect(MAX_VIDEO_BYTES).toBe(3 * 1024 * 1024 * 1024);
    expect(checkVideoFile(file('a.mp4', 'video/mp4', MAX_VIDEO_BYTES + 1))).toBe('size');
  });

  it('reports an unsupported type, before looking at its size', () => {
    expect(checkVideoFile(file('a.mkv', 'video/x-matroska'))).toBe('type');
    expect(checkVideoFile(file('a.avi', 'video/x-msvideo', MAX_VIDEO_BYTES + 1))).toBe('type');
    expect(checkVideoFile(file('a.mkv', ''))).toBe('type');
  });

  it('tells videos from other files', () => {
    expect(isVideoFile(file('a.mp4', 'video/mp4'))).toBe(true);
    expect(isVideoFile(file('a.mkv', 'video/x-matroska'))).toBe(true);
    expect(isVideoFile(file('a.mov', ''))).toBe(true);
    expect(isVideoFile(file('a.avi', ''))).toBe(true);
    expect(isVideoFile(file('a.png', 'image/png'))).toBe(false);
    expect(isVideoFile(file('movie.mp4.png', 'image/png'))).toBe(false);
    expect(isVideoFile(file('board.zip', 'application/zip'))).toBe(false);
    expect(isVideoFile(file('notes', ''))).toBe(false);
  });
});

describe('video item creation', () => {
  const base = { videoId: 'v1', origin: { x: 1000, y: 500 }, zIndex: 7 };

  it('centres the video on the point, 480 px wide at most, in proportion', () => {
    const item = buildVideoItem({ ...base, posterId: 'p1', name: 'walk.mp4', meta: { width: 1920, height: 1080, duration: 65.04 }, scale: 1 });
    expect(item.type).toBe('video');
    expect(item.width).toBe(480);
    expect(item.height).toBe(270);
    expect(item.x).toBe(1000 - 240);
    expect(item.y).toBe(500 - 135);
    expect(item.z_index).toBe(7);
    expect(item.data).toEqual({ video_id: 'v1', poster_id: 'p1', video_name: 'walk.mp4', duration: 65 });
    expect(item.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('keeps its on-screen size at any zoom and does not enlarge small videos', () => {
    const zoomedOut = buildVideoItem({ ...base, meta: { width: 1920, height: 1080 }, scale: 0.5 });
    expect(zoomedOut.width).toBe(960);
    expect(zoomedOut.height).toBe(540);
    const small = buildVideoItem({ ...base, meta: { width: 320, height: 240 }, scale: 1 });
    expect([small.width, small.height]).toEqual([320, 240]);
  });

  it('steps later videos of the same batch down and to the right', () => {
    const first = buildVideoItem({ ...base, meta: { width: 640, height: 360 }, scale: 1 });
    const second = buildVideoItem({ ...base, meta: { width: 640, height: 360 }, scale: 1, index: 1 });
    expect(second.x - first.x).toBe(24);
    expect(second.y - first.y).toBe(24);
  });

  it('falls back to a 16:9 box when the size is unknown, and leaves out what it does not know', () => {
    const item = buildVideoItem({ ...base, meta: { width: 0, height: 0 }, scale: 1 });
    expect(item.width / item.height).toBeCloseTo(16 / 9);
    expect(item.data).toEqual({ video_id: 'v1' });
  });

  it('formats durations', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(3723)).toBe('1:02:03');
  });
});

describe('readVideoMeta', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('resolves with a default box and no poster when the video cannot be decoded', async () => {
    // jsdom cannot decode media: no event ever fires, so the time limit decides.
    vi.useFakeTimers();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:test', revokeObjectURL: () => undefined }));
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
    const pending = readVideoMeta(new Blob(['not really a video'], { type: 'video/mp4' }));
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(pending).resolves.toEqual({ width: 640, height: 360, poster: null });
  });
});

describe('board export with videos', () => {
  const video: IReferenceItem = {
    id: 'i-video',
    type: 'video',
    x: 0,
    y: 0,
    width: 480,
    height: 270,
    z_index: 2,
    data: { video_id: 'v1', poster_id: 'p1', video_name: 'walk.mp4', duration: 12, locked: true },
  };
  const image: IReferenceItem = {
    id: 'i-image', type: 'image', x: 600, y: 0, width: 100, height: 100, z_index: 1, data: { image_id: 'img1' },
  };
  const blobOf = (text: string, type: string) => new Blob([text], { type });
  const getImage = vi.fn(async (id: string) => blobOf(`image:${id}`, id === 'p1' ? 'image/jpeg' : 'image/png'));
  const getVideo = vi.fn(async (id: string) => blobOf(`video:${id}`, 'video/webm'));

  const unpack = async (blob: Blob) => {
    const buffer = await blob.arrayBuffer();
    return { files: unzipSync(new Uint8Array(buffer)), buffer };
  };

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    getImage.mockClear();
    getVideo.mockClear();
  });

  it('packs the video file and its poster into the ZIP, like images', async () => {
    const { files } = await unpack(await buildBoardArchive([image, video], getImage, getVideo));

    expect(Object.keys(files).sort()).toEqual(['board.json', 'images/img1.png', 'images/p1.jpg', 'videos/v1.webm']);
    expect(strFromU8(files['videos/v1.webm'])).toBe('video:v1');
    const manifest = JSON.parse(strFromU8(files['board.json']));
    const entry = manifest.items.find((item: { type: string }) => item.type === 'video');
    expect(entry.video).toBe('videos/v1.webm');
    expect(entry.poster).toBe('images/p1.jpg');
    // Server ids stay out of the file; everything else about the item is kept.
    expect(entry.data).toEqual({ video_name: 'walk.mp4', duration: 12, locked: true });
    expect([entry.width, entry.height, entry.z_index]).toEqual([480, 270, 2]);
  });

  it('stores a video used by several items once', async () => {
    const copy = { ...video, id: 'i-video-2', x: 50 };
    const { files } = await unpack(await buildBoardArchive([video, copy], getImage, getVideo));
    expect(getVideo).toHaveBeenCalledTimes(1);
    expect(JSON.parse(strFromU8(files['board.json'])).items).toHaveLength(2);
  });

  it('leaves out a video that cannot be downloaded and keeps the rest', async () => {
    getVideo.mockRejectedValueOnce(new Error('gone'));
    const { files } = await unpack(await buildBoardArchive([image, video], getImage, getVideo));
    expect(Object.keys(files).sort()).toEqual(['board.json', 'images/img1.png']);
    expect(JSON.parse(strFromU8(files['board.json'])).items.map((i: { type: string }) => i.type)).toEqual(['image']);
  });

  it('keeps a video whose poster is missing', async () => {
    getImage.mockImplementation(async (id: string) => {
      if (id === 'p1') throw new Error('gone');
      return blobOf('x', 'image/png');
    });
    const { files } = await unpack(await buildBoardArchive([video], getImage, getVideo));
    const entry = JSON.parse(strFromU8(files['board.json'])).items[0];
    expect(entry.video).toBe('videos/v1.webm');
    expect(entry.poster).toBeUndefined();
    getImage.mockImplementation(async (id: string) => blobOf(`image:${id}`, id === 'p1' ? 'image/jpeg' : 'image/png'));
  });

  it('leaves a very large video out of the ZIP without downloading it, and reports it', async () => {
    const huge = { ...video, id: 'i-huge', data: { ...video.data, video_id: 'v-huge', video_size: 3 * 1024 * 1024 * 1024 } };
    const onSkipped = vi.fn();
    const { files } = await unpack(await buildBoardArchive([image, video, huge], getImage, getVideo, onSkipped));

    expect(getVideo).toHaveBeenCalledTimes(1);
    expect(getVideo).toHaveBeenCalledWith('v1');
    expect(onSkipped).toHaveBeenCalledWith(1);
    const items = JSON.parse(strFromU8(files['board.json'])).items;
    expect(items.filter((entry: { type: string }) => entry.type === 'video')).toHaveLength(1);
  });

  it('records the file size on a new video item', () => {
    const item = buildVideoItem({
      videoId: 'v9',
      name: 'walk.mp4',
      size: 1234,
      meta: { width: 1920, height: 1080, duration: 3 },
      origin: { x: 0, y: 0 },
      scale: 1,
      zIndex: 1,
    });
    expect(item.data.video_size).toBe(1234);
  });

  it('does not crash, and skips videos, when no video loader is given', async () => {
    const { files } = await unpack(await buildBoardArchive([image, video], getImage));
    expect(JSON.parse(strFromU8(files['board.json'])).items.map((i: { type: string }) => i.type)).toEqual(['image']);
  });

  it('exports a board that the importer reads back with its video', async () => {
    const { buffer } = await unpack(await buildBoardArchive([image, video], getImage, getVideo));
    const archive = parseBoardArchive(buffer);
    const parsed = archive.items.find(item => item.type === 'video');
    expect(parsed?.video).toBe('videos/v1.webm');
    expect(parsed?.poster).toBe('images/p1.jpg');
    expect(strFromU8(archive.files[parsed?.video as string])).toBe('video:v1');
    expect(mimeFromName('videos/v1.webm')).toBe('video/webm');
    expect(mimeFromName('videos/v1.mp4')).toBe('video/mp4');
    expect(mimeFromName('videos/v1.mov')).toBe('video/quicktime');
    expect(mimeFromName('images/p1.jpg')).toBe('image/jpeg');
  });

  describe('PNG', () => {
    // jsdom has no canvas: a recording stand-in shows what would be drawn.
    const stubCanvas = () => {
      const calls: { op: string; args: unknown[] }[] = [];
      const ctx = new Proxy(
        {},
        {
          get: (_target, prop: string) => {
            if (prop === 'measureText') return () => ({ width: 10 });
            return (...args: unknown[]) => {
              calls.push({ op: prop, args });
            };
          },
          set: () => true,
        }
      );
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
      vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done => done(blobOf('png', 'image/png')));
      return calls;
    };
    const stubImages = (shouldLoad: boolean) => {
      class FakeImage {
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_value: string) {
          queueMicrotask(() => (shouldLoad ? this.onload?.() : this.onerror?.()));
        }
      }
      vi.stubGlobal('Image', FakeImage);
      vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:test', revokeObjectURL: () => undefined }));
    };
    const options = { getImage, textColor: '#000', background: '#fff', fontFamily: 'sans-serif', videoLabel: 'Video' };

    it('draws the poster frame of a video', async () => {
      const calls = stubCanvas();
      stubImages(true);
      const blob = await renderBoardToPng([video], options);
      expect(blob.type).toBe('image/png');
      expect(getImage).toHaveBeenCalledWith('p1');
      const drawn = calls.find(call => call.op === 'drawImage');
      expect(drawn?.args.slice(1)).toEqual([0, 0, 480, 270]);
      // No label is written over a real frame.
      expect(calls.some(call => call.op === 'fillText')).toBe(false);
    });

    it('draws a labelled placeholder when the poster cannot be loaded', async () => {
      const calls = stubCanvas();
      stubImages(false);
      await expect(renderBoardToPng([video], options)).resolves.toBeInstanceOf(Blob);
      expect(calls.some(call => call.op === 'drawImage')).toBe(false);
      expect(calls.some(call => call.op === 'fillRect' && call.args.join() === '0,0,480,270')).toBe(true);
      expect(calls.find(call => call.op === 'fillText')?.args[0]).toBe('walk.mp4');
    });

    it('labels a video that has neither poster nor name', async () => {
      const calls = stubCanvas();
      stubImages(true);
      const bare = { ...video, data: { video_id: 'v1' } };
      await expect(renderBoardToPng([bare], { ...options, videoLabel: 'Vidéo' })).resolves.toBeInstanceOf(Blob);
      expect(getImage).not.toHaveBeenCalled();
      expect(calls.find(call => call.op === 'fillText')?.args[0]).toBe('Vidéo');
    });

    it('still exports when the poster download itself fails', async () => {
      stubCanvas();
      stubImages(true);
      getImage.mockRejectedValueOnce(new Error('network'));
      await expect(renderBoardToPng([video], options)).resolves.toBeInstanceOf(Blob);
    });
  });
});
