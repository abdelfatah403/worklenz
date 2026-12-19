import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const dispatch = vi.fn();
const api = vi.hoisted(() => ({ get: vi.fn(), add: vi.fn(), remove: vi.fn() }));
const applyTaskReporters = vi.hoisted(() => vi.fn((taskId: string, reporters: unknown) => ({ taskId, reporters })));

vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => dispatch }));
vi.mock('@/hooks/useAppSelector', () => ({ useAppSelector: () => 'light' }));
vi.mock('@/api/tasks/task-reporters.api.service', () => ({ taskReportersApiService: api }));
vi.mock('@/api/home-page/home-page.api.service', () => ({
  default: { util: { invalidateTags: (tags: string[]) => ({ type: 'invalidate', tags }) } },
}));
vi.mock('./apply-task-reporters', () => ({ applyTaskReporters }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key }),
}));

import { TaskReportersPicker } from './TaskReportersPicker';

const sara = { team_member_id: 'sara', name: 'Sara Ahmed' };
const omar = { team_member_id: 'omar', name: 'Omar Khalid' };

describe('TaskReportersPicker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockResolvedValue({
      done: true,
      body: { reporters: [sara], candidates: [{ ...sara, is_assignee: false }, { ...omar, is_assignee: true }] },
    });
  });

  const open = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Add reporters' }));
    await screen.findByText('Omar Khalid');
  };

  it('loads the people only when opened, with the current reporters ticked', async () => {
    render(<TaskReportersPicker taskId="t1" reporters={[sara]} />);
    expect(api.get).not.toHaveBeenCalled();
    await open();
    expect(api.get).toHaveBeenCalledWith('t1');
    expect(screen.getByRole('checkbox', { name: /Sara Ahmed/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Omar Khalid/ })).not.toBeChecked();
    expect(screen.getByText('Assignee')).toBeInTheDocument();
  });

  it('adds and removes people', async () => {
    api.add.mockResolvedValue({ done: true, body: [sara, omar] });
    api.remove.mockResolvedValue({ done: true, body: [] });
    render(<TaskReportersPicker taskId="t1" reporters={[sara]} />);
    await open();
    fireEvent.click(screen.getByRole('checkbox', { name: /Omar Khalid/ }));
    await waitFor(() => expect(applyTaskReporters).toHaveBeenCalledWith('t1', [sara, omar]));
    expect(api.add).toHaveBeenCalledWith('t1', 'omar');
    fireEvent.click(screen.getByRole('checkbox', { name: /Sara Ahmed/ }));
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith('t1', 'sara'));
  });

  it('cannot be opened when it is read-only', () => {
    render(<TaskReportersPicker taskId="t1" reporters={[sara]} disabled />);
    expect(screen.queryByRole('button', { name: 'Add reporters' })).toBeNull();
  });
});
