import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ProjectFilterChips } from './ProjectFilterChips';
import type { ProjectFilterOptions, ProjectFilterParam } from './project-list.constants';

vi.mock('react-i18next', async importOriginal => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string; name?: string }) =>
      (options?.defaultValue ?? key).replace('{{name}}', options?.name ?? ''),
  }),
}));

afterEach(cleanup);

const options: ProjectFilterOptions = {
  statuses: [
    { value: 's1', text: 'In Progress' },
    { value: 's2', text: 'On Hold' },
    { value: 's3', text: 'Proposed' },
  ],
  project_types: [{ value: 'general', text: 'General Project' }],
  priorities: [{ value: 'p1', text: 'High' }],
  categories: [],
  clients: [],
};

const noFilters: Record<ProjectFilterParam, string[]> = {
  statuses: [],
  project_types: [],
  priorities: [],
  categories: [],
  clients: [],
};

describe('ProjectFilterChips', () => {
  it('shows one empty chip per filter and no clear button', () => {
    render(<ProjectFilterChips options={options} values={noFilters} onChange={vi.fn()} onClearAll={vi.fn()} />);
    for (const label of ['Status', 'Project type', 'Priority', 'Category', 'Client']) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy();
    }
    expect(screen.queryByText('Clear filters')).toBeNull();
  });

  it('adds a choice from the menu', () => {
    const onChange = vi.fn();
    render(<ProjectFilterChips options={options} values={noFilters} onChange={onChange} onClearAll={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Status' }));
    fireEvent.click(screen.getByRole('option', { name: 'On Hold' }));
    expect(onChange).toHaveBeenCalledWith('statuses', ['s2']);
  });

  it('names what is chosen, and removes it from the chip', () => {
    const onChange = vi.fn();
    const onClearAll = vi.fn();
    render(
      <ProjectFilterChips
        options={options}
        values={{ ...noFilters, statuses: ['s1', 's2', 's3'] }}
        onChange={onChange}
        onClearAll={onClearAll}
      />
    );
    expect(screen.getByText('Status: In Progress, On Hold +1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Status filter' }));
    expect(onChange).toHaveBeenCalledWith('statuses', []);
    fireEvent.click(screen.getByText('Clear filters'));
    expect(onClearAll).toHaveBeenCalled();
  });
});
