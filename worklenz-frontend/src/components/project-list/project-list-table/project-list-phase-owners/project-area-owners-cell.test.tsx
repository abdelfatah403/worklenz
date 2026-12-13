import { cleanup, render, screen } from '@testing-library/react';
import { ConfigProvider, theme } from 'antd';
import type { TFunction } from 'i18next';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectAreaOwnersCell } from './project-area-owners-cell';
import { getPhaseAreaOwners } from './phase-area-owners';
import { IProjectPhaseOwner } from '@/types/project/projectViewModel.types';
import {
  DEFAULT_PROJECT_FIELDS,
  ProjectListField,
  ProjectListFieldKey,
} from '@/types/project-list-field.types';
import { withOwnerColumnsMigration } from '@/features/projects/projectListFields.slice';

const t = ((_key: string, options: { defaultValue: string }) => options.defaultValue) as unknown as TFunction;

const owner = (id: string, name: string, phases: string[]): IProjectPhaseOwner => ({
  team_member_id: id,
  name,
  avatar_url: null,
  phases,
});

const OWNERS = [
  owner('tm-ana', 'Ana Adel', ['Design', 'EXTERIOR 3D']),
  owner('tm-ben', 'Ben Bakr', ['interior design']),
  owner('tm-cara', 'Cara Camal', ['Exterior Animation', 'Interior Animation']),
  owner('tm-dina', 'Dina Darwish', ['Landscape']),
];

afterEach(cleanup);

describe('getPhaseAreaOwners', () => {
  it('matches phases containing "Exterior" case-insensitively and keeps only those phases', () => {
    expect(getPhaseAreaOwners(OWNERS, 'exterior')).toEqual([
      owner('tm-ana', 'Ana Adel', ['EXTERIOR 3D']),
      owner('tm-cara', 'Cara Camal', ['Exterior Animation']),
    ]);
  });

  it('matches phases containing "Interior" case-insensitively', () => {
    expect(getPhaseAreaOwners(OWNERS, 'interior')).toEqual([
      owner('tm-ben', 'Ben Bakr', ['interior design']),
      owner('tm-cara', 'Cara Camal', ['Interior Animation']),
    ]);
  });

  it('returns nothing when no phase matches or there are no owners', () => {
    expect(getPhaseAreaOwners([OWNERS[3]], 'exterior')).toEqual([]);
    expect(getPhaseAreaOwners(undefined, 'interior')).toEqual([]);
    expect(getPhaseAreaOwners(null, 'exterior')).toEqual([]);
  });
});

describe.each([
  ['light', theme.defaultAlgorithm],
  ['dark', theme.darkAlgorithm],
])('ProjectAreaOwnersCell in %s theme', (_mode, algorithm) => {
  const renderCell = (owners: IProjectPhaseOwner[] | undefined, area: 'exterior' | 'interior') =>
    render(
      <ConfigProvider theme={{ algorithm }}>
        <ProjectAreaOwnersCell owners={owners} area={area} t={t} isDarkMode={algorithm === theme.darkAlgorithm} />
      </ConfigProvider>
    );

  it('shows avatar + name for a single owner, labelled "<owner> — <phase>"', () => {
    renderCell([OWNERS[1], OWNERS[3]], 'interior');
    const cell = screen.getByTestId('project-interior-owner');
    expect(cell).toHaveAttribute('aria-label', 'Ben Bakr — interior design');
    expect(cell).toHaveTextContent('Ben Bakr');
  });

  it('shows an avatar group with "<owner> — <phase>" for several owners', () => {
    renderCell(OWNERS, 'exterior');
    const avatars = screen.getAllByTestId('project-phase-owner');
    expect(avatars.map(node => node.getAttribute('aria-label'))).toEqual([
      'Ana Adel — EXTERIOR 3D',
      'Cara Camal — Exterior Animation',
    ]);
    expect(screen.queryByTestId('project-exterior-owner')).not.toBeInTheDocument();
  });

  it('shows "—" when no phase of that area has an owner', () => {
    renderCell([OWNERS[3]], 'exterior');
    const none = screen.getByTestId('project-exterior-owner-none');
    expect(none).toHaveTextContent('—');
    expect(none).toHaveAttribute('aria-label', 'No exterior owner');

    cleanup();
    renderCell(undefined, 'interior');
    expect(screen.getByTestId('project-interior-owner-none')).toHaveAttribute('aria-label', 'No interior owner');
  });
});

describe('projects list owner fields', () => {
  it('shows Exterior / Interior owner by default and hides Phase owners', () => {
    const visibility = Object.fromEntries(DEFAULT_PROJECT_FIELDS.map(field => [field.key, field.visible]));
    expect(visibility[ProjectListFieldKey.EXTERIOR_OWNER]).toBe(true);
    expect(visibility[ProjectListFieldKey.INTERIOR_OWNER]).toBe(true);
    expect(visibility[ProjectListFieldKey.PHASE_OWNERS]).toBe(false);
  });

  it('hides a saved "Phase owners" once, when the owner columns are first added', () => {
    const saved: ProjectListField[] = [
      { key: ProjectListFieldKey.PHASE_OWNERS, name: 'Phase owners', visible: true, order: 9 },
    ];
    const added = DEFAULT_PROJECT_FIELDS.filter(field => field.key !== ProjectListFieldKey.PHASE_OWNERS);
    const migrated = withOwnerColumnsMigration([...saved, ...added], added);
    expect(migrated.find(field => field.key === ProjectListFieldKey.PHASE_OWNERS)?.visible).toBe(false);

    // Re-enabled later in Show Fields: left alone.
    expect(withOwnerColumnsMigration(saved, [])[0].visible).toBe(true);
  });
});
