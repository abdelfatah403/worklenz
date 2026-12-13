import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import ProjectViewReference from './ProjectViewReference';
import api from '@/api/projects/project-reference-board.api.service';
import { IReferenceItem, IReferenceItemPatch, IReferenceLayout } from '@/types/project/reference-board.types';

const state = {
  projectReducer: { projectId: 'p1', project: { name: 'Tower', permissions: { settings: true } }, refreshTimestamp: null },
};

vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (s: typeof state) => unknown) => selector(state),
}));
vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({ getCurrentSession: () => ({ id: 'u1', name: 'Mona' }) }),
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
    listTemplates: vi.fn(),
    saveTemplate: vi.fn(),
    insertTemplate: vi.fn(),
    updateTemplate: vi.fn(),
    deleteTemplate: vi.fn(),
    getTemplateThumbnailUrl: () => 'thumb.png',
  },
}));
// jsdom decodes no pictures: every file is a 400x200 picture, sent as it is.
vi.mock('./board-utils', async importOriginal => ({
  ...(await importOriginal<typeof import('./board-utils')>()),
  prepareImage: vi.fn(async (blob: Blob) => ({ blob, width: 400, height: 200 })),
}));
vi.mock('./board-export', async importOriginal => ({
  ...(await importOriginal<typeof import('./board-export')>()),
  renderBoardToPng: vi.fn(async () => new Blob(['png'], { type: 'image/png' })),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, string>) =>
      (opts?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(opts?.[name] ?? '')),
    i18n: { language: 'en' },
  }),
}));

// Dialogs and popovers of the component library are slow in jsdom.
vi.setConfig({ testTimeout: 20000 });

const mockedGet = vi.mocked(api.get);
const mockedCreate = vi.mocked(api.createItems);
const mockedUpdate = vi.mocked(api.updateItems);
const mockedDelete = vi.mocked(api.deleteItems);
const mockedUpload = vi.mocked(api.uploadImage);

const grid = (slots: IReferenceLayout['slots']): IReferenceLayout => ({ preset: 'grid', cols: [1, 1], rows: [1, 1], slots, gap: 0, padding: 0, radius: 0 });
// The test board has no size, so the view is 1:1 at (0, 0): screen points are board points.
const layoutItem = (slots: IReferenceLayout['slots'] = [{}, {}, {}, {}]): IReferenceItem => ({
  id: 'layout-1',
  type: 'layout',
  x: 100,
  y: 100,
  width: 400,
  height: 200,
  z_index: 1,
  data: { layout: grid(slots) },
});
const boardImage: IReferenceItem = { id: 'img-1', type: 'image', x: 700, y: 100, width: 200, height: 100, z_index: 2, data: { image_id: 'file-old' } };
const note: IReferenceItem = { id: 'n1', type: 'note', x: 100, y: 500, width: 200, height: 100, z_index: 3, data: { text: 'Facade ref', font_size: 16 } };

const at = (clientX: number, clientY: number) => ({ bubbles: true, clientX, clientY, button: 0, buttons: 1, pointerId: 1 });
const itemElement = (id: string) => document.querySelector(`[data-item-id="${id}"]`) as HTMLElement | null;
const slotElement = (index: number) => document.querySelector(`[data-item-id="layout-1"] [data-layout-slot="${index}"]`) as HTMLElement;
const file = (name: string) => new File([name], name, { type: 'image/png' });
const lastLayout = (id = 'layout-1'): IReferenceLayout | undefined =>
  mockedUpdate.mock.calls
    .flatMap(([, patches]) => patches as IReferenceItemPatch[])
    .filter(patch => patch.id === id && patch.data?.layout)
    .pop()?.data?.layout;
const slotImages = (layout: IReferenceLayout | undefined) => layout?.slots.map(slot => slot.image_id ?? null);

const loadBoard = async (items: IReferenceItem[]) => {
  mockedGet.mockResolvedValue({ done: true, body: { items: [...items, note], comments: [] } } as never);
  render(<ProjectViewReference />);
  await screen.findByText('Facade ref');
  const board = screen.getByRole('application', { name: 'Project reference board' });
  board.focus();
  return board;
};

describe('ProjectViewReference image layouts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    let uploads = 0;
    mockedUpload.mockImplementation(async () => ({ done: true, body: { id: `file-${(uploads += 1)}` } }) as never);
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

  it('the Layout tool opens a picker; choosing a layout places an empty layout item', async () => {
    await loadBoard([]);
    fireEvent.click(screen.getByRole('button', { name: 'Image layout (G)' }));
    // Equal grids, mixed layouts and the rows x columns picker are offered.
    expect(await screen.findByRole('button', { name: '2 × 3 grid' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '1 large + 2 small' })).toBeTruthy();
    expect(screen.getByRole('gridcell', { name: '5 × 7 grid' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Large on top + 3 below' }));

    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
    const [, created] = mockedCreate.mock.calls[0];
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ type: 'layout', data: { layout: { preset: 'hero-top-3', slots: [{}, {}, {}, {}] } } });
    // Four empty slots with a "+" each.
    expect(screen.getAllByRole('button', { name: 'Add an image to this slot' })).toHaveLength(4);
  });

  it('several files chosen for a slot fill the next empty slots in order; extras land next to the layout', async () => {
    await loadBoard([layoutItem([{}, { image_id: 'kept' }, {}, {}])]);
    // The "+" of the third slot.
    fireEvent.click(slotElement(2).querySelector('[data-slot-add]') as HTMLElement);
    const input = document.querySelector('[data-slot-input]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file('a.png'), file('b.png'), file('c.png'), file('d.png')] } });

    await waitFor(() => expect(lastLayout()).toBeDefined());
    // From the third slot on, then round to the first; the filled slot is left alone.
    expect(slotImages(lastLayout())).toEqual(['file-3', 'kept', 'file-1', 'file-2']);
    expect(lastLayout()?.slots[2]).toMatchObject({ w: 400, h: 200, by: 'u1', by_name: 'Mona' });
    // The fourth picture found no slot: it becomes an ordinary image to the right of the layout.
    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
    const [, extras] = mockedCreate.mock.calls[0];
    expect(extras).toHaveLength(1);
    expect(extras[0]).toMatchObject({ type: 'image', data: { image_id: 'file-4' } });
    expect(extras[0].x).toBeGreaterThanOrEqual(500);
    // One undo step takes the whole fill back.
    fireEvent.keyDown(screen.getByRole('application'), { key: 'z', code: 'KeyZ', ctrlKey: true });
    await waitFor(() => expect(slotImages(lastLayout())).toEqual([null, 'kept', null, null]));
    expect(mockedDelete).toHaveBeenCalledWith('p1', [extras[0].id]);
  });

  it('files dropped on a slot go into the layout, not onto the board', async () => {
    const board = await loadBoard([layoutItem()]);
    fireEvent.drop(slotElement(3), { dataTransfer: { files: [file('a.png')] }, clientX: 400, clientY: 250 });
    await waitFor(() => expect(slotImages(lastLayout())).toEqual([null, null, null, 'file-1']));
    expect(mockedCreate).not.toHaveBeenCalled();
    expect(board).toBeTruthy();
  });

  it('a board image dragged onto a slot moves into it', async () => {
    const board = await loadBoard([layoutItem(), boardImage]);
    fireEvent.pointerDown(itemElement('img-1') as HTMLElement, at(800, 150));
    // Over the second slot (top right: x 300-500, y 100-200).
    fireEvent.pointerMove(board, at(400, 150));
    fireEvent.pointerUp(board, at(400, 150));

    await waitFor(() => expect(slotImages(lastLayout())).toEqual([null, 'file-old', null, null]));
    expect(itemElement('img-1')).toBeNull();
    await waitFor(() => expect(mockedDelete).toHaveBeenCalledWith('p1', ['img-1']));
    // Undo puts the image back on the board and empties the slot.
    fireEvent.keyDown(board, { key: 'z', code: 'KeyZ', ctrlKey: true });
    await waitFor(() => expect(itemElement('img-1')).not.toBeNull());
    await waitFor(() => expect(slotImages(lastLayout())).toEqual([null, null, null, null]));
  });

  it('slot actions: fit, take out and remove; layout actions: change layout keeps every picture', async () => {
    const board = await loadBoard([layoutItem([{ image_id: 'a', w: 400, h: 200 }, { image_id: 'b' }, { image_id: 'c' }, { image_id: 'd' }])]);
    // A click on the first slot selects the layout and picks the slot.
    fireEvent.pointerDown(slotElement(0), at(150, 120));
    fireEvent.pointerUp(board, at(150, 120));

    fireEvent.click(await screen.findByRole('button', { name: 'Show the whole image' }));
    await waitFor(() => expect(lastLayout()?.slots[0].fit).toBe('contain'));

    fireEvent.click(screen.getByRole('button', { name: 'Take the image out onto the board' }));
    await waitFor(() => expect(slotImages(lastLayout())).toEqual([null, 'b', 'c', 'd']));
    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
    expect(mockedCreate.mock.calls[0][1][0]).toMatchObject({ type: 'image', data: { image_id: 'a' } });

    // Change to "1 large + 2 small" (3 slots): b, c stay in order... and d comes out, not lost.
    fireEvent.click(screen.getByRole('button', { name: 'Change layout' }));
    fireEvent.click(await screen.findByRole('button', { name: '1 large + 2 small' }));
    await waitFor(() => expect(lastLayout()?.preset).toBe('big-left-2'));
    expect(slotImages(lastLayout())).toEqual(['b', 'c', 'd']);

    fireEvent.click(screen.getByRole('button', { name: 'Change layout' }));
    fireEvent.click((await screen.findAllByRole('button', { name: '1 × 2 grid' }))[0]);
    await waitFor(() => expect(slotImages(lastLayout())).toEqual(['b', 'c']));
    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(2));
    expect(mockedCreate.mock.calls[1][1][0]).toMatchObject({ type: 'image', data: { image_id: 'd' } });
  });

  it('dragging a divider changes the proportions of the two tracks next to it', async () => {
    const board = await loadBoard([layoutItem()]);
    fireEvent.pointerDown(slotElement(0), at(150, 120));
    fireEvent.pointerUp(board, at(150, 120));
    const divider = document.querySelector('[data-layout-divider="col:0"]') as HTMLElement;
    expect(divider).not.toBeNull();
    fireEvent.pointerDown(divider, at(300, 200));
    fireEvent.pointerMove(board, at(350, 200));
    fireEvent.pointerUp(board, at(350, 200));
    // 50 of 400 board units: the first column grows from 1 to 1.25, the second shrinks to 0.75.
    await waitFor(() => expect(lastLayout()?.cols).toEqual([1.25, 0.75]));
    expect(lastLayout()?.rows).toEqual([1, 1]);
  });

  it('saves the selection as a team template and adds a team template to the board', async () => {
    vi.mocked(api.saveTemplate).mockResolvedValue({ done: true, body: { id: 't1' } } as never);
    vi.mocked(api.listTemplates).mockResolvedValue({
      done: true,
      body: [{ id: 't1', name: 'Lobby set', description: null, item_count: 2, has_media: true, has_thumbnail: false, created_by: 'u2', created_by_name: 'Kareem', created_by_avatar: null, created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z', can_manage: false }],
    } as never);
    vi.mocked(api.insertTemplate).mockResolvedValue({
      done: true,
      body: { items: [{ id: 'x', type: 'image', x: 0, y: 0, width: 100, height: 50, z_index: 0, data: { image_id: 'copy-1' } }] },
    } as never);
    const board = await loadBoard([layoutItem([{ image_id: 'a' }, {}, {}, {}]), boardImage]);
    fireEvent.pointerDown(itemElement('img-1') as HTMLElement, at(800, 150));
    fireEvent.pointerUp(board, at(800, 150));

    fireEvent.click(screen.getByRole('button', { name: 'Board menu' }));
    fireEvent.mouseEnter(await screen.findByText('Board'));
    fireEvent.click(await screen.findByText('Save as template'));
    const name = await screen.findByLabelText('Name');
    fireEvent.change(name, { target: { value: 'Lobby set' } });
    // With something selected, "selected items only" is the default; images are included by default.
    fireEvent.click(screen.getByRole('button', { name: 'Save template' }));

    await waitFor(() => expect(api.saveTemplate).toHaveBeenCalledTimes(1));
    const [projectId, body] = vi.mocked(api.saveTemplate).mock.calls[0];
    expect(projectId).toBe('p1');
    expect(body).toMatchObject({ name: 'Lobby set', include_images: true });
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({ type: 'image', x: 0, y: 0, data: { image_id: 'file-old' } });

    // "Add template" lists the built-in one and the team's; adding one creates its items here.
    fireEvent.click(screen.getByRole('button', { name: /Add template/ }));
    expect(await screen.findByText('Standard sections')).toBeTruthy();
    expect(await screen.findByText('Lobby set')).toBeTruthy();
    // Not the author, not a manager: no rename or delete.
    expect(screen.queryByRole('button', { name: 'Delete template' })).toBeNull();
    const cards = document.querySelector('[data-template-id="t1"]') as HTMLElement;
    await act(async () => {
      fireEvent.click(cards.querySelector('button') as HTMLElement);
    });
    await waitFor(() => expect(api.insertTemplate).toHaveBeenCalledWith('p1', 't1'));
    await waitFor(() => expect(mockedCreate).toHaveBeenCalledTimes(1));
    const [, added] = mockedCreate.mock.calls[0];
    expect(added[0]).toMatchObject({ type: 'image', data: { image_id: 'copy-1' } });
    expect(added[0].id).not.toBe('x');
    // Undoable like any other change.
    fireEvent.keyDown(board, { key: 'z', code: 'KeyZ', ctrlKey: true });
    await waitFor(() => expect(mockedDelete).toHaveBeenCalledWith('p1', [added[0].id]));
  });
});
