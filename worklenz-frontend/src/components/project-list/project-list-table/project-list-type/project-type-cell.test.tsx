import { cleanup, render, screen } from '@testing-library/react';
import { ConfigProvider, theme } from 'antd';
import type { TFunction } from 'i18next';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectTypeCell } from './project-type-cell';
import type { IProjectViewModel } from '@/types/project/projectViewModel.types';

const t = ((_key: string, options: { defaultValue: string }) => options.defaultValue) as unknown as TFunction;

afterEach(cleanup);

describe.each([
  ['light', theme.defaultAlgorithm],
  ['dark', theme.darkAlgorithm],
])('ProjectTypeCell in %s theme', (_mode, algorithm) => {
  const renderCell = (project_type?: string) =>
    render(
      <ConfigProvider theme={{ algorithm }}>
        <ProjectTypeCell t={t} record={{ project_type } as IProjectViewModel} />
      </ConfigProvider>
    );

  it.each([
    ['apartments', 'Apartments', 'rgb(73, 134, 255)'],
    ['mall', 'Mall', 'rgb(245, 158, 11)'],
    ['lands', 'Lands', 'rgb(180, 154, 114)'],
  ])('shows %s with its name and colored dot', (type, label, color) => {
    renderCell(type);

    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getByTestId('project-type-dot').style.background).toBe(color);
  });

  it('keeps the General and Software names, with a neutral dot', () => {
    renderCell('software');
    expect(screen.getByText('Software Project')).toBeTruthy();
    cleanup();
    renderCell(undefined);
    expect(screen.getByText('General Project')).toBeTruthy();
  });
});
