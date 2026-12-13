import { useEffect, useRef } from 'react';
import { isEditableTarget, isOverlayOpen, physicalKeyName } from '@/utils/keyboard-shortcuts';
import {
  ShortcutId,
  ShortcutScope,
  findSequenceShortcut,
  findShortcut,
  sequencePrefixes,
} from './shortcuts-registry';

/**
 * Return `false` from a handler to say "not handled": the key then keeps its normal browser
 * behaviour (for example Ctrl+C with nothing selected still copies highlighted text).
 */
export type ShortcutHandler = (event: KeyboardEvent) => boolean | void;
export type ShortcutHandlers = Partial<Record<ShortcutId, ShortcutHandler>>;

export interface UseShortcutsOptions {
  scopes: ShortcutScope[];
  handlers: ShortcutHandlers;
  /** Turns the whole set off (wrong tab, nothing loaded...). */
  enabled?: boolean;
  /** Read-only (guest, "View as"): only the shortcuts listed here still work. */
  readOnly?: boolean;
  readOnlyAllowed?: ShortcutId[];
}

/** How long the second key of "G then L" may take. */
export const SEQUENCE_TIMEOUT_MS = 1200;

/** Shortcuts that change nothing: they stay available to read-only users. */
export const READ_ONLY_SHORTCUTS: ShortcutId[] = [
  'moveDown', 'moveUp', 'first', 'last', 'collapse', 'expand', 'open', 'escape', 'search',
  'goList', 'goBoard', 'nextTab', 'previousTab', 'help',
];

interface DispatchContext {
  scopes: ShortcutScope[];
  handlers: ShortcutHandlers;
  readOnly: boolean;
  readOnlyAllowed: ShortcutId[];
  /** Pending first key of a sequence, and when it was pressed. */
  pending: { key: string; at: number } | null;
  overlayOpen: boolean;
}

/**
 * Decides what a key press does. Pure (no DOM, no timers) so it is tested directly:
 * returns the shortcut to run, and the sequence state to remember.
 */
export const resolveShortcut = (
  event: KeyboardEvent,
  ctx: DispatchContext,
  now: number
): { id: ShortcutId | null; pending: DispatchContext['pending'] } => {
  const allowed = (id: ShortcutId) =>
    !!ctx.handlers[id] && (!ctx.readOnly || ctx.readOnlyAllowed.includes(id));

  // Typing in a field is never a shortcut.
  if (isEditableTarget(event.target as Element | null)) return { id: null, pending: null };
  if (event.isComposing) return { id: null, pending: null };

  // With a dialog, drawer or picker open, only Esc is ours (and the dialog usually takes it first).
  if (ctx.overlayOpen) {
    const id = findShortcut(event, ctx.scopes, candidate => candidate === 'escape' && allowed(candidate));
    return { id, pending: null };
  }

  const plain = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
  const key = physicalKeyName(event);

  if (ctx.pending && now - ctx.pending.at <= SEQUENCE_TIMEOUT_MS && plain) {
    const id = findSequenceShortcut(ctx.pending.key, key, ctx.scopes);
    if (id && allowed(id)) return { id, pending: null };
  }

  if (plain && sequencePrefixes(ctx.scopes).has(key)) {
    // "g" alone does nothing yet: wait for the second key.
    return { id: null, pending: { key, at: now } };
  }

  return { id: findShortcut(event, ctx.scopes, allowed), pending: null };
};

/** Listens for the registry's shortcuts of the given scopes and runs the matching handler. */
export const useShortcuts = ({
  scopes,
  handlers,
  enabled = true,
  readOnly = false,
  readOnlyAllowed = READ_ONLY_SHORTCUTS,
}: UseShortcutsOptions): void => {
  const latest = useRef({ scopes, handlers, readOnly, readOnlyAllowed });
  latest.current = { scopes, handlers, readOnly, readOnlyAllowed };
  const pending = useRef<DispatchContext['pending']>(null);

  useEffect(() => {
    if (!enabled) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const result = resolveShortcut(
        event,
        { ...latest.current, pending: pending.current, overlayOpen: isOverlayOpen() },
        Date.now()
      );
      pending.current = result.pending;
      if (!result.id) return;
      const handled = latest.current.handlers[result.id]?.(event);
      if (handled !== false) event.preventDefault();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
};
