import { IReferenceItem } from '@/types/project/reference-board.types';
import { newId } from './board-utils';

/** Largest video the board accepts. Keep in step with the server (MAX_REFERENCE_VIDEO_BYTES). */
export const MAX_VIDEO_BYTES = 3 * 1024 * 1024 * 1024;
export const MAX_VIDEO_GB = MAX_VIDEO_BYTES / (1024 * 1024 * 1024);

/** Accepted containers, by MIME type, with the file extension each is stored under. */
export const VIDEO_EXTENSIONS: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
};
export const VIDEO_ACCEPT = 'video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov';

const MIME_BY_EXTENSION: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
};
const OTHER_VIDEO_EXTENSIONS = ['mkv', 'avi', 'wmv', 'flv', 'mpg', 'mpeg', '3gp', 'ogv', 'ts', 'mts'];
const FALLBACK_SIZE = { width: 640, height: 360 };
const POSTER_MAX_SIDE = 1280;
const METADATA_TIMEOUT_MS = 8000;

const extensionOf = (name: string): string =>
  name.includes('.') ? (name.split('.').pop() ?? '').toLowerCase() : '';

/** The video MIME type of a file from its name, for when the browser reports none. */
export const videoMimeFromName = (name: string): string | null =>
  MIME_BY_EXTENSION[extensionOf(name)] ?? null;

/** True for anything that looks like a video, supported or not (so it can be reported). */
export const isVideoFile = (file: { type: string; name: string }): boolean => {
  if (file.type.startsWith('video/')) return true;
  if (file.type && file.type !== 'application/octet-stream') return false;
  const ext = extensionOf(file.name);
  return ext in MIME_BY_EXTENSION || OTHER_VIDEO_EXTENSIONS.includes(ext);
};

export type VideoProblem = 'type' | 'size';

/** Why a video cannot be added to the board, or null when it can. */
export const checkVideoFile = (file: { type: string; name: string; size: number }): VideoProblem | null => {
  const isSupported = file.type.startsWith('video/')
    ? file.type in VIDEO_EXTENSIONS
    : videoMimeFromName(file.name) !== null;
  if (!isSupported) return 'type';
  if (file.size > MAX_VIDEO_BYTES) return 'size';
  return null;
};

export interface IVideoMeta {
  width: number;
  height: number;
  /** Seconds; undefined when the browser could not read it. */
  duration?: number;
  /** First frame as an image; null when the browser cannot decode the video. */
  poster: Blob | null;
}

/**
 * Reads a video's size and length and captures its first frame, from the local
 * file (before it is uploaded). Never rejects: a video this browser cannot
 * decode (some .mov codecs) still gets a default 16:9 box and no poster.
 */
export const readVideoMeta = (file: Blob): Promise<IVideoMeta> =>
  new Promise(resolve => {
    const fallback: IVideoMeta = { ...FALLBACK_SIZE, poster: null };
    if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') {
      resolve(fallback);
      return;
    }

    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    let isDone = false;
    const finish = (meta: IVideoMeta) => {
      if (isDone) return;
      isDone = true;
      clearTimeout(timer);
      video.removeAttribute('src');
      try {
        video.load();
      } catch {
        // Nothing to release.
      }
      URL.revokeObjectURL(url);
      resolve(meta);
    };
    const sized = (): IVideoMeta =>
      video.videoWidth > 0 && video.videoHeight > 0
        ? {
            width: video.videoWidth,
            height: video.videoHeight,
            duration: Number.isFinite(video.duration) ? video.duration : undefined,
            poster: null,
          }
        : fallback;
    const timer = setTimeout(() => finish(sized()), METADATA_TIMEOUT_MS);

    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.onerror = () => finish(sized());
    video.onloadeddata = () => {
      // Seeking a little way in makes browsers that show a blank frame at 0 paint a real one.
      try {
        video.currentTime = Math.min(0.1, (video.duration || 0) / 2);
      } catch {
        finish(sized());
      }
    };
    video.onseeked = () => {
      const meta = sized();
      try {
        const ratio = Math.min(1, POSTER_MAX_SIDE / Math.max(meta.width, meta.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(meta.width * ratio));
        canvas.height = Math.max(1, Math.round(meta.height * ratio));
        const ctx = canvas.getContext('2d');
        if (!ctx || video.videoWidth === 0) {
          finish(meta);
          return;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob(blob => finish({ ...meta, poster: blob }), 'image/jpeg', 0.85);
      } catch {
        finish(meta);
      }
    };
    video.src = url;
  });

interface IVideoItemInput {
  videoId: string;
  posterId?: string;
  name?: string;
  /** File size in bytes. */
  size?: number;
  meta: Pick<IVideoMeta, 'width' | 'height' | 'duration'>;
  /** Board point the video is centred on. */
  origin: { x: number; y: number };
  /** Current zoom, so the video appears at a sensible on-screen size. */
  scale: number;
  zIndex: number;
  /** Position among the videos added together: each steps down-right a little. */
  index?: number;
}

/** Builds the board item for an uploaded video, like an image: centred, 480 px wide at most, in proportion. */
export const buildVideoItem = ({
  videoId,
  posterId,
  name,
  size,
  meta,
  origin,
  scale,
  zIndex,
  index = 0,
}: IVideoItemInput): IReferenceItem => {
  const naturalWidth = meta.width > 0 ? meta.width : FALLBACK_SIZE.width;
  const naturalHeight = meta.height > 0 ? meta.height : FALLBACK_SIZE.height;
  const width = Math.min(naturalWidth, 480) / scale;
  const height = (width * naturalHeight) / naturalWidth;
  const offset = (index * 24) / scale;
  return {
    id: newId(),
    type: 'video',
    x: origin.x - width / 2 + offset,
    y: origin.y - height / 2 + offset,
    width,
    height,
    z_index: zIndex,
    data: {
      video_id: videoId,
      ...(posterId ? { poster_id: posterId } : {}),
      ...(name ? { video_name: name.slice(0, 200) } : {}),
      ...(size !== undefined && size > 0 ? { video_size: size } : {}),
      ...(meta.duration !== undefined && Number.isFinite(meta.duration)
        ? { duration: Math.round(meta.duration * 10) / 10 }
        : {}),
    },
  };
};

/** "1:05" / "1:02:03" for a length in seconds. */
export const formatDuration = (seconds: number): string => {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
};
