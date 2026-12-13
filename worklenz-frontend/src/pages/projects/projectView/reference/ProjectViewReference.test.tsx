import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import ProjectViewReference from './ProjectViewReference';
import api from '@/api/projects/project-reference-board.api.service';

const state = {
  projectReducer: {
    projectId: 'p1',
    project: { permissions: { settings: true } },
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
    createComment: vi.fn(),
    updateComment: vi.fn(),
    deleteComment: vi.fn(),
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, string>) =>
      (opts?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => opts?.[name] ?? ''),
  }),
}));

const mockedGet = vi.mocked(api.get);

const comment = {
  id: 'c1',
  parent_id: null,
  x: 10,
  y: 10,
  body: 'Use warmer lighting',
  is_resolved: false,
  created_by: 'u2',
  created_at: '2026-12-08T10:00:00Z',
  updated_at: '2026-12-08T10:00:00Z',
  author_name: 'Omar',
  author_avatar: null,
};

describe('ProjectViewReference', () => {
  beforeEach(() => {
    mockedGet.mockReset();
  });

  it('shows the empty board with its tools', async () => {
    mockedGet.mockResolvedValue({ done: true, body: { items: [], comments: [] } });

    render(<ProjectViewReference />);

    expect(await screen.findByText('This project’s reference board is empty')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sticky note' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add images' })).toBeTruthy();
    expect(mockedGet).toHaveBeenCalledWith('p1');
  });

  it('renders the project’s items and open comment pins', async () => {
    mockedGet.mockResolvedValue({
      done: true,
      body: {
        items: [
          { id: 'i1', type: 'note', x: 0, y: 0, width: 100, height: 100, z_index: 1, data: { text: 'Facade ref' } },
        ],
        comments: [comment, { ...comment, id: 'c2', is_resolved: true }],
      },
    });

    render(<ProjectViewReference />);

    expect(await screen.findByText('Facade ref')).toBeTruthy();
    // Resolved threads are hidden until asked for.
    expect(screen.getAllByRole('button', { name: 'Open comment by Omar' })).toHaveLength(1);
  });

  describe('tool colour', () => {
    const PREFS_KEY = 'worklenz.reference-board.prefs';
    const mockedCreate = vi.mocked(api.createItems);

    beforeEach(() => {
      localStorage.clear();
      mockedCreate.mockReset();
      mockedCreate.mockResolvedValue({ done: true, body: [] } as never);
      mockedGet.mockResolvedValue({ done: true, body: { items: [], comments: [] } });
      // jsdom has neither pointer capture nor pointer events.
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

    const drag = (board: HTMLElement, from: [number, number], to: [number, number]) => {
      const at = ([clientX, clientY]: [number, number]) => ({ clientX, clientY, button: 0, pointerId: 1 });
      fireEvent.pointerDown(board, at(from));
      fireEvent.pointerMove(board, at([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]));
      fireEvent.pointerMove(board, at(to));
      fireEvent.pointerUp(board, at(to));
    };

    it('offers colours only while a pen, line, arrow or text tool is active', async () => {
      render(<ProjectViewReference />);
      await screen.findByText('This project’s reference board is empty');

      expect(screen.queryByRole('group', { name: 'Pen' })).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Pen' }));
      expect(within(screen.getByRole('group', { name: 'Pen' })).getAllByRole('button', { name: /^Color / })).toHaveLength(7);

      fireEvent.click(screen.getByRole('button', { name: 'Text' }));
      expect(screen.getByRole('group', { name: 'Text' })).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: 'Sticky note' }));
      expect(screen.queryByRole('group')).toBeNull();
    });

    it('draws with the colour picked beforehand and remembers it', async () => {
      render(<ProjectViewReference />);
      await screen.findByText('This project’s reference board is empty');

      fireEvent.click(screen.getByRole('button', { name: 'Pen' }));
      const red = screen.getByRole('button', { name: 'Color #e53935' });
      expect(red.getAttribute('aria-pressed')).toBe('false');
      fireEvent.click(red);
      expect(red.getAttribute('aria-pressed')).toBe('true');
      expect(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}').strokeColor).toBe('#e53935');

      drag(screen.getByRole('application'), [100, 100], [200, 160]);

      await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
      const [, [stroke]] = mockedCreate.mock.calls[0];
      expect(stroke.type).toBe('draw');
      expect(stroke.data.stroke).toBe('#e53935');
    });

    it('keeps the default colour until one is picked, and again after unpicking it', async () => {
      render(<ProjectViewReference />);
      await screen.findByText('This project’s reference board is empty');

      fireEvent.click(screen.getByRole('button', { name: 'Pen' }));
      drag(screen.getByRole('application'), [100, 100], [200, 160]);
      await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
      expect(mockedCreate.mock.calls[0][1][0].data.stroke).toBeUndefined();

      const blue = screen.getByRole('button', { name: 'Color #1e88e5' });
      fireEvent.click(blue);
      fireEvent.click(blue);
      expect(blue.getAttribute('aria-pressed')).toBe('false');

      drag(screen.getByRole('application'), [300, 100], [400, 160]);
      await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(2));
      expect(mockedCreate.mock.calls[1][1][0].data.stroke).toBeUndefined();
    });

    it('gives lines and arrows the pen colour, and text its own', async () => {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ strokeColor: '#43a047', textColor: '#8e24aa' }));
      render(<ProjectViewReference />);
      await screen.findByText('This project’s reference board is empty');

      fireEvent.click(screen.getByRole('button', { name: 'Arrow' }));
      expect(screen.getByRole('button', { name: 'Color #43a047' }).getAttribute('aria-pressed')).toBe('true');
      drag(screen.getByRole('application'), [100, 100], [220, 100]);
      await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
      const arrow = mockedCreate.mock.calls[0][1][0];
      expect(arrow.type).toBe('line');
      expect(arrow.data.arrow).toBe(true);
      expect(arrow.data.stroke).toBe('#43a047');

      fireEvent.click(screen.getByRole('button', { name: 'Text' }));
      expect(screen.getByRole('button', { name: 'Color #8e24aa' }).getAttribute('aria-pressed')).toBe('true');
      drag(screen.getByRole('application'), [100, 300], [320, 360]);
      await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(2));
      const text = mockedCreate.mock.calls[1][1][0];
      expect(text.type).toBe('text');
      expect(text.data.color).toBe('#8e24aa');
    });

    it('ignores a remembered colour that is not in the palette', async () => {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ strokeColor: 'url(javascript:alert(1))' }));
      render(<ProjectViewReference />);
      await screen.findByText('This project’s reference board is empty');

      fireEvent.click(screen.getByRole('button', { name: 'Pen' }));
      const pressed = within(screen.getByRole('group', { name: 'Pen' }))
        .getAllByRole('button', { name: /^Color / })
        .filter(button => button.getAttribute('aria-pressed') === 'true');
      expect(pressed).toHaveLength(0);
    });
  });

  describe('comments on an item', () => {
    const mockedUpdateItems = vi.mocked(api.updateItems);
    const mockedUpdateComment = vi.mocked(api.updateComment);
    const note = { id: 'i1', type: 'note', x: 100, y: 100, width: 200, height: 200, z_index: 1, data: { text: 'Facade ref' } };

    beforeEach(() => {
      localStorage.clear();
      mockedUpdateItems.mockReset();
      mockedUpdateItems.mockResolvedValue({ done: true, body: null } as never);
      mockedUpdateComment.mockReset();
      mockedUpdateComment.mockImplementation(
        async (_projectId, id, body) => ({ done: true, body: { ...comment, id, ...body } }) as never
      );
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

    it('moves the comment pin together with the item it sits on, and saves it', async () => {
      mockedGet.mockResolvedValue({
        done: true,
        body: {
          items: [note],
          // One pin on the note, one on the empty board.
          comments: [
            { ...comment, id: 'on-note', x: 150, y: 150 },
            { ...comment, id: 'elsewhere', x: 900, y: 900 },
          ],
        },
      });
      render(<ProjectViewReference />);
      const noteEl = await screen.findByText('Facade ref');
      const board = screen.getByRole('application');

      const at = (clientX: number, clientY: number) => ({ clientX, clientY, button: 0, pointerId: 1 });
      fireEvent.pointerDown(noteEl, at(200, 200));
      fireEvent.pointerMove(board, at(230, 215));
      fireEvent.pointerMove(board, at(260, 230));
      fireEvent.pointerUp(board, at(260, 230));

      await waitFor(() => expect(mockedUpdateItems).toHaveBeenCalledTimes(1), { timeout: 2000 });
      const [, [patch]] = mockedUpdateItems.mock.calls[0];
      const dx = (patch.x as number) - note.x;
      const dy = (patch.y as number) - note.y;
      expect(dx).not.toBe(0);

      await waitFor(() => expect(mockedUpdateComment).toHaveBeenCalledTimes(1), { timeout: 2000 });
      const [, id, body] = mockedUpdateComment.mock.calls[0];
      expect(id).toBe('on-note');
      expect(body).toEqual({ x: 150 + dx, y: 150 + dy });
    });
  });

  describe('keyboard shortcuts on items', () => {
    const mockedCreateItems = vi.mocked(api.createItems);
    const mockedDeleteItems = vi.mocked(api.deleteItems);
    const note = { id: 'i1', type: 'note', x: 100, y: 100, width: 200, height: 200, z_index: 1, data: { text: 'Facade ref' } };
    // What the browser reports on an Arabic layout: the typed letter is Arabic, the physical key is not.
    const arabic = { c: 'ؤ', x: 'ء', v: 'ر', a: 'ش', d: 'ي' };
    const press = (board: HTMLElement, letter: keyof typeof arabic, key: string = arabic[letter]) =>
      fireEvent.keyDown(board, { key, code: `Key${letter.toUpperCase()}`, ctrlKey: true });

    const open = async (items: unknown[] = [note]) => {
      mockedGet.mockResolvedValue({ done: true, body: { items, comments: [] } } as never);
      render(<ProjectViewReference />);
      await screen.findByText('Facade ref');
      const board = screen.getByRole('application', { name: 'Project reference board' });
      board.focus();
      return board;
    };

    beforeEach(() => {
      localStorage.clear();
      mockedCreateItems.mockReset();
      mockedCreateItems.mockResolvedValue({ done: true, body: null } as never);
      mockedDeleteItems.mockReset();
      mockedDeleteItems.mockResolvedValue({ done: true, body: null } as never);
    });

    it('copies and pastes the selected item, also on an Arabic keyboard layout', async () => {
      const board = await open();
      press(board, 'a');
      press(board, 'c');
      press(board, 'v');

      await waitFor(() => expect(mockedCreateItems).toHaveBeenCalledTimes(1));
      const [, created] = mockedCreateItems.mock.calls[0];
      expect(created).toHaveLength(1);
      expect(created[0]).toMatchObject({ type: 'note', data: { text: 'Facade ref' } });
      expect(created[0].id).not.toBe('i1');
      expect(created[0].x).toBeGreaterThan(note.x);
      expect(mockedDeleteItems).not.toHaveBeenCalled();
    });

    it('pastes once when the browser also sends its paste event', async () => {
      const board = await open();
      press(board, 'a', 'a');
      press(board, 'c', 'c');
      press(board, 'v', 'v');
      fireEvent.paste(document, { clipboardData: { files: [], getData: () => '' } });

      await waitFor(() => expect(mockedCreateItems).toHaveBeenCalledTimes(1));
      await new Promise(resolve => setTimeout(resolve, 250));
      expect(mockedCreateItems).toHaveBeenCalledTimes(1);
    });

    it('cuts the selected item and pastes it back', async () => {
      const board = await open();
      press(board, 'a');
      press(board, 'x');

      await waitFor(() => expect(mockedDeleteItems).toHaveBeenCalledWith('p1', ['i1']));
      expect(screen.queryByText('Facade ref')).toBeNull();

      press(board, 'v');
      await waitFor(() => expect(mockedCreateItems).toHaveBeenCalledTimes(1));
      expect(await screen.findByText('Facade ref')).toBeTruthy();
    });

    it('deletes the selected item with the Delete key', async () => {
      const board = await open();
      press(board, 'a');
      fireEvent.keyDown(board, { key: 'Delete', code: 'Delete' });

      await waitFor(() => expect(mockedDeleteItems).toHaveBeenCalledWith('p1', ['i1']));
      expect(screen.queryByText('Facade ref')).toBeNull();
    });

    it('keeps a locked item and says why', async () => {
      const board = await open([{ ...note, data: { ...note.data, locked: true } }]);
      // Select all skips locked items, so click it to select it.
      Element.prototype.setPointerCapture = vi.fn();
      Element.prototype.releasePointerCapture = vi.fn();
      Element.prototype.hasPointerCapture = vi.fn(() => false);
      const el = screen.getByText('Facade ref');
      fireEvent.pointerDown(el, { button: 0, pointerId: 1, clientX: 150, clientY: 150 });
      fireEvent.pointerUp(el, { button: 0, pointerId: 1, clientX: 150, clientY: 150 });
      fireEvent.keyDown(board, { key: 'Delete', code: 'Delete' });

      expect(await screen.findByText('This item is locked. Unlock it first to delete or cut it.')).toBeTruthy();
      expect(mockedDeleteItems).not.toHaveBeenCalled();
      expect(screen.getByText('Facade ref')).toBeTruthy();
    });
  });

  it('offers a retry when the board cannot be loaded', async () => {
    mockedGet.mockRejectedValue(new Error('network'));

    render(<ProjectViewReference />);

    await waitFor(() => expect(screen.getByText('Retry')).toBeTruthy());
  });
});
