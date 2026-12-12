import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ILocalSession } from '@/types/auth/local-session.types';

const { mockSession, exitViewAs, recoverFromEndedViewAs } = vi.hoisted(() => ({
  mockSession: { current: null as ILocalSession | null },
  exitViewAs: vi.fn(),
  recoverFromEndedViewAs: vi.fn(),
}));

vi.mock('@/utils/session-helper', () => ({
  getUserSession: () => mockSession.current,
}));

vi.mock('@/utils/view-as', async () => {
  const actual = await vi.importActual<typeof import('@/utils/view-as')>('@/utils/view-as');
  return { ...actual, exitViewAs, recoverFromEndedViewAs };
});

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      const template = (options?.defaultValue as string | undefined) ?? key;
      return template.replace(/{{(\w+)}}/g, (_, name: string) => String(options?.[name] ?? ''));
    },
  }),
}));

import { ViewAsBoundary } from './ViewAsBoundary';
import { isPathAvailableInViewAs, VIEW_AS_EVENTS } from '@/utils/view-as';

const PROJECT = '/worklenz/projects/0a1b2c3d-1111-4222-8333-444455556666';

const viewingAs = () => {
  mockSession.current = {
    id: 'target',
    name: 'Member Max',
    view_as: {
      active: true,
      actor_user_id: 'admin',
      actor_name: 'Admin Ann',
      target_team_member_id: 'tm',
      target_user_id: 'target',
      target_name: 'Member Max',
      started_at: '2026-12-12T10:00:00.000Z',
    },
  } as ILocalSession;
};

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <ViewAsBoundary>
        <div>page-content</div>
      </ViewAsBoundary>
    </MemoryRouter>
  );

describe('View as banner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSession.current = null;
    exitViewAs.mockResolvedValue(undefined);
  });

  it('renders nothing extra outside View as', () => {
    mockSession.current = { id: 'admin', name: 'Admin Ann' } as ILocalSession;
    renderAt('/worklenz/admin-center/users');
    expect(screen.getByText('page-content')).toBeInTheDocument();
    expect(screen.queryByTestId('view-as-banner')).not.toBeInTheDocument();
  });

  it('shows the sticky read-only banner with the member name and an Exit button', () => {
    viewingAs();
    renderAt(`${PROJECT}?tab=board`);
    const banner = screen.getByTestId('view-as-banner');
    expect(banner).toHaveAttribute('role', 'status');
    expect(banner).toHaveStyle({ position: 'sticky' });
    expect(screen.getByText('Viewing as Member Max — read only')).toBeInTheDocument();
    expect(screen.getByText('page-content')).toBeInTheDocument();
  });

  it('exits View as from the banner', async () => {
    viewingAs();
    renderAt('/worklenz/home/overview');
    fireEvent.click(screen.getByRole('button', { name: /Exit/ }));
    await waitFor(() => expect(exitViewAs).toHaveBeenCalledTimes(1));
  });

  it('shows a polite notice on pages View as does not cover', () => {
    viewingAs();
    renderAt('/worklenz/settings/profile');
    expect(screen.getByText('Not available in View as')).toBeInTheDocument();
    expect(screen.queryByText('page-content')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Exit View as/ })).toBeInTheDocument();
  });

  it('offers the task list on a project tab that is not covered', () => {
    viewingAs();
    renderAt(`${PROJECT}?tab=project-insights-member-overview`);
    expect(screen.getByText('Open the task list')).toBeInTheDocument();
  });

  it('goes back to the admin view when the server ends View as', () => {
    viewingAs();
    renderAt('/worklenz/home/overview');
    act(() => {
      window.dispatchEvent(new CustomEvent(VIEW_AS_EVENTS.ENDED));
    });
    expect(recoverFromEndedViewAs).toHaveBeenCalled();
  });
});

describe('pages covered by View as', () => {
  it.each([
    ['/worklenz/home', ''],
    ['/worklenz/home/overview', ''],
    ['/worklenz/projects/all-projects', ''],
    [PROJECT, ''],
    [PROJECT, '?tab=tasks-list&task=abc'],
    [PROJECT, '?tab=board'],
  ])('%s%s is covered', (path, search) => {
    expect(isPathAvailableInViewAs(path, search)).toBe(true);
  });

  it.each([
    ['/worklenz/admin-center/access-overview', ''],
    ['/worklenz/settings/profile', ''],
    ['/worklenz/reporting/overview', ''],
    [PROJECT, '?tab=finance'],
    [PROJECT, '?tab=files'],
  ])('%s%s is not covered', (path, search) => {
    expect(isPathAvailableInViewAs(path, search)).toBe(false);
  });
});
