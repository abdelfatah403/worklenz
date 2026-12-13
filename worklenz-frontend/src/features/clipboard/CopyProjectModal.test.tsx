import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ copyProject: vi.fn() }));
const feedback = vi.hoisted(() => ({ showSuccess: vi.fn() }));

vi.mock('react-i18next', async () => {
  const { mockUseTranslation } = await import('@/test/i18n-mock');
  return { useTranslation: mockUseTranslation };
});
vi.mock('@/api/clipboard/clipboard.api.service', () => ({ clipboardApiService: api }));
vi.mock('./clipboard-feedback', async importOriginal => {
  const original = await importOriginal<typeof import('./clipboard-feedback')>();
  return { ...original, ...feedback };
});

import CopyProjectModal, { DEFAULT_COPY_OPTIONS, PROJECTS_CHANGED_EVENT, defaultCopyName } from './CopyProjectModal';

beforeEach(() => vi.clearAllMocks());

const open = (onClose = vi.fn()) => {
  render(<CopyProjectModal open projectId="p1" projectName="The Vie" onClose={onClose} />);
  return onClose;
};

describe('defaultCopyName', () => {
  it('adds the suffix and stays within the project name limit', () => {
    expect(defaultCopyName('The Vie', '(copy)')).toBe('The Vie (copy)');
    const long = defaultCopyName('x'.repeat(100), '(copy)');
    expect(long).toHaveLength(100);
    expect(long.endsWith(' (copy)')).toBe(true);
  });
});

describe('CopyProjectModal', () => {
  it('proposes "<name> (copy)" and every part except the reference board', () => {
    open();
    expect((screen.getByTestId('copy-project-name') as HTMLInputElement).value).toBe('The Vie (copy)');
    for (const label of ['Tasks and subtasks', 'Phases', 'Statuses', 'Labels on tasks', 'Custom columns and their values', 'Project members', 'Phase assignees']) {
      expect(screen.getByLabelText(label)).toBeChecked();
    }
    expect(screen.getByLabelText('Reference board')).not.toBeChecked();
    expect(screen.getByText(/Never copied: comments, time logs/)).toBeInTheDocument();
  });

  it('creates the copy with the chosen name and options, then tells the projects list to reload', async () => {
    const onClose = open();
    const changed = vi.fn();
    window.addEventListener(PROJECTS_CHANGED_EVENT, changed);
    api.copyProject.mockResolvedValueOnce({
      done: true,
      body: { id: 'new', name: 'Vie 2', tasks_copied: 12, skipped: { assignees_removed: 0, custom_columns_skipped: 0, dependencies_removed: 0, statuses_reset: 0 } },
    });

    fireEvent.change(screen.getByTestId('copy-project-name'), { target: { value: '  Vie 2 ' } });
    fireEvent.click(screen.getByLabelText('Project members'));
    fireEvent.click(screen.getByLabelText('Reference board'));
    fireEvent.click(screen.getByTestId('copy-project-ok'));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(api.copyProject).toHaveBeenCalledWith('p1', {
      name: 'Vie 2',
      options: { ...DEFAULT_COPY_OPTIONS, members: false, reference_board: true },
    });
    const toast = feedback.showSuccess.mock.calls[0][0];
    expect(toast.title).toBe('Project "Vie 2" created');
    expect(toast.lines[0]).toBe('12 tasks copied.');
    // copy project is not undoable: the toast says so and carries no undo entry
    expect(toast.lines.join(' ')).toContain('cannot be undone with Ctrl+Z');
    expect(toast.undoEntry).toBeUndefined();
    expect(changed).toHaveBeenCalledTimes(1);
    window.removeEventListener(PROJECTS_CHANGED_EVENT, changed);
  });

  it('unchecking Phases also drops phase assignees', () => {
    open();
    fireEvent.click(screen.getByLabelText('Phases'));
    expect(screen.getByLabelText('Phase assignees')).not.toBeChecked();
    expect(screen.getByLabelText('Phase assignees')).toBeDisabled();
  });

  it('requires a name and shows why the server refused', async () => {
    const onClose = open();
    fireEvent.change(screen.getByTestId('copy-project-name'), { target: { value: '   ' } });
    expect(screen.getByText('Enter a name for the new project.')).toBeInTheDocument();
    expect(screen.getByTestId('copy-project-ok')).toBeDisabled();

    fireEvent.change(screen.getByTestId('copy-project-name'), { target: { value: 'Taken' } });
    api.copyProject.mockRejectedValueOnce({ response: { status: 409, data: { body: { code: 'NAME_TAKEN' } } } });
    fireEvent.click(screen.getByTestId('copy-project-ok'));
    expect(await screen.findByText('A project with this name already exists.')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(feedback.showSuccess).not.toHaveBeenCalled();
  });
});
