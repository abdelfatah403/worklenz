import { KeyCombo, ShortcutKeyEvent, formatCombo, matchesCombo } from '@/utils/keyboard-shortcuts';

/**
 * The one list of keyboard shortcuts. The key handlers, the button tooltips and the "Keyboard
 * shortcuts" dialog all read it, so they cannot drift apart.
 *
 * `scope` says where a shortcut is live:
 *  - project:   anywhere in a project's Task List or Board
 *  - taskList:  the project Task List
 *  - reference: the Reference board (handled by the board itself; listed here for the dialog only)
 */

export type ShortcutScope = 'project' | 'taskList' | 'reference';
export type ShortcutGroup = 'clipboard' | 'selection' | 'edit' | 'fields' | 'view' | 'help' | 'reference';

export interface ShortcutDefinition {
  id: string;
  scope: ShortcutScope;
  group: ShortcutGroup;
  /** Any of these combos triggers the shortcut. */
  combos: KeyCombo[];
  /** Two keys pressed one after the other (e.g. G then L); `combos` is then empty. */
  sequence?: [string, string];
  /** i18n key in the `clipboard` namespace, and its English text. */
  labelKey: string;
  defaultLabel: string;
}

const def = (
  id: string,
  scope: ShortcutScope,
  group: ShortcutGroup,
  combos: KeyCombo[],
  defaultLabel: string,
  sequence?: [string, string]
): ShortcutDefinition => ({ id, scope, group, combos, sequence, labelKey: `shortcuts.items.${id}`, defaultLabel });

export const SHORTCUTS = [
  // Clipboard and undo
  def('copy', 'taskList', 'clipboard', [{ key: 'c', mod: true }], 'Copy the selected tasks'),
  def('cut', 'taskList', 'clipboard', [{ key: 'x', mod: true }], 'Cut the selected tasks'),
  def('paste', 'taskList', 'clipboard', [{ key: 'v', mod: true }], 'Paste into the focused group'),
  def('duplicate', 'taskList', 'clipboard', [{ key: 'd', mod: true }], 'Duplicate the selected tasks'),
  def('undo', 'project', 'clipboard', [{ key: 'z', mod: true }], 'Undo the last action'),
  def('redo', 'project', 'clipboard', [{ key: 'z', mod: true, shift: true }, { key: 'y', mod: true }], 'Redo'),

  // Selection and navigation
  def('moveDown', 'taskList', 'selection', [{ key: 'ArrowDown' }], 'Move to the next task'),
  def('moveUp', 'taskList', 'selection', [{ key: 'ArrowUp' }], 'Move to the previous task'),
  def('extendDown', 'taskList', 'selection', [{ key: 'ArrowDown', shift: true }], 'Extend the selection down'),
  def('extendUp', 'taskList', 'selection', [{ key: 'ArrowUp', shift: true }], 'Extend the selection up'),
  def('toggleSelect', 'taskList', 'selection', [{ key: 'Space' }], 'Select or unselect the focused task'),
  def('selectAll', 'taskList', 'selection', [{ key: 'a', mod: true }], 'Select all visible tasks'),
  def('first', 'taskList', 'selection', [{ key: 'Home' }], 'Go to the first task'),
  def('last', 'taskList', 'selection', [{ key: 'End' }], 'Go to the last task'),
  def('collapse', 'taskList', 'selection', [{ key: 'ArrowLeft' }], 'Collapse the subtasks or the group'),
  def('expand', 'taskList', 'selection', [{ key: 'ArrowRight' }], 'Expand the subtasks or the group'),
  def('open', 'taskList', 'selection', [{ key: 'Enter' }], 'Open the focused task'),
  def('escape', 'taskList', 'selection', [{ key: 'Escape' }], 'Clear the selection, then the clipboard'),

  // Create and edit
  def('newTask', 'taskList', 'edit', [{ key: 'n' }, { key: 'Enter', mod: true }], 'New task in the focused group'),
  def('newSubtask', 'taskList', 'edit', [{ key: 'n', shift: true }], 'New subtask of the focused task'),
  def('rename', 'taskList', 'edit', [{ key: 'F2' }], 'Rename the focused task'),
  def('delete', 'taskList', 'edit', [{ key: 'Delete' }, { key: 'Backspace' }], 'Delete the selected tasks'),

  // Quick fields
  def('status', 'taskList', 'fields', [{ key: 's' }], 'Change status'),
  def('priority', 'taskList', 'fields', [{ key: 'p' }], 'Change priority'),
  def('phase', 'taskList', 'fields', [{ key: 'h' }], 'Change phase'),
  def('assignees', 'taskList', 'fields', [{ key: 'a' }], 'Assign members'),
  def('assignMe', 'taskList', 'fields', [{ key: 'm' }], 'Assign to me'),
  def('labels', 'taskList', 'fields', [{ key: 'l' }], 'Add labels'),
  def('dueDate', 'taskList', 'fields', [{ key: 'd' }], 'Set due date'),

  // View
  def('search', 'taskList', 'view', [{ key: 'Slash' }], 'Search tasks'),
  def('goList', 'project', 'view', [], 'Go to the Task List', ['g', 'l']),
  def('goBoard', 'project', 'view', [], 'Go to the Board', ['g', 'b']),
  def('nextTab', 'project', 'view', [{ key: 'ArrowRight', mod: true, alt: true }], 'Next project tab'),
  def('previousTab', 'project', 'view', [{ key: 'ArrowLeft', mod: true, alt: true }], 'Previous project tab'),

  // Help
  def('help', 'project', 'help', [{ key: 'Slash', shift: true }], 'Show keyboard shortcuts'),

  // Reference board (the board's own handler; listed for the dialog)
  def('refCopy', 'reference', 'reference', [{ key: 'c', mod: true }], 'Copy the selected items'),
  def('refCut', 'reference', 'reference', [{ key: 'x', mod: true }], 'Cut the selected items'),
  def('refPaste', 'reference', 'reference', [{ key: 'v', mod: true }], 'Paste items or pictures'),
  def('refDuplicate', 'reference', 'reference', [{ key: 'd', mod: true }], 'Duplicate the selected items'),
  def('refSelectAll', 'reference', 'reference', [{ key: 'a', mod: true }], 'Select all items'),
  def('refUndo', 'reference', 'reference', [{ key: 'z', mod: true }], 'Undo'),
  def('refRedo', 'reference', 'reference', [{ key: 'z', mod: true, shift: true }, { key: 'y', mod: true }], 'Redo'),
  def('refDelete', 'reference', 'reference', [{ key: 'Delete' }, { key: 'Backspace' }], 'Delete the selected items'),
  def('refEraser', 'reference', 'reference', [{ key: 'e' }], 'Eraser tool'),
  def('refPan', 'reference', 'reference', [{ key: 'Space' }], 'Hold to pan the board'),
  def('refEscape', 'reference', 'reference', [{ key: 'Escape' }], 'Clear the selection and go back to the Select tool'),
] as const satisfies readonly ShortcutDefinition[];

export type ShortcutId = (typeof SHORTCUTS)[number]['id'];

export const SHORTCUT_GROUPS: Array<{ group: ShortcutGroup; labelKey: string; defaultLabel: string }> = [
  { group: 'clipboard', labelKey: 'shortcuts.groups.clipboard', defaultLabel: 'Clipboard and undo' },
  { group: 'selection', labelKey: 'shortcuts.groups.selection', defaultLabel: 'Selection and navigation' },
  { group: 'edit', labelKey: 'shortcuts.groups.edit', defaultLabel: 'Create and edit' },
  { group: 'fields', labelKey: 'shortcuts.groups.fields', defaultLabel: 'Quick fields on the selected tasks' },
  { group: 'view', labelKey: 'shortcuts.groups.view', defaultLabel: 'View' },
  { group: 'help', labelKey: 'shortcuts.groups.help', defaultLabel: 'Help' },
  { group: 'reference', labelKey: 'shortcuts.groups.reference', defaultLabel: 'Reference board' },
];

const BY_ID = new Map<string, ShortcutDefinition>(SHORTCUTS.map(shortcut => [shortcut.id, shortcut]));

export const getShortcut = (id: ShortcutId): ShortcutDefinition => BY_ID.get(id) as ShortcutDefinition;

/** "Ctrl+C", "G then L", "Ctrl+Shift+Z / Ctrl+Y" */
export const formatShortcut = (id: ShortcutId, isMac?: boolean, thenWord = 'then'): string => {
  const shortcut = getShortcut(id);
  if (shortcut.sequence) return shortcut.sequence.map(key => key.toUpperCase()).join(` ${thenWord} `);
  return shortcut.combos.map(combo => formatCombo(combo, isMac)).join(' / ');
};

/** Tooltip text with its shortcut: "Copy (Ctrl+C)". */
export const withShortcutHint = (label: string, id: ShortcutId, isMac?: boolean): string => {
  const shortcut = getShortcut(id);
  if (shortcut.sequence || !shortcut.combos.length) return label;
  return `${label} (${formatCombo(shortcut.combos[0], isMac)})`;
};

/** The shortcut of the given scopes that this key event triggers (first match in registry order). */
export const findShortcut = (
  event: ShortcutKeyEvent,
  scopes: ShortcutScope[],
  isAvailable: (id: ShortcutId) => boolean = () => true
): ShortcutId | null => {
  for (const shortcut of SHORTCUTS) {
    if (!scopes.includes(shortcut.scope) || shortcut.sequence) continue;
    if (!isAvailable(shortcut.id)) continue;
    if (shortcut.combos.some(combo => matchesCombo(event, combo))) return shortcut.id;
  }
  return null;
};

/** The sequence shortcut completed by `second` after `first` (e.g. "g" then "l"). */
export const findSequenceShortcut = (
  first: string,
  second: string,
  scopes: ShortcutScope[]
): ShortcutId | null => {
  for (const shortcut of SHORTCUTS) {
    if (!shortcut.sequence || !scopes.includes(shortcut.scope)) continue;
    if (shortcut.sequence[0] === first && shortcut.sequence[1] === second) return shortcut.id;
  }
  return null;
};

/** Keys that start a sequence in the given scopes. */
export const sequencePrefixes = (scopes: ShortcutScope[]): Set<string> =>
  new Set(
    SHORTCUTS.filter(shortcut => shortcut.sequence && scopes.includes(shortcut.scope)).map(
      shortcut => (shortcut.sequence as [string, string])[0]
    )
  );

/**
 * Combos the browser keeps for itself. A shortcut must never use one of them: the page cannot
 * (or should not) take them over.
 */
export const BROWSER_RESERVED: KeyCombo[] = [
  { key: 't', mod: true },
  { key: 'w', mod: true },
  { key: 'n', mod: true },
  { key: 'r', mod: true },
  { key: 'l', mod: true },
  { key: 'q', mod: true },
  { key: 'p', mod: true },
  { key: 's', mod: true },
  { key: 'f', mod: true },
  { key: 'h', mod: true },
  { key: 'j', mod: true },
  { key: 't', mod: true, shift: true },
  { key: 'n', mod: true, shift: true },
  { key: 'w', mod: true, shift: true },
  { key: 'Tab', mod: true },
];
