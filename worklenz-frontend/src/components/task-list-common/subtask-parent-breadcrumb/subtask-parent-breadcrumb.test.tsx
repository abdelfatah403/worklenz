import { cleanup, render, screen } from '@testing-library/react';
import { ConfigProvider, theme } from 'antd';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SubtaskParentBreadcrumb } from './subtask-parent-breadcrumb';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options: { defaultValue: string; name?: string }) =>
      options.defaultValue.replace('{{name}}', options.name ?? ''),
  }),
}));

afterEach(cleanup);

describe.each([
  ['light', theme.defaultAlgorithm],
  ['dark', theme.darkAlgorithm],
])('SubtaskParentBreadcrumb in %s theme', (_mode, algorithm) => {
  it('shows "↳ <parent>" as plain text (not a link) with an accessible label', () => {
    render(
      <ConfigProvider theme={{ algorithm }}>
        <SubtaskParentBreadcrumb parentName="Landmark & Facility Sheet" />
      </ConfigProvider>
    );
    const crumb = screen.getByTestId('subtask-parent-breadcrumb');
    expect(crumb).toHaveTextContent('↳ Landmark & Facility Sheet');
    expect(crumb).toHaveAttribute('aria-label', 'Subtask of Landmark & Facility Sheet');
    expect(crumb.closest('a')).toBeNull();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('renders nothing without a parent name', () => {
    render(
      <ConfigProvider theme={{ algorithm }}>
        <SubtaskParentBreadcrumb parentName={null} variant="block" />
      </ConfigProvider>
    );
    expect(screen.queryByTestId('subtask-parent-breadcrumb')).not.toBeInTheDocument();
  });
});
