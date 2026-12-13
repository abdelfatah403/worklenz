import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ConfigProvider, theme } from 'antd';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PhaseAssigneeAvatars } from './PhaseAssigneeAvatars';
import { getPhaseAssigneeViews, getPhaseOwnerId, sortOwnerFirst } from '@/utils/phase-owner.utils';
import { ITaskPhase } from '@/types/tasks/taskPhase.types';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options: { defaultValue: string; name?: string }) =>
      options.defaultValue.replace('{{name}}', options.name ?? ''),
  }),
}));

afterEach(cleanup);

const phase = (overrides: Partial<ITaskPhase> = {}): ITaskPhase => ({
  id: 'phase-1',
  name: 'Design',
  color_code: '#fbc84c',
  sort_index: 1,
  default_assignee_ids: ['tm-ana', 'tm-ben', 'tm-cara'],
  default_assignees: [
    { id: 'tm-ana', name: 'Ana Adel' },
    { id: 'tm-ben', name: 'Ben Bakr' },
    { id: 'tm-cara', name: 'Cara Camal' },
  ],
  ...overrides,
});

const labels = () =>
  within(screen.getByTestId('phase-assignee-avatars'))
    .getAllByTestId(/^phase-(owner|assignee)-avatar$/)
    .map(node => node.getAttribute('aria-label'));

describe.each([
  ['light', theme.defaultAlgorithm, false],
  ['dark', theme.darkAlgorithm, true],
])('PhaseAssigneeAvatars in %s theme', (_mode, algorithm, isDarkMode) => {
  it('shows the owner first with a crown badge and the "Phase owner" tooltip', () => {
    render(
      <ConfigProvider theme={{ algorithm }}>
        <PhaseAssigneeAvatars
          members={getPhaseAssigneeViews(phase({ owner_team_member_id: 'tm-ben' }))}
          isDarkMode={isDarkMode}
        />
      </ConfigProvider>
    );

    expect(labels()).toEqual(['Ben Bakr — Phase owner', 'Ana Adel', 'Cara Camal']);
    const owner = screen.getByTestId('phase-owner-avatar');
    expect(within(owner).getByTestId('phase-owner-badge')).toBeInTheDocument();
    expect(screen.getAllByTestId('phase-owner-badge')).toHaveLength(1);

    fireEvent.mouseEnter(owner.parentElement as HTMLElement);
    expect(screen.getByText('Ben Bakr — Phase owner')).toBeInTheDocument();
  });

  it('shows no badge when the phase has no owner and keeps the order', () => {
    render(
      <ConfigProvider theme={{ algorithm }}>
        <PhaseAssigneeAvatars members={getPhaseAssigneeViews(phase())} isDarkMode={isDarkMode} />
      </ConfigProvider>
    );

    expect(labels()).toEqual(['Ana Adel', 'Ben Bakr', 'Cara Camal']);
    expect(screen.queryByTestId('phase-owner-badge')).not.toBeInTheDocument();
    expect(screen.queryByTestId('phase-owner-avatar')).not.toBeInTheDocument();
  });
});

describe('PhaseAssigneeAvatars', () => {
  it('keeps the owner visible when the stack overflows and lets clicks reach the parent', () => {
    const onClick = vi.fn();
    render(
      <button type="button" onClick={onClick}>
        <PhaseAssigneeAvatars
          maxCount={2}
          members={getPhaseAssigneeViews(phase({ owner_team_member_id: 'tm-cara' }))}
        />
      </button>
    );

    expect(labels()).toEqual(['Cara Camal — Phase owner', 'Ana Adel']);
    expect(screen.getByText('+1')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('phase-owner-avatar'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe('phase owner helpers', () => {
  it('reads the owner from owner_team_member_id or the is_owner flag, never from the order', () => {
    expect(getPhaseOwnerId(phase())).toBeNull();
    expect(getPhaseOwnerId(phase({ owner_team_member_id: 'tm-ben' }))).toBe('tm-ben');
    expect(
      getPhaseOwnerId(
        phase({
          default_assignees: [
            { id: 'tm-ana', name: 'Ana Adel', is_owner: false },
            { id: 'tm-cara', name: 'Cara Camal', is_owner: true },
          ],
        })
      )
    ).toBe('tm-cara');
    expect(getPhaseOwnerId(null)).toBeNull();
  });

  it('falls back to the legacy single assignee, who is not an owner', () => {
    const legacy: ITaskPhase = {
      id: 'phase-2',
      name: 'Legacy',
      color_code: '#fbc84c',
      sort_index: 2,
      default_assignee_id: 'tm-ana',
      default_assignee_name: 'Ana Adel',
    };
    expect(getPhaseAssigneeViews(legacy)).toEqual([
      { id: 'tm-ana', name: 'Ana Adel', avatar_url: undefined, is_owner: false },
    ]);
  });

  it('sortOwnerFirst only moves the owner', () => {
    const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(sortOwnerFirst(items, 'c').map(item => item.id)).toEqual(['c', 'a', 'b']);
    expect(sortOwnerFirst(items, null)).toBe(items);
    expect(sortOwnerFirst(items, 'missing')).toBe(items);
  });
});
