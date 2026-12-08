import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { trashApiService } from '@/api/trash/trash.api.service';
import { ITrashItem } from '@/types/trash/trash.types';

import { TrashPage } from './trash-page';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    // Mirrors i18next: falls back to defaultValue and fills in {{placeholders}}.
    t: (key: string, options?: Record<string, unknown>) =>
      String(options?.defaultValue ?? key).replace(/{{(\w+)}}/g, (_m, name: string) =>
        String(options?.[name] ?? '')
      ),
  }),
}));
vi.mock('@/hooks/useDoumentTItle', () => ({ useDocumentTitle: vi.fn() }));
vi.mock('@/utils/calculate-time-gap', () => ({ calculateTimeGap: () => 'just now' }));
vi.mock('@/utils/errorLogger', () => ({ default: { error: vi.fn() } }));
vi.mock('@/api/trash/trash.api.service', () => ({
  trashApiService: {
    getTrash: vi.fn(),
    restore: vi.fn(),
    deletePermanently: vi.fn(),
    empty: vi.fn(),
  },
}));

const mockedApi = vi.mocked(trashApiService);

const item = (overrides: Partial<ITrashItem> = {}): ITrashItem => ({
  type: 'task',
  id: 'task-1',
  name: 'Write release notes',
  color_code: '#1890ff',
  project_id: 'project-1',
  project_name: 'Website',
  size: null,
  deleted_at: new Date().toISOString(),
  deleted_by: 'user-1',
  deleted_by_name: 'Sara',
  purge_at: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString(),
  ...overrides,
});

const listResponse = (data: ITrashItem[]) => ({
  done: true,
  body: { total: data.length, page: 1, size: 20, retention_days: 30, data },
});

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: true,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      onchange: null,
      dispatchEvent: vi.fn(),
    }),
  });
});

afterEach(() => cleanup());

it('lists what is in the trash and asks only for the first page', async () => {
  mockedApi.getTrash.mockResolvedValue(listResponse([item()]));

  render(<TrashPage />);

  expect(await screen.findByText('Write release notes')).toBeTruthy();
  expect(mockedApi.getTrash).toHaveBeenCalledWith(
    expect.objectContaining({ type: null, page: 1, size: 20 })
  );
});

it('shows an empty state, and disables "Empty trash", when nothing was deleted', async () => {
  mockedApi.getTrash.mockResolvedValue(listResponse([]));

  render(<TrashPage />);

  expect(await screen.findByText(/The trash is empty/)).toBeTruthy();
  expect((screen.getByRole('button', { name: /Empty trash/ }) as HTMLButtonElement).disabled).toBe(
    true
  );
});

it('offers a retry when the trash cannot be loaded', async () => {
  mockedApi.getTrash.mockRejectedValueOnce(new Error('network'));
  mockedApi.getTrash.mockResolvedValueOnce(listResponse([item()]));

  render(<TrashPage />);

  fireEvent.click(await screen.findByRole('button', { name: /Retry/ }));

  expect(await screen.findByText('Write release notes')).toBeTruthy();
  expect(mockedApi.getTrash).toHaveBeenCalledTimes(2);
});

it('restores an item and reloads the list', async () => {
  mockedApi.getTrash
    .mockResolvedValueOnce(listResponse([item()]))
    .mockResolvedValueOnce(listResponse([]));
  mockedApi.restore.mockResolvedValue({ done: true, body: { type: 'task', id: 'task-1' } });

  render(<TrashPage />);

  fireEvent.click(await screen.findByRole('button', { name: 'Restore Write release notes' }));

  await waitFor(() => expect(mockedApi.restore).toHaveBeenCalledWith('task', 'task-1'));
  await waitFor(() => expect(mockedApi.getTrash).toHaveBeenCalledTimes(2));
});

it('asks for confirmation before deleting an item permanently', async () => {
  mockedApi.getTrash.mockResolvedValue(listResponse([item()]));
  mockedApi.deletePermanently.mockResolvedValue({ done: true, body: { type: 'task', id: 'task-1' } });

  render(<TrashPage />);

  fireEvent.click(await screen.findByRole('button', { name: 'Delete Write release notes permanently' }));

  // Nothing is deleted until the confirmation is accepted.
  expect(mockedApi.deletePermanently).not.toHaveBeenCalled();
  const confirm = await screen.findAllByRole('button', { name: /Delete permanently/ });
  fireEvent.click(confirm[confirm.length - 1]);

  await waitFor(() => expect(mockedApi.deletePermanently).toHaveBeenCalledWith('task', 'task-1'));
});
