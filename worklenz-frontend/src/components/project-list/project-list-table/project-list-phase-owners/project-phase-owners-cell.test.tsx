import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ConfigProvider, theme } from 'antd';
import type { TFunction } from 'i18next';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectPhaseOwnersCell } from './project-phase-owners-cell';
import { IProjectPhaseOwner } from '@/types/project/projectViewModel.types';
import { DEFAULT_PROJECT_FIELDS, ProjectListFieldKey } from '@/types/project-list-field.types';

const t = ((_key: string, options: { defaultValue: string }) => options.defaultValue) as unknown as TFunction;

const owner = (id: string, name: string, phases: string[]): IProjectPhaseOwner => ({
  team_member_id: id,
  name,
  avatar_url: null,
  phases,
});

const OWNERS = [
  owner('tm-ben', 'Ben Bakr', ['Design']),
  owner('tm-ana', 'Ana Adel', ['Build', 'Handover']),
  owner('tm-cara', 'Cara Camal', ['Exterior']),
  owner('tm-dina', 'Dina Darwish', ['3Ds']),
  owner('tm-eli', 'Eli Emad', ['Landscape']),
];

afterEach(cleanup);

describe.each([
  ['light', theme.defaultAlgorithm],
  ['dark', theme.darkAlgorithm],
])('ProjectPhaseOwnersCell in %s theme', (_mode, algorithm) => {
  it('shows one avatar per owner with "<owner> — <phases>", every phase of a person listed', async () => {
    render(
      <ConfigProvider theme={{ algorithm }}>
        <ProjectPhaseOwnersCell owners={OWNERS.slice(0, 2)} t={t} />
      </ConfigProvider>
    );

    const avatars = screen.getAllByTestId('project-phase-owner');
    expect(avatars.map(node => node.getAttribute('aria-label'))).toEqual([
      'Ben Bakr — Design',
      'Ana Adel — Build, Handover',
    ]);
    expect(screen.queryByTestId('project-phase-owners-more')).not.toBeInTheDocument();

    fireEvent.mouseEnter(avatars[1]);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Ana Adel — Build, Handover');
  });

  it('collapses extra owners into "+N" with their phases in the tooltip', async () => {
    render(
      <ConfigProvider theme={{ algorithm }}>
        <ProjectPhaseOwnersCell owners={OWNERS} t={t} />
      </ConfigProvider>
    );

    expect(screen.getAllByTestId('project-phase-owner')).toHaveLength(3);
    const more = screen.getByTestId('project-phase-owners-more');
    expect(more).toHaveTextContent('+2');

    fireEvent.mouseEnter(more);
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip).toHaveTextContent('Dina Darwish — 3Ds');
    expect(tooltip).toHaveTextContent('Eli Emad — Landscape');
  });

  it('shows a dash when the project has no phase owner', () => {
    render(
      <ConfigProvider theme={{ algorithm }}>
        <>
          <ProjectPhaseOwnersCell owners={[]} t={t} />
          <ProjectPhaseOwnersCell owners={undefined} t={t} />
        </>
      </ConfigProvider>
    );

    const dashes = screen.getAllByLabelText('No phase owners');
    expect(dashes).toHaveLength(2);
    expect(dashes[0]).toHaveTextContent('—');
    expect(screen.queryByTestId('project-phase-owners')).not.toBeInTheDocument();
  });
});

describe('projects list fields', () => {
  it('has a toggleable "Phase owners" field, hidden by default (Exterior / Interior owner replace it)', () => {
    const field = DEFAULT_PROJECT_FIELDS.find(item => item.key === ProjectListFieldKey.PHASE_OWNERS);
    expect(field).toMatchObject({ name: 'Phase owners', visible: false });
    expect(new Set(DEFAULT_PROJECT_FIELDS.map(item => item.order)).size).toBe(DEFAULT_PROJECT_FIELDS.length);
  });
});
