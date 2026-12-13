import { describe, expect, it } from 'vitest';
import { formatCombo, matchesCombo } from '@/utils/keyboard-shortcuts';
import {
  BROWSER_RESERVED,
  SHORTCUTS,
  SHORTCUT_GROUPS,
  findSequenceShortcut,
  findShortcut,
  formatShortcut,
  getShortcut,
  sequencePrefixes,
  withShortcutHint,
} from './shortcuts-registry';

const key = (letter: string, extra: Partial<KeyboardEvent> = {}) =>
  ({ key: letter, code: `Key${letter.toUpperCase()}`, ...extra }) as KeyboardEvent;

describe('shortcuts registry', () => {
  it('has unique ids, a label and a group for every shortcut', () => {
    const ids = SHORTCUTS.map(shortcut => shortcut.id);
    expect(new Set(ids).size).toBe(ids.length);
    const groups = new Set(SHORTCUT_GROUPS.map(group => group.group));
    for (const shortcut of SHORTCUTS) {
      expect(shortcut.defaultLabel.length).toBeGreaterThan(0);
      expect(shortcut.labelKey).toBe(`shortcuts.items.${shortcut.id}`);
      expect(groups.has(shortcut.group)).toBe(true);
      expect(shortcut.combos.length > 0 || !!shortcut.sequence).toBe(true);
    }
  });

  it('never gives the same key combination to two shortcuts that are live together', () => {
    // Task List + project-wide shortcuts are live at the same time; the Reference board is separate.
    for (const scopes of [['taskList', 'project'], ['reference']] as const) {
      const seen = new Map<string, string>();
      for (const shortcut of SHORTCUTS.filter(item => (scopes as readonly string[]).includes(item.scope))) {
        for (const combo of shortcut.combos) {
          const signature = formatCombo(combo, false);
          expect(seen.get(signature), `${signature} is used by ${seen.get(signature)} and ${shortcut.id}`).toBeUndefined();
          seen.set(signature, shortcut.id);
        }
      }
    }
  });

  it('never uses a combination the browser keeps for itself', () => {
    for (const shortcut of SHORTCUTS) {
      for (const combo of shortcut.combos) {
        const event = {
          key: combo.key,
          code: combo.key.length === 1 ? `Key${combo.key.toUpperCase()}` : combo.key,
          ctrlKey: !!combo.mod,
          shiftKey: !!combo.shift,
          altKey: !!combo.alt,
        };
        for (const reserved of BROWSER_RESERVED) {
          expect(matchesCombo(event, reserved), `${shortcut.id} uses reserved ${formatCombo(reserved, false)}`).toBe(false);
        }
      }
    }
  });

  it('single letters that start a sequence are not shortcuts on their own', () => {
    const prefixes = sequencePrefixes(['taskList', 'project']);
    expect([...prefixes]).toEqual(['g']);
    for (const shortcut of SHORTCUTS.filter(item => item.scope !== 'reference')) {
      for (const combo of shortcut.combos) {
        if (!combo.mod && !combo.shift && !combo.alt) expect(prefixes.has(combo.key.toLowerCase())).toBe(false);
      }
    }
  });

  it('finds shortcuts by physical key on an Arabic layout', () => {
    const scopes = ['taskList', 'project'] as const;
    expect(findShortcut({ key: 'ؤ', code: 'KeyC', ctrlKey: true } as KeyboardEvent, [...scopes])).toBe('copy');
    expect(findShortcut({ key: 'ء', code: 'KeyX', ctrlKey: true } as KeyboardEvent, [...scopes])).toBe('cut');
    expect(findShortcut({ key: 'ر', code: 'KeyV', metaKey: true } as KeyboardEvent, [...scopes])).toBe('paste');
    expect(findShortcut({ key: 'ئ', code: 'KeyZ', ctrlKey: true } as KeyboardEvent, [...scopes])).toBe('undo');
    expect(findShortcut({ key: 'ئ', code: 'KeyZ', ctrlKey: true, shiftKey: true } as KeyboardEvent, [...scopes])).toBe('redo');
    expect(findShortcut({ key: 'غ', code: 'KeyY', ctrlKey: true } as KeyboardEvent, [...scopes])).toBe('redo');
    expect(findShortcut({ key: 'س', code: 'KeyS' } as KeyboardEvent, [...scopes])).toBe('status');
    expect(findShortcut({ key: '؟', code: 'Slash', shiftKey: true } as KeyboardEvent, [...scopes])).toBe('help');
    expect(findShortcut({ key: 'ظ', code: 'Slash' } as KeyboardEvent, [...scopes])).toBe('search');
  });

  it('distinguishes plain letters from their Ctrl and Shift versions', () => {
    const scopes = ['taskList', 'project'] as const;
    expect(findShortcut(key('d'), [...scopes])).toBe('dueDate');
    expect(findShortcut(key('d', { ctrlKey: true }), [...scopes])).toBe('duplicate');
    expect(findShortcut(key('a'), [...scopes])).toBe('assignees');
    expect(findShortcut(key('a', { ctrlKey: true }), [...scopes])).toBe('selectAll');
    expect(findShortcut(key('n'), [...scopes])).toBe('newTask');
    expect(findShortcut(key('n', { shiftKey: true }), [...scopes])).toBe('newSubtask');
    // Ctrl+N belongs to the browser
    expect(findShortcut(key('n', { ctrlKey: true }), [...scopes])).toBeNull();
  });

  it('respects scopes and the availability filter', () => {
    expect(findShortcut(key('c', { ctrlKey: true }), ['project'])).toBeNull();
    expect(findShortcut(key('c', { ctrlKey: true }), ['reference'])).toBe('refCopy');
    expect(findShortcut(key('c', { ctrlKey: true }), ['taskList'], id => id !== 'copy')).toBeNull();
    // An unavailable shortcut does not hide another one on the same key
    expect(findShortcut({ key: 'Enter', code: 'Enter', ctrlKey: true } as KeyboardEvent, ['taskList'])).toBe('newTask');
  });

  it('resolves key sequences', () => {
    expect(findSequenceShortcut('g', 'l', ['project'])).toBe('goList');
    expect(findSequenceShortcut('g', 'b', ['project'])).toBe('goBoard');
    expect(findSequenceShortcut('g', 'x', ['project'])).toBeNull();
    expect(findSequenceShortcut('g', 'l', ['taskList'])).toBeNull();
  });

  it('formats shortcuts for tooltips and the dialog', () => {
    expect(formatShortcut('copy', false)).toBe('Ctrl+C');
    expect(formatShortcut('redo', false)).toBe('Ctrl+Shift+Z / Ctrl+Y');
    expect(formatShortcut('goList', false)).toBe('G then L');
    expect(formatShortcut('goList', false, 'puis')).toBe('G puis L');
    expect(formatShortcut('copy', true)).toBe('⌘C');
    expect(withShortcutHint('Copy', 'copy', false)).toBe('Copy (Ctrl+C)');
    expect(withShortcutHint('Task List', 'goList', false)).toBe('Task List');
    expect(getShortcut('undo').scope).toBe('project');
  });
});
