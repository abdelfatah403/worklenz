import { act, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', async () => {
  const { mockUseTranslation } = await import('@/test/i18n-mock');
  return { useTranslation: mockUseTranslation };
});

import KeyboardShortcutsDialog from './KeyboardShortcutsDialog';
import { SHORTCUTS, SHORTCUT_GROUPS, formatShortcut } from './shortcuts-registry';
import { taskListUi } from './task-list-ui.store';

afterEach(() => act(() => taskListUi.setHelpOpen(false)));

describe('KeyboardShortcutsDialog', () => {
  it('is closed until asked for', () => {
    render(<KeyboardShortcutsDialog />);
    expect(screen.queryByTestId('shortcuts-dialog')).toBeNull();
  });

  it('lists every shortcut of the registry, grouped, with its keys', () => {
    render(<KeyboardShortcutsDialog />);
    act(() => taskListUi.setHelpOpen(true));
    const dialog = screen.getByTestId('shortcuts-dialog');
    expect(screen.getByText('Keyboard shortcuts')).toBeInTheDocument();

    for (const group of SHORTCUT_GROUPS) {
      expect(within(dialog).getByRole('region', { name: group.defaultLabel })).toBeInTheDocument();
    }
    for (const shortcut of SHORTCUTS) {
      const row = dialog.querySelector(`[data-shortcut-id="${shortcut.id}"]`) as HTMLElement;
      expect(row, shortcut.id).not.toBeNull();
      expect(within(row).getByText(shortcut.defaultLabel)).toBeInTheDocument();
      expect(row.querySelector('kbd')?.textContent).toBe(formatShortcut(shortcut.id, false));
    }
    expect(dialog.querySelectorAll('[data-shortcut-id]').length).toBe(SHORTCUTS.length);
  });

  it('includes the Reference board shortcuts and shows sequences in words', () => {
    render(<KeyboardShortcutsDialog />);
    act(() => taskListUi.setHelpOpen(true));
    const reference = screen.getByRole('region', { name: 'Reference board' });
    expect(within(reference).getByText('Eraser tool')).toBeInTheDocument();
    expect(within(reference).getByText('Hold to pan the board')).toBeInTheDocument();
    expect(screen.getByText('G then L')).toBeInTheDocument();
  });

  it('greys out shortcuts that are not available to this user', () => {
    render(<KeyboardShortcutsDialog unavailable={['cut', 'delete']} />);
    act(() => taskListUi.setHelpOpen(true));
    const dialog = screen.getByTestId('shortcuts-dialog');
    expect((dialog.querySelector('[data-shortcut-id="cut"]') as HTMLElement).style.opacity).toBe('0.45');
    expect((dialog.querySelector('[data-shortcut-id="copy"]') as HTMLElement).style.opacity).toBe('1');
  });
});
