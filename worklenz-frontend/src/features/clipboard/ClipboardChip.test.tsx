import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', async () => {
  const { mockUseTranslation } = await import('@/test/i18n-mock');
  return { useTranslation: mockUseTranslation };
});

import ClipboardChip from './ClipboardChip';
import type { ClipboardEntry } from './clipboard.slice';

const tasks = (count: number, mode: 'copy' | 'cut'): ClipboardEntry => ({
  kind: 'tasks', mode, teamId: 't', projectId: 'p', at: 1,
  tasks: Array.from({ length: count }, (_, index) => ({ id: `t${index}`, name: `Task ${index}` })),
});

describe('ClipboardChip', () => {
  it('renders nothing while the clipboard is empty', () => {
    const { container } = render(<ClipboardChip entry={null} canPaste onPaste={vi.fn()} onClear={vi.fn()} />);
    expect(container.firstChild).toBeNull();
  });

  it('says what was copied, and pastes / clears', () => {
    const onPaste = vi.fn();
    const onClear = vi.fn();
    render(<ClipboardChip entry={tasks(3, 'copy')} canPaste onPaste={onPaste} onClear={onClear} />);
    expect(screen.getByText('3 tasks copied')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('clipboard-paste'));
    fireEvent.click(screen.getByTestId('clipboard-clear'));
    expect(onPaste).toHaveBeenCalledTimes(1);
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Paste here')).toBeInTheDocument();
  });

  it('uses the singular and the cut wording', () => {
    render(<ClipboardChip entry={tasks(1, 'cut')} canPaste onPaste={vi.fn()} onClear={vi.fn()} />);
    expect(screen.getByText('1 task cut')).toBeInTheDocument();
  });

  it('hides Paste where the user may not paste, but can still be cleared', () => {
    render(<ClipboardChip entry={tasks(2, 'copy')} canPaste={false} onPaste={vi.fn()} onClear={vi.fn()} />);
    expect(screen.queryByTestId('clipboard-paste')).toBeNull();
    expect(screen.getByTestId('clipboard-clear')).toBeInTheDocument();
  });

  it('describes a copied phase', () => {
    const entry: ClipboardEntry = { kind: 'phase', mode: 'copy', teamId: 't', projectId: 'p', phaseId: 'ph', phaseName: '3Ds', at: 1 };
    render(<ClipboardChip entry={entry} canPaste onPaste={vi.fn()} onClear={vi.fn()} />);
    expect(screen.getByText('Phase "3Ds" copied')).toBeInTheDocument();
    expect(screen.getByText('Paste phase')).toBeInTheDocument();
  });
});
