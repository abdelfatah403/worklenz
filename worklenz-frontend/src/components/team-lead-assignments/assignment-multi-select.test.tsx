import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { AssignmentMultiSelect, IAssignmentOption } from './assignment-multi-select';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      String(options?.defaultValue ?? key).replace(/{{(\w+)}}/g, (_m, name: string) =>
        String(options?.[name] ?? '')
      ),
  }),
}));
vi.mock('@/utils/errorLogger', () => ({ default: { error: vi.fn() } }));

const options: IAssignmentOption[] = [
  { id: 'a', label: 'Alice', assigned: true },
  { id: 'b', label: 'Bob', assigned: false },
];

const renderSelect = (load: () => Promise<IAssignmentOption[]>, save = vi.fn()) =>
  render(
    <AssignmentMultiSelect
      title="Team Leads"
      description="desc"
      placeholder="Pick"
      emptyText="Nobody here"
      ariaLabel="Team Leads select"
      load={load}
      save={save}
    />
  );

afterEach(() => cleanup());

it('shows the already assigned items and keeps Save disabled until something changes', async () => {
  renderSelect(() => Promise.resolve(options));
  // Tags are not laid out in jsdom (responsive tag count), so assert on the counter.
  await waitFor(() => expect(screen.getByText('1 selected')).toBeTruthy());
  expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
});

it('shows the empty state when there is nothing to assign', async () => {
  renderSelect(() => Promise.resolve([]));
  await waitFor(() => expect(screen.getByText('Nobody here')).toBeTruthy());
});

it('shows an error with a retry action when loading fails', async () => {
  const load = vi
    .fn<() => Promise<IAssignmentOption[]>>()
    .mockRejectedValueOnce(new Error('boom'))
    .mockResolvedValueOnce(options);
  renderSelect(load);
  await waitFor(() => expect(screen.getByText('Could not load the assignments.')).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: /Retry/ }));
  await waitFor(() => expect(screen.getByText('1 selected')).toBeTruthy());
  expect(load).toHaveBeenCalledTimes(2);
});
