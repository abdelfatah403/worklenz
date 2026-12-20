import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  navigate: vi.fn(),
  state: {} as Record<string, unknown>,
}));
vi.mock('react-i18next', async () => {
  const { mockUseTranslation } = await import('@/test/i18n-mock');
  return { useTranslation: mockUseTranslation };
});
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.navigate }));
vi.mock('@/api/home-page/home-page.api.service', () => ({
  useLazyGetHomeMemberProjectsQuery: () => [mocks.load, mocks.state],
}));

import MemberProjects from './MemberProjects';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.state = {
    data: {
      body: {
        projects: [
          {
            id: 'p1',
            name: 'Type 07 (124 m2)',
            color: '#06b58b',
            status: 'In Progress',
            archived: false,
          },
        ],
        hidden: 2,
      },
    },
    isFetching: false,
    isError: false,
  };
});

describe('MemberProjects', () => {
  it('loads the list when opened and opens the project picked', async () => {
    const card = vi.fn();
    render(
      <div onClick={card}>
        <MemberProjects teamMemberId="tm1" count={3}>
          <b>3</b> projects
        </MemberProjects>
      </div>
    );
    fireEvent.click(screen.getByRole('button'));
    expect(mocks.load).toHaveBeenCalledWith('tm1', true);
    expect(card).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByText('Type 07 (124 m2)'));
    expect(mocks.navigate).toHaveBeenCalledWith(
      '/worklenz/projects/p1?tab=tasks-list&pinned_tab=tasks-list'
    );
  });

  it('counts the projects the viewer cannot open', async () => {
    render(
      <MemberProjects teamMemberId="tm1" count={3}>
        3
      </MemberProjects>
    );
    fireEvent.click(screen.getByRole('button'));
    expect(await screen.findByText('+2 you cannot open')).toBeInTheDocument();
  });

  it('is plain text with no projects', () => {
    render(
      <MemberProjects teamMemberId="tm1" count={0}>
        0
      </MemberProjects>
    );
    expect(screen.queryByRole('button')).toBeNull();
  });
});
