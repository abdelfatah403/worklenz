import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import ProjectViewReference from './ProjectViewReference';
import { formatUploadDate, resolveUploaderName } from './BoardUploaderLabel';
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

const session = { id: 'u1', name: 'Mona Adel', avatar_url: undefined };
vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({ getCurrentSession: () => session }),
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

vi.mock('./board-video', async importOriginal => ({
  ...(await importOriginal<typeof import('./board-video')>()),
  readVideoMeta: vi.fn(async () => ({ width: 1920, height: 1080, duration: 12.34, poster: null })),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, string>) =>
      (opts?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(opts?.[name] ?? '')),
    i18n: { language: 'en' },
  }),
}));

const mockedGet = vi.mocked(api.get);
const mockedCreate = vi.mocked(api.createItems);

const UPLOADED_AT = '2026-12-09T08:00:00.000Z';
const uploadDate = formatUploadDate(UPLOADED_AT, 'en');

const imageItem: IReferenceItem = {
  id: 'img-1',
  type: 'image',
  x: 100,
  y: 100,
  width: 400,
  height: 300,
  z_index: 1,
  data: { image_id: 'f1' },
  created_by: 'u2',
  created_by_name: 'Kareem Salah',
  created_by_avatar: null,
  created_at: UPLOADED_AT,
};

const noteItem: IReferenceItem = {
  id: 'note-1',
  type: 'note',
  x: 600,
  y: 100,
  width: 200,
  height: 200,
  z_index: 2,
  data: { text: 'Lobby mood' },
  created_by: 'u2',
  created_by_name: 'Kareem Salah',
  created_at: UPLOADED_AT,
};

const loadBoard = async (items: IReferenceItem[]) => {
  mockedGet.mockResolvedValue({ done: true, body: { items, comments: [] } } as never);
  render(<ProjectViewReference />);
  return screen.findByRole('application', { name: 'Project reference board' });
};

const itemElement = (board: HTMLElement, id: string) =>
  board.querySelector(`[data-item-id="${id}"]`) as HTMLElement;

const uploaderLabel = (name: string) => screen.queryByRole('note', { name: new RegExp(`^Uploaded by ${name}`) });

describe('ProjectViewReference uploader label', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockedCreate.mockResolvedValue({ done: true, body: [] } as never);
    vi.mocked(api.uploadVideo).mockResolvedValue({ done: true, body: { id: 'video-1' } } as never);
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

  it('shows who uploaded an image, and when, only while the pointer is over it', async () => {
    const board = await loadBoard([imageItem]);
    await waitFor(() => expect(itemElement(board, 'img-1')).toBeTruthy());

    expect(uploaderLabel('Kareem Salah')).toBeNull();

    fireEvent.pointerOver(itemElement(board, 'img-1'));
    const label = uploaderLabel('Kareem Salah');
    expect(label).toBeTruthy();
    expect(label?.getAttribute('aria-label')).toBe(`Uploaded by Kareem Salah on ${uploadDate}`);
    expect(label?.textContent).toContain('Kareem Salah');
    expect(label?.textContent).toContain(uploadDate);
    // Initials stand in for a missing avatar.
    expect(label?.textContent).toContain('KS');
    // It never takes a press meant for the item (drag, resize).
    expect(label?.style.pointerEvents).toBe('none');
    expect((label?.parentElement as HTMLElement).style.pointerEvents).toBe('none');

    fireEvent.pointerOver(board);
    expect(uploaderLabel('Kareem Salah')).toBeNull();

    fireEvent.pointerOver(itemElement(board, 'img-1'));
    fireEvent.pointerLeave(board);
    expect(uploaderLabel('Kareem Salah')).toBeNull();
  });

  it('shows the label while the image is selected', async () => {
    const board = await loadBoard([imageItem]);
    await waitFor(() => expect(itemElement(board, 'img-1')).toBeTruthy());

    const el = itemElement(board, 'img-1');
    fireEvent.pointerDown(el, { button: 0, pointerId: 1, clientX: 150, clientY: 150 });
    fireEvent.pointerUp(el, { button: 0, pointerId: 1, clientX: 150, clientY: 150 });
    fireEvent.pointerLeave(board);

    expect(uploaderLabel('Kareem Salah')).toBeTruthy();

    // Selecting nothing hides it again.
    fireEvent.keyDown(board, { key: 'Escape' });
    fireEvent.pointerDown(board, { button: 0, pointerId: 1, clientX: 5, clientY: 5 });
    fireEvent.pointerUp(board, { button: 0, pointerId: 1, clientX: 5, clientY: 5 });
    await waitFor(() => expect(uploaderLabel('Kareem Salah')).toBeNull());
  });

  it('keeps the label the same size on screen at any zoom', async () => {
    const board = await loadBoard([imageItem]);
    await waitFor(() => expect(itemElement(board, 'img-1')).toBeTruthy());
    fireEvent.pointerOver(itemElement(board, 'img-1'));
    expect(uploaderLabel('Kareem Salah')?.style.transform).toBe('scale(1)');

    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    fireEvent.pointerOver(itemElement(board, 'img-1'));
    expect(uploaderLabel('Kareem Salah')?.style.transform).toBe(`scale(${1 / 1.3})`);
  });

  it('does not label notes, text and other items', async () => {
    const board = await loadBoard([noteItem]);
    await waitFor(() => expect(itemElement(board, 'note-1')).toBeTruthy());
    fireEvent.pointerOver(itemElement(board, 'note-1'));
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('labels a video too, and names a former member as unknown', async () => {
    const video: IReferenceItem = {
      ...imageItem,
      id: 'vid-1',
      type: 'video',
      data: { video_id: 'v1', duration: 30 },
      created_by: null,
      created_by_name: null,
    };
    const board = await loadBoard([video]);
    await waitFor(() => expect(itemElement(board, 'vid-1')).toBeTruthy());
    fireEvent.pointerOver(itemElement(board, 'vid-1'));
    expect(uploaderLabel('Unknown user')).toBeTruthy();
  });

  it('shows the signed-in user on a video they have just added', async () => {
    const board = await loadBoard([]);
    fireEvent.drop(board, {
      dataTransfer: { files: [new File(['0000'], 'walk.mp4', { type: 'video/mp4' })] },
      clientX: 300,
      clientY: 200,
    });

    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
    // The new video is selected, so its label shows straight away.
    expect(await screen.findByRole('note', { name: /^Uploaded by Mona Adel on / })).toBeTruthy();
    // Only the item itself is sent: the server records the uploader from the session.
    expect(mockedCreate.mock.calls[0][1][0]).not.toHaveProperty('created_by_name');
  });
});

describe('uploader label helpers', () => {
  it('prefers the name from the server, then the signed-in user for their own new items', () => {
    const me = { id: 'u1', name: 'Mona Adel', avatar: null };
    expect(resolveUploaderName(imageItem, me)).toBe('Kareem Salah');
    expect(resolveUploaderName({ ...imageItem, created_by: 'u1', created_by_name: undefined }, me)).toBe('Mona Adel');
    expect(resolveUploaderName({ ...imageItem, created_by: 'u3', created_by_name: null }, me)).toBeNull();
  });

  it('formats the upload date in the user’s language and ignores missing dates', () => {
    expect(formatUploadDate(UPLOADED_AT, 'en')).toBe('Dec 9, 2026');
    expect(formatUploadDate(UPLOADED_AT, 'de')).toBe('9. Dez. 2026');
    expect(formatUploadDate(UPLOADED_AT, 'zh_cn')).toContain('2026');
    expect(formatUploadDate(UPLOADED_AT, 'alb')).toContain('2026');
    expect(formatUploadDate(undefined)).toBe('');
    expect(formatUploadDate('not a date')).toBe('');
  });
});
