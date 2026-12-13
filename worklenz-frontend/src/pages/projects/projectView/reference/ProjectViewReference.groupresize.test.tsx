import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import ProjectViewReference from './ProjectViewReference';
import api from '@/api/projects/project-reference-board.api.service';
import { IReferenceComment, IReferenceItem } from '@/types/project/reference-board.types';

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

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, string>) =>
      (opts?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(opts?.[name] ?? '')),
  }),
}));

const mockedGet = vi.mocked(api.get);
const mockedUpdate = vi.mocked(api.updateItems);
const mockedUpdateComment = vi.mocked(api.updateComment);

// A note and an image; the box around both runs from (100, 100) to (600, 250).
const note: IReferenceItem = {
  id: 'n1',
  type: 'note',
  x: 100,
  y: 100,
  width: 200,
  height: 100,
  z_index: 1,
  data: { text: 'Facade ref', font_size: 16 },
};
const image: IReferenceItem = {
  id: 'i1',
  type: 'image',
  x: 400,
  y: 150,
  width: 200,
  height: 100,
  z_index: 2,
  data: { image_id: 'img-1' },
};
const pin: IReferenceComment = {
  id: 'c1',
  parent_id: null,
  x: 150,
  y: 150,
  body: 'Use warmer lighting',
  is_resolved: false,
  created_by: 'u2',
  created_at: '2026-12-08T10:00:00Z',
  updated_at: '2026-12-08T10:00:00Z',
  author_name: 'Omar',
  author_avatar: null,
};

const at = (clientX: number, clientY: number) => ({ bubbles: true, clientX, clientY, button: 0, pointerId: 1 });

const loadBoard = async () => {
  mockedGet.mockResolvedValue({ done: true, body: { items: [note, image], comments: [pin] } } as never);
  render(<ProjectViewReference />);
  await screen.findByText('Facade ref');
  const board = screen.getByRole('application', { name: 'Project reference board' });
  board.focus();
  return board;
};

const selectAll = (board: HTMLElement) =>
  fireEvent.keyDown(board, { key: 'a', code: 'KeyA', ctrlKey: true });

describe('ProjectViewReference group resize', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockedUpdate.mockResolvedValue({ done: true, body: { updated: 2 } } as never);
    mockedUpdateComment.mockImplementation(
      async (_projectId, id, body) => ({ done: true, body: { ...pin, id, ...body } }) as never
    );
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

  it('shows one box with four corner handles around a multiple selection', async () => {
    const board = await loadBoard();
    expect(board.querySelector('[data-handle]')).toBeNull();

    selectAll(board);

    expect(board.querySelectorAll('[data-group-box]')).toHaveLength(1);
    const handles = [...board.querySelectorAll<HTMLElement>('[data-handle]')].map(el => el.dataset.handle);
    expect(handles.sort()).toEqual(['ne', 'nw', 'se', 'sw']);
  });

  it('scales both items together from a corner, saves once, moves the pin, and undoes in one step', async () => {
    const board = await loadBoard();
    selectAll(board);

    // The south-east handle sits just outside the box corner (600, 250). Dragging it 250 to
    // the right makes the 500-wide box 750 wide: ×1.5 around the north-west corner (100, 100).
    const handle = board.querySelector('[data-handle="se"]') as HTMLElement;
    fireEvent(handle, new PointerEvent('pointerdown', at(604, 254)));
    fireEvent(board, new PointerEvent('pointermove', at(700, 254)));
    fireEvent(board, new PointerEvent('pointermove', at(854, 254)));
    // Live preview while dragging, before anything is saved.
    expect(mockedUpdate).not.toHaveBeenCalled();
    fireEvent(board, new PointerEvent('pointerup', at(854, 254)));

    await waitFor(() => expect(mockedUpdate).toHaveBeenCalledTimes(1), { timeout: 2000 });
    await new Promise(resolve => setTimeout(resolve, 500));
    expect(mockedUpdate).toHaveBeenCalledTimes(1);

    const [projectId, patches] = mockedUpdate.mock.calls[0];
    expect(projectId).toBe('p1');
    expect(patches).toHaveLength(2);
    // The note's text grows with it (16 → 24 for a ×1.5 scale), so it never ends up cut off or tiny.
    expect(patches.find(p => p.id === 'n1')).toEqual({
      id: 'n1',
      x: 100,
      y: 100,
      width: 300,
      height: 150,
      data: { text: 'Facade ref', font_size: 24 },
    });
    expect(patches.find(p => p.id === 'i1')).toEqual({ id: 'i1', x: 550, y: 175, width: 300, height: 150 });

    // The pin keeps its spot on the note: a quarter across, halfway down.
    await waitFor(() => expect(mockedUpdateComment).toHaveBeenCalledWith('p1', 'c1', { x: 175, y: 175 }), {
      timeout: 2000,
    });

    // One undo brings both back.
    fireEvent.click(screen.getByRole('button', { name: 'Undo (Ctrl+Z)' }));
    await waitFor(() => expect(mockedUpdate).toHaveBeenCalledTimes(2), { timeout: 2000 });
    const undone = mockedUpdate.mock.calls[1][1];
    expect(undone.find(p => p.id === 'n1')).toMatchObject({ x: 100, y: 100, width: 200, height: 100 });
    expect(undone.find(p => p.id === 'i1')).toMatchObject({ x: 400, y: 150, width: 200, height: 100 });
  });

  it('saves nothing when a group handle is pressed without dragging', async () => {
    const board = await loadBoard();
    selectAll(board);
    const handle = board.querySelector('[data-handle="nw"]') as HTMLElement;
    fireEvent(handle, new PointerEvent('pointerdown', at(96, 96)));
    fireEvent(board, new PointerEvent('pointerup', at(96, 96)));
    await new Promise(resolve => setTimeout(resolve, 500));
    expect(mockedUpdate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Undo (Ctrl+Z)' })).toHaveProperty('disabled', true);
  });
});
