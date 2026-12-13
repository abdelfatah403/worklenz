import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { READ_ONLY_SHORTCUTS, SEQUENCE_TIMEOUT_MS, ShortcutHandlers, resolveShortcut, useShortcuts } from './useShortcuts';

const press = (init: KeyboardEventInit, target: EventTarget = document.body) => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};

const base = (handlers: ShortcutHandlers, extra = {}) => ({
  scopes: ['taskList', 'project'] as ('taskList' | 'project')[],
  handlers,
  readOnly: false,
  readOnlyAllowed: READ_ONLY_SHORTCUTS,
  pending: null,
  overlayOpen: false,
  ...extra,
});
const eventOn = (init: KeyboardEventInit, target: Element | null = document.body) => {
  const event = new KeyboardEvent('keydown', init);
  Object.defineProperty(event, 'target', { value: target });
  return event;
};

const all: ShortcutHandlers = {
  copy: vi.fn(), cut: vi.fn(), paste: vi.fn(), undo: vi.fn(), escape: vi.fn(), status: vi.fn(),
  moveDown: vi.fn(), goList: vi.fn(), goBoard: vi.fn(), help: vi.fn(), delete: vi.fn(),
};

afterEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

describe('resolveShortcut', () => {
  it('matches by physical key on a non-Latin layout', () => {
    expect(resolveShortcut(eventOn({ key: 'ؤ', code: 'KeyC', ctrlKey: true }), base(all), 0).id).toBe('copy');
    expect(resolveShortcut(eventOn({ key: 'ئ', code: 'KeyZ', metaKey: true }), base(all), 0).id).toBe('undo');
    expect(resolveShortcut(eventOn({ key: 'س', code: 'KeyS' }), base(all), 0).id).toBe('status');
  });

  it('ignores keys typed in inputs, textareas, selects and editors', () => {
    for (const html of ['<input />', '<textarea></textarea>', '<select></select>', '<div contenteditable="true"></div>']) {
      const host = document.createElement('div');
      host.innerHTML = html;
      const target = host.firstElementChild;
      expect(resolveShortcut(eventOn({ key: 'c', code: 'KeyC', ctrlKey: true }, target), base(all), 0).id).toBeNull();
      expect(resolveShortcut(eventOn({ key: 's', code: 'KeyS' }, target), base(all), 0).id).toBeNull();
      expect(resolveShortcut(eventOn({ key: 'Escape', code: 'Escape' }, target), base(all), 0).id).toBeNull();
    }
  });

  it('with a dialog or drawer open only Esc is handled', () => {
    const ctx = base(all, { overlayOpen: true });
    expect(resolveShortcut(eventOn({ key: 'c', code: 'KeyC', ctrlKey: true }), ctx, 0).id).toBeNull();
    expect(resolveShortcut(eventOn({ key: 'Delete', code: 'Delete' }), ctx, 0).id).toBeNull();
    expect(resolveShortcut(eventOn({ key: 'Escape', code: 'Escape' }), ctx, 0).id).toBe('escape');
  });

  it('read-only users keep navigation and help, and lose everything that changes data', () => {
    const ctx = base(all, { readOnly: true });
    expect(resolveShortcut(eventOn({ key: 'c', code: 'KeyC', ctrlKey: true }), ctx, 0).id).toBeNull();
    expect(resolveShortcut(eventOn({ key: 'x', code: 'KeyX', ctrlKey: true }), ctx, 0).id).toBeNull();
    expect(resolveShortcut(eventOn({ key: 'v', code: 'KeyV', ctrlKey: true }), ctx, 0).id).toBeNull();
    expect(resolveShortcut(eventOn({ key: 'z', code: 'KeyZ', ctrlKey: true }), ctx, 0).id).toBeNull();
    expect(resolveShortcut(eventOn({ key: 'Delete', code: 'Delete' }), ctx, 0).id).toBeNull();
    expect(resolveShortcut(eventOn({ key: 's', code: 'KeyS' }), ctx, 0).id).toBeNull();
    expect(resolveShortcut(eventOn({ key: 'ArrowDown', code: 'ArrowDown' }), ctx, 0).id).toBe('moveDown');
    expect(resolveShortcut(eventOn({ key: '?', code: 'Slash', shiftKey: true }), ctx, 0).id).toBe('help');
  });

  it('a shortcut without a handler (no permission) is a no-op', () => {
    const ctx = base({ copy: vi.fn() });
    expect(resolveShortcut(eventOn({ key: 'x', code: 'KeyX', ctrlKey: true }), ctx, 0).id).toBeNull();
    expect(resolveShortcut(eventOn({ key: 'c', code: 'KeyC', ctrlKey: true }), ctx, 0).id).toBe('copy');
  });

  it('handles "G then L" and forgets the first key after a while', () => {
    const first = resolveShortcut(eventOn({ key: 'g', code: 'KeyG' }), base(all), 1000);
    expect(first).toEqual({ id: null, pending: { key: 'g', at: 1000 } });
    expect(resolveShortcut(eventOn({ key: 'l', code: 'KeyL' }), base(all, { pending: first.pending }), 1500).id).toBe('goList');
    expect(resolveShortcut(eventOn({ key: 'b', code: 'KeyB' }), base(all, { pending: first.pending }), 1500).id).toBe('goBoard');
    // too late: "l" alone is the Labels shortcut (no handler here), not Go to list
    const late = resolveShortcut(eventOn({ key: 'l', code: 'KeyL' }), base(all, { pending: first.pending }), 1000 + SEQUENCE_TIMEOUT_MS + 1);
    expect(late.id).toBeNull();
    // Ctrl+G is not the start of a sequence
    expect(resolveShortcut(eventOn({ key: 'g', code: 'KeyG', ctrlKey: true }), base(all), 0).pending).toBeNull();
  });

  it('ignores IME composition', () => {
    expect(resolveShortcut(eventOn({ key: 's', code: 'KeyS', isComposing: true }), base(all), 0).id).toBeNull();
  });
});

describe('useShortcuts', () => {
  it('runs the handler and prevents the browser default', () => {
    const copy = vi.fn();
    renderHook(() => useShortcuts({ scopes: ['taskList'], handlers: { copy } }));
    const event = press({ key: 'ؤ', code: 'KeyC', ctrlKey: true });
    expect(copy).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it('leaves the key to the browser when the handler says it did nothing', () => {
    const copy = vi.fn(() => false);
    renderHook(() => useShortcuts({ scopes: ['taskList'], handlers: { copy } }));
    const event = press({ key: 'c', code: 'KeyC', ctrlKey: true });
    expect(copy).toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it('does nothing while typing in a field, when disabled, or after unmount', () => {
    const status = vi.fn();
    const input = document.createElement('input');
    document.body.appendChild(input);
    const { unmount, rerender } = renderHook(({ enabled }) => useShortcuts({ scopes: ['taskList'], handlers: { status }, enabled }), {
      initialProps: { enabled: true },
    });
    press({ key: 's', code: 'KeyS' }, input);
    expect(status).not.toHaveBeenCalled();
    press({ key: 's', code: 'KeyS' });
    expect(status).toHaveBeenCalledTimes(1);
    rerender({ enabled: false });
    press({ key: 's', code: 'KeyS' });
    expect(status).toHaveBeenCalledTimes(1);
    rerender({ enabled: true });
    unmount();
    press({ key: 's', code: 'KeyS' });
    expect(status).toHaveBeenCalledTimes(1);
  });

  it('read-only mode blocks changing shortcuts but not navigation', () => {
    const handlers = { cut: vi.fn(), moveDown: vi.fn(), delete: vi.fn() };
    renderHook(() => useShortcuts({ scopes: ['taskList'], handlers, readOnly: true }));
    press({ key: 'x', code: 'KeyX', ctrlKey: true });
    press({ key: 'Delete', code: 'Delete' });
    press({ key: 'ArrowDown', code: 'ArrowDown' });
    expect(handlers.cut).not.toHaveBeenCalled();
    expect(handlers.delete).not.toHaveBeenCalled();
    expect(handlers.moveDown).toHaveBeenCalledTimes(1);
  });

  it('skips events another handler already took', () => {
    const escape = vi.fn();
    renderHook(() => useShortcuts({ scopes: ['taskList'], handlers: { escape } }));
    const taken = (event: Event) => event.preventDefault();
    document.body.addEventListener('keydown', taken);
    press({ key: 'Escape', code: 'Escape' });
    document.body.removeEventListener('keydown', taken);
    expect(escape).not.toHaveBeenCalled();
  });
});
