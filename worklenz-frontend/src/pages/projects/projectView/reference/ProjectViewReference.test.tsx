import { render, screen, waitFor } from '@testing-library/react';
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

  it('offers a retry when the board cannot be loaded', async () => {
    mockedGet.mockRejectedValue(new Error('network'));

    render(<ProjectViewReference />);

    await waitFor(() => expect(screen.getByText('Retry')).toBeTruthy());
  });
});
