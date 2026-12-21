import { cleanup, render, screen } from '@testing-library/react';
import { ConfigProvider, theme } from 'antd';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectManagerCell } from './project-manager-cell';

afterEach(cleanup);

describe.each([
  ['light', theme.defaultAlgorithm],
  ['dark', theme.darkAlgorithm],
])('ProjectManagerCell in %s theme', (_mode, algorithm) => {
  const renderCell = (manager: { name?: string; avatar_url?: string } | null | undefined) =>
    render(
      <ConfigProvider theme={{ algorithm }}>
        <ProjectManagerCell record={{ project_manager: manager }} />
      </ConfigProvider>
    );

  it('shows the photo next to the name when the manager has one', () => {
    const { container } = renderCell({ name: 'Mona Ali', avatar_url: 'https://cdn.test/mona.png' });

    expect(screen.getByText('Mona Ali')).toBeTruthy();
    const image = container.querySelector('img');
    expect(image?.getAttribute('src')).toBe('https://cdn.test/mona.png');
  });

  it('shows an initial next to the name when the manager has no photo', () => {
    const { container } = renderCell({ name: 'Omar Said' });

    expect(screen.getByText('Omar Said')).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('O')).toBeTruthy();
  });

  it.each([[null], [undefined], [{ name: '   ' }]])('shows a dash when there is no manager (%j)', manager => {
    const { container } = renderCell(manager);

    expect(screen.getByText('—')).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
  });
});
