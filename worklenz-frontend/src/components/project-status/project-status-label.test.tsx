import { cleanup, render, screen } from '@testing-library/react';
import { ConfigProvider, theme } from 'antd';
import { afterEach, describe, expect, it } from 'vitest';
import { ProjectStatusLabel } from './project-status-label';
import { getProjectStatusDotColor } from '@/lib/project/project-statuses';

afterEach(cleanup);

describe('getProjectStatusDotColor', () => {
  it('maps In Progress to yellow, On Hold to blue and Completed to green, whatever the case', () => {
    expect(getProjectStatusDotColor('In Progress')).toBe('#EAB308');
    expect(getProjectStatusDotColor(' on hold ')).toBe('#3B82F6');
    expect(getProjectStatusDotColor('COMPLETED', '#80ca79')).toBe('#22C55E');
  });

  it('gives every system status its own color', () => {
    const names = [
      'Cancelled',
      'Blocked',
      'On Hold',
      'Proposed',
      'In Planning',
      'In Progress',
      'Completed',
      'Continuous',
    ];
    const colors = names.map(name => getProjectStatusDotColor(name, '#cbc8a1'));
    expect(colors.every(color => color && color !== '#cbc8a1')).toBe(true);
    expect(new Set(colors).size).toBe(names.length);
    expect(getProjectStatusDotColor('Blocked')).toBe('#F97316');
    expect(getProjectStatusDotColor('Proposed')).toBe('#94A3B8');
    expect(getProjectStatusDotColor('In Planning')).toBe('#8B5CF6');
    expect(getProjectStatusDotColor('Continuous')).toBe('#14B8A6');
    expect(getProjectStatusDotColor('Cancelled')).toBe('#EF4444');
  });

  it('keeps the database color for an unknown status, and nothing when there is none', () => {
    expect(getProjectStatusDotColor('Archived', '#123456')).toBe('#123456');
    expect(getProjectStatusDotColor('Archived')).toBeUndefined();
    expect(getProjectStatusDotColor(undefined)).toBeUndefined();
  });
});

describe.each([
  ['light', theme.defaultAlgorithm],
  ['dark', theme.darkAlgorithm],
])('ProjectStatusLabel in %s theme', (_mode, algorithm) => {
  const renderLabel = (name?: string | null, fallbackColor?: string | null) =>
    render(
      <ConfigProvider theme={{ algorithm }}>
        <ProjectStatusLabel name={name} fallbackColor={fallbackColor} />
      </ConfigProvider>
    );

  it.each([
    ['In Progress', 'rgb(234, 179, 8)'],
    ['On Hold', 'rgb(59, 130, 246)'],
    ['Completed', 'rgb(34, 197, 94)'],
  ])('shows %s with its dot', (name, color) => {
    renderLabel(name, '#cbc8a1');
    expect(screen.getByText(name)).toBeTruthy();
    expect(screen.getByTestId('project-status-dot').style.background).toBe(color);
  });

  it('uses its own color for the other system statuses instead of the stored one', () => {
    renderLabel('Cancelled', '#f37070');
    expect(screen.getByTestId('project-status-dot').style.background).toBe('rgb(239, 68, 68)');
  });

  it('falls back to the stored color for a status it does not know', () => {
    renderLabel('Archived', '#f37070');
    expect(screen.getByTestId('project-status-dot').style.background).toBe('rgb(243, 112, 112)');
  });

  it('shows a dash when the project has no status', () => {
    renderLabel(null);
    expect(screen.getByText('—')).toBeTruthy();
    expect(screen.queryByTestId('project-status-dot')).toBeNull();
  });
});
