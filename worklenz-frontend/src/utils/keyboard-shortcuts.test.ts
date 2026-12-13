import { describe, expect, it } from 'vitest';
import {
  formatCombo,
  isEditableTarget,
  isOverlayOpen,
  matchesCombo,
  physicalKeyName,
  shortcutLetter,
} from './keyboard-shortcuts';

describe('physical key matching', () => {
  it('reads the Latin letter from the key position on a non-Latin layout', () => {
    // Arabic layout: the C key types "ؤ", the V key types "ر", the Z key types "ئ"
    expect(shortcutLetter({ key: 'ؤ', code: 'KeyC' })).toBe('c');
    expect(physicalKeyName({ key: 'ر', code: 'KeyV' })).toBe('v');
    expect(matchesCombo({ key: 'ئ', code: 'KeyZ', ctrlKey: true }, { key: 'z', mod: true })).toBe(true);
    // Russian layout: the X key types "ч"
    expect(matchesCombo({ key: 'ч', code: 'KeyX', metaKey: true }, { key: 'x', mod: true })).toBe(true);
    // AZERTY: the physical Q position (KeyA) types "q" but is still "a" for shortcuts
    expect(physicalKeyName({ key: 'q', code: 'KeyA' })).toBe('a');
  });

  it('falls back to the typed key when no physical key is reported', () => {
    expect(shortcutLetter({ key: 'C' })).toBe('c');
    expect(physicalKeyName({ key: ' ' })).toBe('space');
    expect(physicalKeyName({ key: '?' })).toBe('slash');
    expect(physicalKeyName({ key: 'Escape' })).toBe('escape');
  });

  it('names special keys by position', () => {
    expect(physicalKeyName({ key: 'ظ', code: 'Slash' })).toBe('slash');
    expect(physicalKeyName({ key: 'ArrowDown', code: 'ArrowDown' })).toBe('arrowdown');
    expect(physicalKeyName({ key: 'Enter', code: 'NumpadEnter' })).toBe('enter');
    expect(physicalKeyName({ key: '1', code: 'Digit1' })).toBe('1');
    expect(physicalKeyName({ key: 'F2', code: 'F2' })).toBe('f2');
  });

  it('requires exactly the listed modifiers (Cmd counts as Ctrl)', () => {
    const copy = { key: 'c', mod: true };
    expect(matchesCombo({ key: 'c', code: 'KeyC', ctrlKey: true }, copy)).toBe(true);
    expect(matchesCombo({ key: 'c', code: 'KeyC', metaKey: true }, copy)).toBe(true);
    expect(matchesCombo({ key: 'c', code: 'KeyC' }, copy)).toBe(false);
    expect(matchesCombo({ key: 'C', code: 'KeyC', ctrlKey: true, shiftKey: true }, copy)).toBe(false);
    expect(matchesCombo({ key: 'c', code: 'KeyC', ctrlKey: true, altKey: true }, copy)).toBe(false);
    expect(matchesCombo({ key: 's', code: 'KeyS' }, { key: 's' })).toBe(true);
    expect(matchesCombo({ key: 's', code: 'KeyS', ctrlKey: true }, { key: 's' })).toBe(false);
  });
});

describe('isEditableTarget', () => {
  const el = (html: string) => {
    const host = document.createElement('div');
    host.innerHTML = html;
    return host.firstElementChild;
  };

  it('treats text entry elements as editable', () => {
    expect(isEditableTarget(el('<input />'))).toBe(true);
    expect(isEditableTarget(el('<input type="search" />'))).toBe(true);
    expect(isEditableTarget(el('<textarea></textarea>'))).toBe(true);
    expect(isEditableTarget(el('<select></select>'))).toBe(true);
    expect(isEditableTarget(el('<div contenteditable="true"></div>'))).toBe(true);
  });

  it('does not treat buttons, checkboxes or plain elements as editable', () => {
    expect(isEditableTarget(el('<input type="checkbox" />'))).toBe(false);
    expect(isEditableTarget(el('<button></button>'))).toBe(false);
    expect(isEditableTarget(el('<div></div>'))).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });
});

describe('formatCombo', () => {
  it('writes Ctrl combos on Windows / Linux and symbols on macOS', () => {
    expect(formatCombo({ key: 'c', mod: true }, false)).toBe('Ctrl+C');
    expect(formatCombo({ key: 'z', mod: true, shift: true }, false)).toBe('Ctrl+Shift+Z');
    expect(formatCombo({ key: 'ArrowRight', mod: true, alt: true }, false)).toBe('Ctrl+Alt+→');
    expect(formatCombo({ key: 'c', mod: true }, true)).toBe('⌘C');
    expect(formatCombo({ key: 'z', mod: true, shift: true }, true)).toBe('⌘⇧Z');
  });

  it('names special keys', () => {
    expect(formatCombo({ key: 'Slash', shift: true }, false)).toBe('?');
    expect(formatCombo({ key: 'Slash' }, false)).toBe('/');
    expect(formatCombo({ key: 'Escape' }, false)).toBe('Esc');
    expect(formatCombo({ key: 'F2' }, false)).toBe('F2');
    expect(formatCombo({ key: 'ArrowDown', shift: true }, false)).toBe('Shift+↓');
  });
});

describe('isOverlayOpen', () => {
  it('detects an open modal or drawer', () => {
    expect(isOverlayOpen()).toBe(false);
    const drawer = document.createElement('div');
    drawer.className = 'ant-drawer ant-drawer-open';
    document.body.appendChild(drawer);
    expect(isOverlayOpen()).toBe(true);
    drawer.remove();
    const wrap = document.createElement('div');
    wrap.className = 'ant-modal-wrap';
    wrap.innerHTML = '<div class="ant-modal"></div>';
    document.body.appendChild(wrap);
    expect(isOverlayOpen()).toBe(true);
    wrap.setAttribute('style', 'display: none;');
    expect(isOverlayOpen()).toBe(false);
    wrap.remove();
  });
});
