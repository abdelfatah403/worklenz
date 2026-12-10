import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import ProjectViewReference from './ProjectViewReference';
import api from '@/api/projects/project-reference-board.api.service';
import { imageFileName } from './board-clipboard';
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
  useAuthService: () => ({ getCurrentSession: () => ({ id: 'u1', name: 'Kareem' }) }),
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

// jsdom cannot decode pictures, so the size check before an upload is stubbed.
vi.mock('./board-utils', async importOriginal => ({
  ...(await importOriginal<typeof import('./board-utils')>()),
  prepareImage: async (blob: Blob) => ({ blob, width: 111, height: 222 }),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, string>) =>
      (opts?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(opts?.[name] ?? '')),
  }),
}));

const image: IReferenceItem = {
  id: 'img1', type: 'image', x: 0, y: 0, width: 200, height: 100, z_index: 1, data: { image_id: 'file-1' },
};
const note: IReferenceItem = {
  id: 'n1', type: 'note', x: 300, y: 0, width: 100, height: 100, z_index: 2, data: { text: 'Facade ref' },
};

const open = async (items: IReferenceItem[]) => {
  vi.mocked(api.get).mockResolvedValue({ done: true, body: { items, comments: [] } } as never);
  render(<ProjectViewReference />);
  const board = await screen.findByRole('application', { name: 'Project reference board' });
  board.focus();
  return board;
};
const press = (board: HTMLElement, letter: string) =>
  fireEvent.keyDown(board, { key: letter, code: `Key${letter.toUpperCase()}`, ctrlKey: true });

describe('ProjectViewReference system clipboard and download', () => {
  const write = vi.fn();
  const writeText = vi.fn();
  const createBitmap = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    write.mockResolvedValue(undefined);
    writeText.mockResolvedValue(undefined);
    createBitmap.mockResolvedValue({ width: 640, height: 320, close: vi.fn() });
    vi.mocked(api.getImage).mockResolvedValue(new Blob(['PNGDATA'], { type: 'image/png' }));
    vi.mocked(api.createItems).mockResolvedValue({ done: true, body: [] } as never);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write, writeText } });
    vi.stubGlobal(
      'ClipboardItem',
      class {
        constructor(public items: Record<string, Promise<Blob>>) {}
      }
    );
    vi.stubGlobal('createImageBitmap', createBitmap);
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
  });

  it('puts a copied image on the system clipboard as a PNG', async () => {
    const board = await open([image]);
    press(board, 'a');
    press(board, 'c');

    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    const [[item]] = write.mock.calls[0] as [[{ items: Record<string, Promise<Blob>> }]];
    expect(Object.keys(item.items)).toEqual(['image/png']);
    expect((await item.items['image/png']).type).toBe('image/png');
    expect(api.getImage).toHaveBeenCalledWith('p1', 'file-1');
  });

  it('pastes the copied item, not a second upload, when that picture comes back from the clipboard', async () => {
    const board = await open([image]);
    press(board, 'a');
    press(board, 'c');
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    await new Promise(resolve => setTimeout(resolve, 0));

    const pasted = new File(['PNGDATA'], 'image.png', { type: 'image/png' });
    fireEvent.paste(document, { clipboardData: { files: [pasted], getData: () => '' } });

    await waitFor(() => expect(api.createItems).toHaveBeenCalledTimes(1));
    const [, created] = vi.mocked(api.createItems).mock.calls[0];
    expect(created[0]).toMatchObject({ type: 'image', data: { image_id: 'file-1' } });
    expect(api.uploadImage).not.toHaveBeenCalled();
  });

  it('uploads a different picture pasted after a board copy', async () => {
    const board = await open([image]);
    press(board, 'a');
    press(board, 'c');
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    await new Promise(resolve => setTimeout(resolve, 0));

    createBitmap.mockResolvedValue({ width: 111, height: 222, close: vi.fn() });
    vi.mocked(api.uploadImage).mockResolvedValue({ done: true, body: { id: 'new-file' } } as never);
    fireEvent.paste(document, { clipboardData: { files: [new File(['OTHER'], 'x.png', { type: 'image/png' })], getData: () => '' } });

    await waitFor(() => expect(api.uploadImage).toHaveBeenCalledTimes(1));
  });

  it('keeps the plain marker for a copy without pictures', async () => {
    const board = await open([note]);
    await screen.findByText('Facade ref');
    press(board, 'a');
    press(board, 'c');

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(write).not.toHaveBeenCalled();
  });

  it('downloads the selected image from the selection toolbar', async () => {
    const clicks: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicks.push(this.download);
    });
    const board = await open([image]);
    press(board, 'a');
    fireEvent.click(await screen.findByRole('button', { name: 'Download' }));

    await waitFor(() => expect(clicks).toEqual(['Tower - reference board - image.png']));
    click.mockRestore();
  });

  it('names several downloads by number and type', () => {
    expect(imageFileName('Tower', 0, 1, 'image/jpeg')).toBe('Tower - image.jpg');
    expect(imageFileName('Tower', 2, 5, 'image/webp')).toBe('Tower - image 3.webp');
  });
});
