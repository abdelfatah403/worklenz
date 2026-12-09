import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import ProjectViewReference from './ProjectViewReference';
import api from '@/api/projects/project-reference-board.api.service';
import { IReferenceItem } from '@/types/project/reference-board.types';

const state = {
  projectReducer: {
    projectId: 'p1',
    project: { name: 'Tower', permissions: { settings: true } },
    refreshTimestamp: null,
  },
};

vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (s: typeof state) => unknown) => selector(state),
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({ getCurrentSession: () => ({ id: 'u1' }) }),
}));

vi.mock('@/api/projects/project-reference-board.api.service', () => ({
  default: {
    get: vi.fn(),
    createItems: vi.fn(),
    updateItems: vi.fn(),
    deleteItems: vi.fn(),
    uploadImage: vi.fn(),
    getImage: vi.fn(),
    uploadVideo: vi.fn(),
    getVideoUrl: (projectId: string, videoId: string) => `/api/v1/projects/${projectId}/reference-board/videos/${videoId}`,
    createComment: vi.fn(),
    updateComment: vi.fn(),
    deleteComment: vi.fn(),
  },
}));

// jsdom cannot decode media, so reading a file's size and first frame is stood in for.
const poster = new Blob(['frame'], { type: 'image/jpeg' });
vi.mock('./board-video', async importOriginal => ({
  ...(await importOriginal<typeof import('./board-video')>()),
  readVideoMeta: vi.fn(async () => ({ width: 1920, height: 1080, duration: 12.34, poster })),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, string>) =>
      (opts?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(opts?.[name] ?? '')),
  }),
}));

const mockedGet = vi.mocked(api.get);
const mockedCreate = vi.mocked(api.createItems);
const mockedUploadVideo = vi.mocked(api.uploadVideo);
const mockedUploadImage = vi.mocked(api.uploadImage);
const mockedUpdate = vi.mocked(api.updateItems);

const videoItem: IReferenceItem = {
  id: 'i1',
  type: 'video',
  x: 100,
  y: 100,
  width: 480,
  height: 270,
  z_index: 1,
  data: { video_id: 'v1', duration: 65 },
};

const videoFile = (name: string, type: string, size?: number) => {
  const file = new File(['0000'], name, { type });
  if (size !== undefined) Object.defineProperty(file, 'size', { value: size });
  return file;
};

const loadBoard = async (items: IReferenceItem[] = []) => {
  mockedGet.mockResolvedValue({ done: true, body: { items, comments: [] } } as never);
  render(<ProjectViewReference />);
  return screen.findByRole('application', { name: 'Project reference board' });
};

describe('ProjectViewReference videos', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockedCreate.mockResolvedValue({ done: true, body: [] } as never);
    mockedUpdate.mockResolvedValue({ done: true, body: { updated: 1 } } as never);
    mockedUploadVideo.mockResolvedValue({ done: true, body: { id: 'video-1' } } as never);
    mockedUploadImage.mockResolvedValue({ done: true, body: { id: 'poster-1' } } as never);
    // Stills are not fetched here; the board then shows its plain placeholder.
    vi.mocked(api.getImage).mockRejectedValue(new Error('not loaded in tests'));
    Element.prototype.setPointerCapture = vi.fn();
    Element.prototype.releasePointerCapture = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    if (!window.PointerEvent) {
      class PointerEventPolyfill extends MouseEvent {
        readonly pointerId: number;
        constructor(type: string, init: PointerEventInit = {}) {
          super(type, init);
          this.pointerId = init.pointerId ?? 0;
        }
      }
      window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent;
    }
  });

  it('has a video button next to the image button, limited to the accepted types', async () => {
    const board = await loadBoard();
    const imageButton = screen.getByRole('button', { name: 'Add images' });
    const videoButton = screen.getByRole('button', { name: 'Add videos (MP4, WEBM or MOV)' });
    expect(imageButton.compareDocumentPosition(videoButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const inputs = [...board.querySelectorAll<HTMLInputElement>('input[type="file"]')];
    expect(inputs.some(input => input.accept.includes('video/mp4') && input.accept.includes('video/quicktime'))).toBe(true);
  });

  it('uploads a dropped video and adds it to the board as a video item', async () => {
    const board = await loadBoard();
    const file = videoFile('walkthrough.mp4', 'video/mp4');

    fireEvent.drop(board, { dataTransfer: { files: [file] }, clientX: 300, clientY: 200 });

    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
    expect(mockedUploadVideo).toHaveBeenCalledWith('p1', file, expect.any(Function));
    const [projectId, items] = mockedCreate.mock.calls[0];
    expect(projectId).toBe('p1');
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      type: 'video',
      data: { video_id: 'video-1', poster_id: 'poster-1', video_name: 'walkthrough.mp4', duration: 12.3 },
    });
    // The first frame goes through the ordinary image upload.
    expect(mockedUploadImage).toHaveBeenCalledWith('p1', poster);
    expect(items[0].width / items[0].height).toBeCloseTo(16 / 9);
    // It is on the board, ready to play, and can be undone.
    expect(await screen.findByRole('button', { name: 'Play video' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Undo (Ctrl+Z)' })).not.toHaveProperty('disabled', true);
  });

  it('sizes a video for the zoom at the end of its upload, not the zoom when it was dropped', async () => {
    const board = await loadBoard();
    let finishUpload: (value: unknown) => void = () => undefined;
    mockedUploadVideo.mockImplementationOnce(
      () => new Promise(resolve => {
        finishUpload = resolve;
      }) as never
    );

    fireEvent.drop(board, { dataTransfer: { files: [videoFile('walk.mp4', 'video/mp4')] }, clientX: 300, clientY: 200 });
    await waitFor(() => expect(mockedUploadVideo).toHaveBeenCalledTimes(1));

    // While the file uploads the user zooms in a lot.
    const zoomIn = screen.getByRole('button', { name: 'Zoom in' });
    for (let i = 0; i < 5; i++) fireEvent.click(zoomIn);
    finishUpload({ done: true, body: { id: 'video-1' } });

    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
    const [, items] = mockedCreate.mock.calls[0];
    const scaleNow = 1.3 ** 5;
    // 480 px wide on screen at the zoom it lands in (it would be 1.3^5 times larger with the old zoom).
    expect(items[0].width * scaleNow).toBeCloseTo(480, 0);
  });

  it('picks videos up from the file picker, alongside images of the same batch', async () => {
    const board = await loadBoard();
    const input = [...board.querySelectorAll<HTMLInputElement>('input[type="file"]')].find(el =>
      el.accept.includes('video/mp4')
    ) as HTMLInputElement;
    const file = videoFile('clip.webm', 'video/webm');
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() => expect(mockedUploadVideo).toHaveBeenCalledWith('p1', file, expect.any(Function)));
    await waitFor(() => expect(mockedCreate.mock.calls[0][1][0].type).toBe('video'));
  });

  it('refuses a video over 3 GB with a clear message, without uploading', async () => {
    const board = await loadBoard();
    fireEvent.drop(board, {
      dataTransfer: { files: [videoFile('huge.mp4', 'video/mp4', 3 * 1024 * 1024 * 1024 + 1)] },
    });
    expect(await screen.findByText('“huge.mp4” is too large. Videos can be up to 3 GB.')).toBeTruthy();
    expect(mockedUploadVideo).not.toHaveBeenCalled();
    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('refuses an unsupported video type with a clear message, without uploading', async () => {
    const board = await loadBoard();
    fireEvent.drop(board, { dataTransfer: { files: [videoFile('old.avi', 'video/x-msvideo')] } });
    expect(await screen.findByText('“old.avi” is not a supported video. Use MP4, WEBM or MOV.')).toBeTruthy();
    expect(mockedUploadVideo).not.toHaveBeenCalled();
  });

  it('reports a failed upload and adds nothing', async () => {
    mockedUploadVideo.mockRejectedValueOnce(new Error('network'));
    const board = await loadBoard();
    fireEvent.drop(board, { dataTransfer: { files: [videoFile('clip.mp4', 'video/mp4')] } });
    expect(await screen.findByText('1 video(s) could not be uploaded (MP4, WEBM or MOV, up to 3 GB).')).toBeTruthy();
    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('shows a video as a still with its length, and plays it inline from the play button', async () => {
    const board = await loadBoard([videoItem]);
    expect(await screen.findByText('1:05')).toBeTruthy();
    expect(board.querySelector('video')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Play video' }));

    const player = board.querySelector('video') as HTMLVideoElement;
    expect(player.getAttribute('src')).toBe('/api/v1/projects/p1/reference-board/videos/v1');
    expect(player.controls).toBe(true);
    // The player is board UI, so pressing its controls does not start a drag.
    expect(player.closest('[data-board-ui]')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Close player' }));
    expect(board.querySelector('video')).toBeNull();
    expect(screen.getByRole('button', { name: 'Play video' })).toBeTruthy();
  });

  it('plays on a double press, while a single press and drag still moves the video', async () => {
    const board = await loadBoard([videoItem]);
    const still = (await screen.findByText('1:05')).parentElement as HTMLElement;
    const press = (type: string, clientX: number, clientY: number, timeStamp?: number) => {
      const event = new PointerEvent(type, { bubbles: true, clientX, clientY, button: 0, pointerId: 1 });
      if (timeStamp !== undefined) Object.defineProperty(event, 'timeStamp', { value: timeStamp });
      fireEvent(type === 'pointerdown' ? still : board, event);
    };

    // One press and a drag: the item moves, nothing plays.
    press('pointerdown', 150, 150, 1000);
    press('pointermove', 250, 190);
    press('pointerup', 250, 190);
    expect(board.querySelector('video')).toBeNull();
    await waitFor(() => expect(mockedUpdate).toHaveBeenCalled());
    const patch = mockedUpdate.mock.calls[0][1][0];
    expect(patch.id).toBe('i1');
    expect(patch.x).not.toBe(videoItem.x);

    // Two quick presses: it plays.
    press('pointerdown', 150, 150, 5000);
    press('pointerup', 150, 150);
    press('pointerdown', 150, 150, 5200);
    press('pointerup', 150, 150);
    expect(board.querySelector('video')).toBeTruthy();
  });

  it('falls back to the still with a message when the browser cannot play the video', async () => {
    const board = await loadBoard([videoItem]);
    fireEvent.click(await screen.findByRole('button', { name: 'Play video' }));
    fireEvent.error(board.querySelector('video') as HTMLVideoElement);
    expect(board.querySelector('video')).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe('This video cannot be played in this browser');
  });

  it('keeps a video’s proportions when it is resized', async () => {
    const board = await loadBoard([videoItem]);
    const still = (await screen.findByText('1:05')).parentElement as HTMLElement;
    const at = (clientX: number, clientY: number) => ({ bubbles: true, clientX, clientY, button: 0, pointerId: 1 });
    fireEvent(still, new PointerEvent('pointerdown', at(150, 150)));
    fireEvent(board, new PointerEvent('pointerup', at(150, 150)));

    const handle = board.querySelector('[data-handle="se"]') as HTMLElement;
    fireEvent(handle, new PointerEvent('pointerdown', at(500, 400)));
    fireEvent(board, new PointerEvent('pointermove', at(700, 410)));
    fireEvent(board, new PointerEvent('pointerup', at(700, 410)));

    await waitFor(() => expect(mockedUpdate).toHaveBeenCalled());
    const patch = mockedUpdate.mock.calls[mockedUpdate.mock.calls.length - 1][1][0];
    expect(patch.width).toBeGreaterThan(videoItem.width);
    expect((patch.width as number) / (patch.height as number)).toBeCloseTo(16 / 9);
  });
});
