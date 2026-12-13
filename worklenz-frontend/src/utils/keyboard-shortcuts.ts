/**
 * Shared keyboard helpers for app shortcuts (task list, board, reference board).
 *
 * Shortcuts are matched by PHYSICAL key (`event.code`), not by the typed character: on an Arabic,
 * Russian or similar layout Ctrl+C types "ؤ", so matching `event.key === 'c'` never fires.
 */

/**
 * The Latin letter of the pressed key, from its physical position when the
 * browser reports one. `key` alone is the typed character, which on an Arabic,
 * Russian or similar layout is not "c"/"v"/"x", so Ctrl+C would never match.
 */
export const shortcutLetter = (e: { key: string; code?: string }): string => {
  const match = /^Key([A-Z])$/.exec(e.code ?? '');
  return match ? match[1].toLowerCase() : e.key.toLowerCase();
};

/** True when keystrokes on this element are text entry, not shortcuts. */
export const isEditableTarget = (el: Element | null): boolean => {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    return !['button', 'checkbox', 'radio', 'range', 'color', 'file', 'submit', 'reset'].includes(type);
  }
  return (el as HTMLElement).isContentEditable === true || el.getAttribute('contenteditable') === 'true';
};

export interface KeyCombo {
  /**
   * Physical key: a letter ("c"), a digit, or a named key ("ArrowUp", "Enter", "Escape", "Delete",
   * "Backspace", "Space", "Home", "End", "F2", "Slash").
   */
  key: string;
  /** Ctrl on Windows/Linux, Cmd on macOS. */
  mod?: boolean;
  shift?: boolean;
  alt?: boolean;
}

export interface ShortcutKeyEvent {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
}

const CODE_NAMES: Record<string, string> = {
  Space: 'space',
  Slash: 'slash',
  NumpadEnter: 'enter',
};

/** Layout-independent name of the pressed key, lower-cased ("c", "arrowup", "slash", "f2"...). */
export const physicalKeyName = (e: ShortcutKeyEvent): string => {
  const code = e.code ?? '';
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1].toLowerCase();
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit) return digit[1];
  if (CODE_NAMES[code]) return CODE_NAMES[code];
  if (code) return code.toLowerCase();
  // No physical key reported (some virtual keyboards, tests): fall back to the typed key.
  if (e.key === ' ') return 'space';
  if (e.key === '/' || e.key === '?') return 'slash';
  return e.key.toLowerCase();
};

export const matchesCombo = (e: ShortcutKeyEvent, combo: KeyCombo): boolean => {
  const mod = !!(e.ctrlKey || e.metaKey);
  return (
    physicalKeyName(e) === combo.key.toLowerCase() &&
    mod === !!combo.mod &&
    !!e.shiftKey === !!combo.shift &&
    !!e.altKey === !!combo.alt
  );
};

export const isMacPlatform = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ||
    navigator.platform ||
    '';
  return /mac|iphone|ipad/i.test(platform);
};

const KEY_LABELS: Record<string, string> = {
  arrowup: '↑',
  arrowdown: '↓',
  arrowleft: '←',
  arrowright: '→',
  escape: 'Esc',
  enter: 'Enter',
  delete: 'Delete',
  backspace: 'Backspace',
  space: 'Space',
  home: 'Home',
  end: 'End',
  slash: '/',
};

/** "Ctrl+Shift+Z" / "⌘⇧Z" — for tooltips and the shortcuts dialog. */
export const formatCombo = (combo: KeyCombo, isMac = isMacPlatform()): string => {
  const keyName = combo.key.toLowerCase();
  // Shift+/ is written "?" on every layout people read it on.
  if (keyName === 'slash' && combo.shift && !combo.mod && !combo.alt) return '?';
  const key = KEY_LABELS[keyName] ?? (keyName.length === 1 ? keyName.toUpperCase() : combo.key);
  if (isMac) {
    return `${combo.mod ? '⌘' : ''}${combo.alt ? '⌥' : ''}${combo.shift ? '⇧' : ''}${key}`;
  }
  return [combo.mod ? 'Ctrl' : '', combo.alt ? 'Alt' : '', combo.shift ? 'Shift' : '', key]
    .filter(Boolean)
    .join('+');
};

/** A modal, drawer or popup picker is open: list shortcuts stay out of the way (Esc excepted). */
export const isOverlayOpen = (doc: Document = document): boolean =>
  !!doc.querySelector(
    '.ant-modal-wrap:not([style*="display: none"]) .ant-modal, .ant-drawer.ant-drawer-open, .ant-image-preview-root'
  );
