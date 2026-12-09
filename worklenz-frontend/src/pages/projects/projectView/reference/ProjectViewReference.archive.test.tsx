import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { strToU8, zipSync } from 'fflate';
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
    downloadArchive: vi.fn(),
    createComment: vi.fn(),
    updateComment: vi.fn(),
    deleteComment: vi.fn(),
  },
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

const note: IReferenceItem = {
  id: 'i1', type: 'note', x: 0, y: 0, width: 100, height: 100, z_index: 1, data: { text: 'Facade ref' },
};

const loadBoard = async (items: IReferenceItem[] = []) => {
  mockedGet.mockResolvedValue({ done: true, body: { items, comments: [] } } as never);
  const view = render(<ProjectViewReference />);
  await screen.findByRole('application', { name: 'Project reference board' });
  return view;
};

const textOf = async (blob: Blob) => new TextDecoder().decode(await blob.arrayBuffer());

describe('ProjectViewReference board file', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockedCreate.mockResolvedValue({ done: true, body: [] } as never);
    mockedUploadVideo.mockResolvedValue({ done: true, body: { id: 'video-new' } } as never);
    mockedUploadImage.mockResolvedValue({ done: true, body: { id: 'image-new' } } as never);
    vi.mocked(api.getImage).mockRejectedValue(new Error('not loaded in tests'));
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

  it('exports the board file through the server, without building it in the browser', async () => {
    await loadBoard([note]);
    await screen.findByText('Facade ref');

    fireEvent.click(screen.getByRole('button', { name: 'Board menu' }));
    fireEvent.mouseEnter(await screen.findByText('Board'));
    fireEvent.click(await screen.findByText('Export board file (.zip)'));

    expect(api.downloadArchive).toHaveBeenCalledWith('p1');
    expect(await screen.findByText('The board file is downloading. With large videos it can take a while.')).toBeTruthy();
    // Nothing is fetched to pack the file locally.
    expect(api.getImage).not.toHaveBeenCalled();
  });

  it('imports a board file, sending its video and images as slices of the file', async () => {
    const { container } = await loadBoard();
    const zip = zipSync(
      {
        'board.json': strToU8(
          JSON.stringify({
            version: 1,
            items: [
              { type: 'video', x: 0, y: 0, width: 480, height: 270, z_index: 1, data: { video_name: 'walk.mp4' }, video: 'videos/v1.mp4', poster: 'images/p1.jpg' },
              { type: 'image', x: 600, y: 0, width: 100, height: 100, z_index: 2, data: {}, image: 'images/a.png' },
              { type: 'note', x: 0, y: 400, width: 100, height: 100, z_index: 3, data: { text: 'Imported note' } },
            ],
          })
        ),
        'videos/v1.mp4': strToU8('VIDEO-DATA'),
        'images/p1.jpg': strToU8('POSTER'),
        'images/a.png': strToU8('PICTURE'),
      },
      { level: 0 }
    );
    const file = new File([zip as BlobPart], 'Tower - reference board.zip', { type: 'application/zip' });
    const whole = vi.spyOn(file, 'arrayBuffer');

    const input = container.querySelector('input[accept=".zip,application/zip"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
    expect(whole).not.toHaveBeenCalled();

    expect(mockedUploadVideo).toHaveBeenCalledTimes(1);
    const [, sentVideo] = mockedUploadVideo.mock.calls[0];
    expect(sentVideo.type).toBe('video/mp4');
    expect(await textOf(sentVideo)).toBe('VIDEO-DATA');

    expect(mockedUploadImage).toHaveBeenCalledTimes(2);
    const sentImages = await Promise.all(mockedUploadImage.mock.calls.map(([, blob]) => textOf(blob as Blob)));
    expect(sentImages.sort()).toEqual(['PICTURE', 'POSTER']);

    const [, created] = mockedCreate.mock.calls[0];
    expect(created.map(item => item.type)).toEqual(['video', 'image', 'note']);
    expect(created[0].data).toMatchObject({ video_id: 'video-new', poster_id: 'image-new', video_name: 'walk.mp4' });
    expect(created[1].data).toMatchObject({ image_id: 'image-new' });
    expect(await screen.findByText('Imported note')).toBeTruthy();
  });

  it('says so when the file is not a board export, and adds nothing', async () => {
    const { container } = await loadBoard();
    const file = new File([zipSync({ 'x.txt': strToU8('x') }) as BlobPart], 'other.zip', { type: 'application/zip' });

    const input = container.querySelector('input[accept=".zip,application/zip"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });

    expect(await screen.findByText('Import failed. Choose a board export (.zip) and try again.')).toBeTruthy();
    expect(mockedCreate).not.toHaveBeenCalled();
    expect(mockedUploadVideo).not.toHaveBeenCalled();
  });
});
