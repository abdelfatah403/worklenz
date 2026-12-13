import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import ProjectViewReference from './ProjectViewReference';
import api from '@/api/projects/project-reference-board.api.service';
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

const mockedGet = vi.mocked(api.get);
const mockedCreate = vi.mocked(api.createItems);
const mockedUpdate = vi.mocked(api.updateItems);
const mockedDelete = vi.mocked(api.deleteItems);

// The test board has no size, so the view is 1:1 at (0, 0): screen points are board points.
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
// A level pen stroke from (100, 400) to (300, 400).
const stroke: IReferenceItem = {
  id: 'd1',
  type: 'draw',
  x: 100,
  y: 400,
  width: 200,
  height: 0,
  z_index: 3,
  data: {
    points: [
      [0, 0.5],
      [0.5, 0.5],
      [1, 0.5],
    ],
    stroke_width: 3,
  },
};
const line: IReferenceItem = {
  id: 'l1',
  type: 'line',
  x: 100,
  y: 600,
  width: 200,
  height: 100,
  z_index: 4,
  data: {
    points: [
      [0, 0],
      [1, 1],
    ],
    stroke_width: 2,
  },
};

interface IPointerInit {
  shiftKey?: boolean;
  buttons?: number;
  pointerType?: string;
}
const at = (clientX: number, clientY: number, extra: IPointerInit = {}) => ({
  bubbles: true,
  clientX,
  clientY,
  button: 0,
  buttons: 1,
  pointerId: 1,
  ...extra,
});

const loadBoard = async (items: IReferenceItem[] = [image, note, stroke, line]) => {
  mockedGet.mockResolvedValue({ done: true, body: { items, comments: [] } } as never);
  render(<ProjectViewReference />);
  await screen.findByText('Facade ref');
  const board = screen.getByRole('application', { name: 'Project reference board' });
  board.focus();
  return board;
};

const itemElement = (id: string) => document.querySelector(`[data-item-id="${id}"]`) as HTMLElement;

/** Every patch saved for `id` so far, merged in order. */
const savedPatch = (id: string): IReferenceItemPatch | undefined =>
  mockedUpdate.mock.calls
    .flatMap(([, patches]) => patches)
    .filter(patch => patch.id === id)
    .reduce<IReferenceItemPatch | undefined>(
      (merged, patch) => ({ ...merged, ...patch }),
      undefined
    );

const press = (element: HTMLElement, x: number, y: number) => {
  fireEvent.pointerDown(element, at(x, y));
  fireEvent.pointerUp(element, at(x, y));
};

describe('ProjectViewReference tools', () => {
  beforeEach(() => {
    vi.clearAllMocks();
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

  describe('drawing and creation tools work on top of items (they never pick one up)', () => {
    it('draws with the Pen over an image instead of moving the image', async () => {
      const board = await loadBoard();
      fireEvent.click(screen.getByRole('button', { name: 'Pen' }));
      const picture = itemElement('i1');
      fireEvent.pointerDown(picture, at(450, 180));
      fireEvent.pointerMove(picture, at(500, 200));
      fireEvent.pointerMove(picture, at(550, 230));
      fireEvent.pointerUp(picture, at(550, 230));

      await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
      expect(mockedCreate.mock.calls[0][1][0].type).toBe('draw');
      await act(() => new Promise(resolve => setTimeout(resolve, 500)));
      expect(mockedUpdate).not.toHaveBeenCalled();
      // The Pen stays picked for the next stroke.
      expect(screen.getByRole('button', { name: 'Pen' }).getAttribute('aria-pressed')).toBe('true');
      expect(board.style.cursor).toBe('crosshair');
    });

    it('creates a sticky note on top of an image instead of selecting it', async () => {
      await loadBoard();
      fireEvent.click(screen.getByRole('button', { name: 'Sticky note' }));
      press(itemElement('i1'), 450, 180);
      await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
      expect(mockedCreate.mock.calls[0][1][0]).toMatchObject({ type: 'note', x: 450, y: 180 });
    });

    it('drops the selection and its handles when a drawing tool is picked', async () => {
      await loadBoard();
      press(itemElement('i1'), 450, 180);
      expect(document.querySelectorAll('[data-handle]').length).toBeGreaterThan(0);
      fireEvent.click(screen.getByRole('button', { name: 'Pen' }));
      expect(document.querySelectorAll('[data-handle]')).toHaveLength(0);
    });
  });

  describe('eraser', () => {
    it('is picked with E, removes the pen strokes it touches, and Ctrl+Z brings them back', async () => {
      const board = await loadBoard();
      fireEvent.keyDown(board, { key: 'e', code: 'KeyE' });
      expect(screen.getByRole('button', { name: 'Eraser' }).getAttribute('aria-pressed')).toBe(
        'true'
      );

      fireEvent.pointerMove(board, at(200, 300));
      expect(document.querySelector('[data-eraser-cursor]')).not.toBeNull();

      // Swipe across the stroke, and over the image and the note (left alone).
      fireEvent.pointerDown(board, at(200, 300));
      fireEvent.pointerMove(board, at(200, 500));
      // Hidden while the eraser is still down.
      expect(itemElement('d1')).toBeNull();
      fireEvent.pointerMove(board, at(450, 180));
      fireEvent.pointerUp(board, at(450, 180));

      await waitFor(() => expect(mockedDelete).toHaveBeenCalledWith('p1', ['d1']));
      expect(itemElement('i1')).not.toBeNull();
      expect(itemElement('n1')).not.toBeNull();

      fireEvent.keyDown(board, { key: 'z', code: 'KeyZ', ctrlKey: true });
      await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
      expect(mockedCreate.mock.calls[0][1].map(item => item.id)).toEqual(['d1']);
      expect(itemElement('d1')).not.toBeNull();
    });

    it('does nothing when it touches no stroke', async () => {
      const board = await loadBoard();
      fireEvent.click(screen.getByRole('button', { name: 'Eraser' }));
      fireEvent.pointerDown(board, at(800, 800));
      fireEvent.pointerUp(board, at(820, 820));
      await act(() => new Promise(resolve => setTimeout(resolve, 50)));
      expect(mockedDelete).not.toHaveBeenCalled();
    });
  });

  describe('line width and Shift-straight lines', () => {
    it('draws with the line width picked for the Pen', async () => {
      const board = await loadBoard();
      fireEvent.click(screen.getByRole('button', { name: 'Pen' }));
      fireEvent.click(
        within(screen.getByRole('group', { name: 'Pen' })).getByRole('button', { name: '6 px' })
      );
      fireEvent.pointerDown(board, at(700, 700));
      fireEvent.pointerMove(board, at(760, 740));
      fireEvent.pointerUp(board, at(800, 760));
      await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
      expect(mockedCreate.mock.calls[0][1][0].data.stroke_width).toBe(6);
      expect(
        JSON.parse(localStorage.getItem('worklenz.reference-board.prefs') ?? '{}').penWidth
      ).toBe(6);
    });

    it('holds a new line level while Shift is down', async () => {
      const board = await loadBoard();
      fireEvent.click(screen.getByRole('button', { name: 'Line' }));
      fireEvent.pointerDown(board, at(700, 700));
      fireEvent.pointerMove(board, at(800, 708, { shiftKey: true }));
      fireEvent.pointerUp(board, at(800, 708, { shiftKey: true }));
      await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
      const created = mockedCreate.mock.calls[0][1][0];
      expect(created.height).toBe(0);
      expect(created.width).toBeCloseTo(Math.hypot(100, 8));
      expect(created.data.stroke_width).toBe(2);
    });

    it('moves one end of a selected line, held at 45° steps with Shift', async () => {
      const board = await loadBoard();
      fireEvent.pointerDown(board, at(800, 800));
      fireEvent.pointerUp(board, at(800, 800));
      // Select the line by its stroke (an SVG path inside the item).
      const path = itemElement('l1').querySelector('path') as unknown as HTMLElement;
      press(path, 200, 650);
      const ends = document.querySelectorAll<HTMLElement>('[data-endpoint]');
      expect(ends).toHaveLength(2);
      // Lines get their two ends instead of the four box corners.
      expect(document.querySelectorAll('[data-handle]')).toHaveLength(0);
      fireEvent.pointerDown(ends[1], at(300, 700));
      fireEvent.pointerMove(board, at(400, 610, { shiftKey: true }));
      fireEvent.pointerUp(board, at(400, 610, { shiftKey: true }));
      await waitFor(() => expect(savedPatch('l1')).toBeDefined());
      // From the fixed end (100, 600) the line is held level.
      expect(savedPatch('l1')).toMatchObject({ x: 100, y: 600, height: 0 });
      expect(savedPatch('l1')?.width).toBeCloseTo(Math.hypot(300, 10));
    });
  });

  describe('resize follows the pointer (regression: the size "ran away" from the cursor)', () => {
    it('ends where the pointer last was when the browser cancels the drag, not at the screen corner', async () => {
      const board = await loadBoard();
      press(itemElement('i1'), 450, 180);
      const corner = document.querySelector('[data-handle="se"]') as HTMLElement;
      fireEvent.pointerDown(corner, at(600, 250));
      fireEvent.pointerMove(board, at(650, 280));
      // A native drag (e.g. of a text selection) cancels the pointer; that event says (0, 0).
      fireEvent.pointerCancel(board, at(0, 0));
      await waitFor(() => expect(savedPatch('i1')).toBeDefined(), { timeout: 2000 });
      expect(savedPatch('i1')).toMatchObject({ x: 400, y: 150, width: 250, height: 130 });
      // The drag is over: moving on changes nothing.
      fireEvent.pointerMove(board, at(900, 900));
      expect(itemElement('i1').style.width).toBe('250px');
    });

    it('stops following a pointer whose button was released outside the board', async () => {
      const board = await loadBoard();
      press(itemElement('i1'), 450, 180);
      const corner = document.querySelector('[data-handle="se"]') as HTMLElement;
      fireEvent.pointerDown(corner, at(600, 250, { pointerType: 'mouse' }));
      fireEvent.pointerMove(board, at(640, 270, { pointerType: 'mouse' }));
      // No button held any more: the drag ends at the last position instead of resizing on.
      fireEvent.pointerMove(board, at(900, 900, { pointerType: 'mouse', buttons: 0 }));
      fireEvent.pointerMove(board, at(950, 950, { pointerType: 'mouse', buttons: 0 }));
      await waitFor(() => expect(savedPatch('i1')).toBeDefined(), { timeout: 2000 });
      expect(savedPatch('i1')).toMatchObject({ width: 240, height: 120 });
      expect(itemElement('i1').style.width).toBe('240px');
    });

    it('keeps the browser from starting a native drag on the board', async () => {
      const board = await loadBoard();
      expect(fireEvent.dragStart(itemElement('i1'))).toBe(false);
      expect(fireEvent.dragStart(board)).toBe(false);
    });
  });

  describe('text and shape style controls', () => {
    it('aligns text, sets the fill opacity and the border of a note', async () => {
      await loadBoard();
      press(screen.getByText('Facade ref'), 150, 150);

      fireEvent.click(screen.getByRole('button', { name: 'Align right' }));
      await waitFor(() => expect(savedPatch('n1')?.data?.align).toBe('right'), { timeout: 2000 });
      expect(screen.getByRole('button', { name: 'Align right' }).getAttribute('aria-pressed')).toBe(
        'true'
      );

      fireEvent.click(screen.getByRole('button', { name: 'Fill opacity' }));
      fireEvent.click(await screen.findByRole('button', { name: '40%' }));
      await waitFor(() => expect(savedPatch('n1')?.data?.fill_opacity).toBe(0.4), {
        timeout: 2000,
      });
      expect(itemElement('n1').style.background).toContain('rgba(255, 245, 157, 0.4)');

      fireEvent.click(screen.getByRole('button', { name: 'Border' }));
      fireEvent.click(await screen.findByText('Dashed'));
      await waitFor(() => expect(savedPatch('n1')?.data?.border_style).toBe('dashed'), {
        timeout: 2000,
      });
      expect(savedPatch('n1')?.data?.stroke_width).toBe(2);
      fireEvent.click(screen.getByRole('button', { name: 'Border color #e53935' }));
      await waitFor(() => expect(savedPatch('n1')?.data?.stroke).toBe('#e53935'), {
        timeout: 2000,
      });
      fireEvent.click(screen.getByRole('button', { name: '4 px' }));
      await waitFor(() => expect(savedPatch('n1')?.data?.stroke_width).toBe(4), { timeout: 2000 });
      expect(itemElement('n1').style.border).toBe('4px dashed rgb(229, 57, 53)');
      // The text and the other settings are kept.
      expect(savedPatch('n1')?.data).toMatchObject({
        text: 'Facade ref',
        align: 'right',
        fill_opacity: 0.4,
      });
    });

    it('changes the width of a selected pen stroke', async () => {
      await loadBoard();
      const path = itemElement('d1').querySelector('path') as unknown as HTMLElement;
      press(path, 200, 400);
      fireEvent.click(screen.getByRole('button', { name: 'Line width' }));
      fireEvent.click(await screen.findByRole('button', { name: '10 px' }));
      await waitFor(() => expect(savedPatch('d1')?.data?.stroke_width).toBe(10), { timeout: 2000 });
    });

    it('draws a board saved before these settings exactly as before', async () => {
      await loadBoard();
      const shown = itemElement('n1');
      expect(shown.style.background).toBe('rgb(255, 245, 157)');
      expect(shown.style.border).toBe('');
      expect(screen.getByText('Facade ref').style.textAlign).toBe('center');
    });
  });
});
