import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import ProjectViewReference from './ProjectViewReference';
import api from '@/api/projects/project-reference-board.api.service';
import { SocketEvents } from '@/shared/socket-events';
import { IReferenceItem, IReferenceItemPatch } from '@/types/project/reference-board.types';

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
    getVideoUrl: () => '',
    createComment: vi.fn(),
    updateComment: vi.fn(),
    deleteComment: vi.fn(),
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, string>) =>
      (opts?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) =>
        String(opts?.[name] ?? '')
      ),
  }),
}));

type Handler = (payload: never) => void;
const handlers = new Map<string, Set<Handler>>();
const fakeSocket = {
  id: 'socket-me',
  connected: true,
  emit: vi.fn(),
  on: (event: string, handler: Handler) => {
    if (!handlers.has(event)) handlers.set(event, new Set());
    handlers.get(event)?.add(handler);
  },
  off: (event: string, handler: Handler) => handlers.get(event)?.delete(handler),
};
vi.mock('@/socket/socketContext', () => ({ useOptionalSocket: () => fakeSocket }));

/** A change saved by another person on this board, as the server sends it. */
const remote = (payload: Record<string, unknown>) =>
  act(() => {
    handlers
      .get(SocketEvents.REFERENCE_BOARD_CHANGE.toString())
      ?.forEach(handler => handler({ project_id: 'p1', sender_socket_id: 'socket-other', ...payload } as never));
  });

const mockedGet = vi.mocked(api.get);
const mockedUpdate = vi.mocked(api.updateItems);
const mockedDelete = vi.mocked(api.deleteItems);
const mockedCreate = vi.mocked(api.createItems);

// The test board has no size, so the view is 1:1 at (0, 0): screen points are board points.
const note: IReferenceItem = { id: 'n1', type: 'note', x: 100, y: 100, width: 200, height: 100, z_index: 1, data: { text: 'Facade ref', font_size: 16 } };
const other: IReferenceItem = { id: 'n2', type: 'note', x: 600, y: 100, width: 200, height: 100, z_index: 2, data: { text: 'Lobby ref', font_size: 16 } };
const remoteImage: IReferenceItem = {
  id: 'img-9',
  type: 'image',
  x: 90000,
  y: 90000,
  width: 300,
  height: 200,
  z_index: 5,
  data: { image_id: 'file-9' },
  created_by: 'u2',
  created_by_name: 'Mona',
  created_by_avatar: null,
};

const at = (clientX: number, clientY: number) => ({ bubbles: true, clientX, clientY, button: 0, buttons: 1, pointerId: 1 });
const itemElement = (id: string) => document.querySelector(`[data-item-id="${id}"]`) as HTMLElement | null;
const savedPatch = (id: string): IReferenceItemPatch | undefined =>
  mockedUpdate.mock.calls
    .flatMap(([, patches]) => patches)
    .filter(patch => patch.id === id)
    .reduce<IReferenceItemPatch | undefined>((merged, patch) => ({ ...merged, ...patch }), undefined);

const loadBoard = async () => {
  mockedGet.mockResolvedValue({ done: true, body: { items: [note, other], comments: [] } } as never);
  render(<ProjectViewReference />);
  await screen.findByText('Facade ref');
  const board = screen.getByRole('application', { name: 'Project reference board' });
  board.focus();
  return board;
};

describe('ProjectViewReference live sync', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    handlers.clear();
    localStorage.clear();
    mockedCreate.mockResolvedValue({ done: true, body: [] } as never);
    mockedUpdate.mockResolvedValue({ done: true, body: { updated: 1 } } as never);
    mockedDelete.mockResolvedValue({ done: true, body: { deleted: 1 } } as never);
    vi.mocked(api.getImage).mockRejectedValue(new Error('not loaded in tests'));
    Element.prototype.setPointerCapture = vi.fn();
    Element.prototype.releasePointerCapture = vi.fn();
    Element.prototype.hasPointerCapture = vi.fn(() => false);
    if (!window.PointerEvent) {
      class PointerEventPolyfill extends MouseEvent {
        readonly pointerId: number;
        readonly pointerType: string;
        constructor(type: string, init: PointerEventInit = {}) {
          super(type, init);
          this.pointerId = init.pointerId ?? 0;
          this.pointerType = init.pointerType ?? '';
        }
      }
      window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent;
    }
  });

  it('shows an image another person uploaded without a reload, far off screen, and does not move the view', async () => {
    await loadBoard();
    const content = itemElement('n1')?.parentElement?.closest('div[style*="transform"]') as HTMLElement;
    const viewBefore = content.style.transform;

    remote({ type: 'items_created', items: [remoteImage] });

    expect(itemElement('img-9')).not.toBeNull();
    // The picture itself is loaded by the board's usual lazy image loader once it is near the view.
    // No jump to the new item, nothing selected, nothing written, no second fetch of the board.
    expect(content.style.transform).toBe(viewBefore);
    expect(mockedGet).toHaveBeenCalledTimes(1);
    expect(mockedCreate).not.toHaveBeenCalled();
  });

  it('removes an item another person deleted, also from the selection', async () => {
    const board = await loadBoard();
    fireEvent.pointerDown(itemElement('n1') as HTMLElement, at(150, 150));
    fireEvent.pointerUp(board, at(150, 150));
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy();

    remote({ type: 'items_deleted', ids: ['n1'] });

    expect(itemElement('n1')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    expect(mockedDelete).not.toHaveBeenCalled();
  });

  it('holds a remote update to the item being dragged until the drag ends, then saves the drag on top', async () => {
    const board = await loadBoard();
    fireEvent.pointerDown(itemElement('n1') as HTMLElement, at(150, 150));
    fireEvent.pointerMove(board, at(250, 150));
    expect(itemElement('n1')?.style.left).toBe('200px');

    // Meanwhile somebody else retypes that note and moves it, and moves the other note.
    remote({
      type: 'items_updated',
      items: [
        { ...note, x: 900, y: 900, data: { text: 'Retyped by Mona', font_size: 16 } },
        { ...other, x: 650 },
      ],
    });

    // The dragged note stays under the pointer with its text; the other one moved at once.
    expect(itemElement('n1')?.style.left).toBe('200px');
    expect(screen.queryByText('Retyped by Mona')).toBeNull();
    expect(itemElement('n2')?.style.left).toBe('650px');

    fireEvent.pointerMove(board, at(300, 150));
    fireEvent.pointerUp(board, at(300, 150));

    // The text of the other person arrives; the position is where this user dropped it.
    expect(await screen.findByText('Retyped by Mona')).toBeTruthy();
    expect(itemElement('n1')?.style.left).toBe('250px');
    await waitFor(() => expect(savedPatch('n1')).toMatchObject({ x: 250, y: 100 }));
    // Only the position was saved: the other person's text is not overwritten.
    expect(savedPatch('n1')?.data).toBeUndefined();
  });

  it('a remote delete of the item being dragged ends the drag cleanly', async () => {
    const board = await loadBoard();
    fireEvent.pointerDown(itemElement('n1') as HTMLElement, at(150, 150));
    fireEvent.pointerMove(board, at(250, 150));

    remote({ type: 'items_deleted', ids: ['n1'] });
    expect(itemElement('n1')).toBeNull();

    // The pointer keeps moving and is released: nothing comes back, nothing is saved.
    fireEvent.pointerMove(board, at(300, 200));
    fireEvent.pointerUp(board, at(300, 200));
    await new Promise(resolve => setTimeout(resolve, 500));

    expect(itemElement('n1')).toBeNull();
    expect(mockedUpdate).not.toHaveBeenCalled();
    expect(mockedCreate).not.toHaveBeenCalled();
    // The other note is still there and can be dragged.
    expect(itemElement('n2')).not.toBeNull();
  });

  it('undo steps only through this user’s own changes and keeps what others did', async () => {
    const board = await loadBoard();
    // Own step: drag the first note 100 px to the right.
    fireEvent.pointerDown(itemElement('n1') as HTMLElement, at(150, 150));
    fireEvent.pointerMove(board, at(250, 150));
    fireEvent.pointerUp(board, at(250, 150));
    expect(itemElement('n1')?.style.left).toBe('200px');

    // Others: an image is added, the second note is deleted.
    remote({ type: 'items_created', items: [remoteImage] });
    remote({ type: 'items_deleted', ids: ['n2'] });

    fireEvent.keyDown(board, { key: 'z', code: 'KeyZ', ctrlKey: true });

    // The own move is undone; the image stays and the deleted note stays away.
    expect(itemElement('n1')?.style.left).toBe('100px');
    expect(itemElement('img-9')).not.toBeNull();
    expect(itemElement('n2')).toBeNull();
    expect(mockedDelete).not.toHaveBeenCalled();
    expect(mockedCreate).not.toHaveBeenCalled();
    // Nothing else to undo: the remote changes were no steps.
    expect((screen.getByRole('button', { name: 'Undo (Ctrl+Z)' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
