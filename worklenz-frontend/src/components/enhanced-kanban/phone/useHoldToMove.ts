import { RefObject, useCallback, useEffect, useRef, useState } from 'react';

export interface HeldCard {
  taskId: string;
  groupId: string;
  /** `dragging` while the finger is down, `picking` once it let go without choosing a column. */
  mode: 'dragging' | 'picking';
  /** The column target under the finger. */
  overGroupId: string | null;
  /** Where in its own column the card would land. */
  overIndex: number | null;
  /** Size of the card, for its floating copy. */
  width: number;
}

interface UseHoldToMoveOptions {
  boardRef: RefObject<HTMLElement | null>;
  enabled: boolean;
  onDropOnGroup: (taskId: string, groupId: string, targetGroupId: string) => void;
  onReorder: (taskId: string, groupId: string, index: number) => void;
}

const HOLD_MS = 380;
/** A finger that moves further than this before the hold is scrolling. */
const HOLD_TOLERANCE = 10;
const EDGE = 70;
const SIDE_EDGE = 44;
const SCROLL_SPEED = 9;

/**
 * Hold a card, then drag it onto a column target or up and down its own column. Pointer events,
 * because the browser's own drag and drop doesn't exist for touch.
 *
 * Markup it relies on: `[data-kb-card]` inside `[data-kb-column]`, and `[data-kb-target]` for the
 * targets. The floating copy of the card must not take pointer events.
 */
export const useHoldToMove = ({
  boardRef,
  enabled,
  onDropOnGroup,
  onReorder,
}: UseHoldToMoveOptions) => {
  const [held, setHeld] = useState<HeldCard | null>(null);
  const heldRef = useRef<HeldCard | null>(null);
  const floatRef = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onDropOnGroup, onReorder });
  callbacks.current = { onDropOnGroup, onReorder };

  const update = useCallback((next: HeldCard | null) => {
    heldRef.current = next;
    setHeld(next);
  }, []);

  useEffect(() => {
    const board = boardRef.current;
    if (!board || !enabled) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    let press: { id: number; x: number; y: number; card: HTMLElement } | null = null;
    let point = { x: 0, y: 0 };
    let grab = { x: 0, y: 0 };
    let hasMoved = false;
    let ignoreClick = false;

    const column = () =>
      board.querySelector<HTMLElement>(`[data-kb-column='${heldRef.current?.groupId}']`);

    const placeFloat = () => {
      if (!floatRef.current) return;
      // Small over the targets, so they stay readable
      const panel = document.querySelector('.pb-move');
      const isOverPanel = !!panel && point.y > panel.getBoundingClientRect().top;
      floatRef.current.style.transformOrigin = `${grab.x}px ${grab.y}px`;
      floatRef.current.style.transform = `translate(${point.x - grab.x}px, ${point.y - grab.y - (isOverPanel ? 56 : 0)}px) rotate(-2deg) scale(${isOverPanel ? 0.45 : 1})`;
    };

    /** What the finger is over: a column target, or a place between the cards. */
    const readTarget = () => {
      const current = heldRef.current;
      if (!current) return;
      const element = document.elementFromPoint(point.x, point.y);
      const overGroupId =
        element?.closest('[data-kb-target]')?.getAttribute('data-kb-target') ?? null;
      let overIndex: number | null = null;
      if (!overGroupId && hasMoved && element?.closest('[data-kb-column]')) {
        const cards = [...(column()?.querySelectorAll<HTMLElement>('[data-kb-card]') ?? [])];
        overIndex = cards.filter(card => {
          const rect = card.getBoundingClientRect();
          return rect.top + rect.height / 2 < point.y;
        }).length;
      }
      if (overGroupId !== current.overGroupId || overIndex !== current.overIndex) {
        update({ ...current, overGroupId, overIndex });
      }
    };

    /** While dragging: keeps the column scrolling when the finger is near its top or bottom. */
    const tick = () => {
      if (heldRef.current?.mode !== 'dragging') return;
      const list = column();
      if (list && hasMoved && !heldRef.current.overGroupId) {
        const { top } = list.getBoundingClientRect();
        const bottom =
          document.querySelector('.pb-move')?.getBoundingClientRect().top ?? window.innerHeight;
        if (point.y < top + EDGE) list.scrollTop -= SCROLL_SPEED;
        else if (point.y > bottom - EDGE && point.y < bottom) list.scrollTop += SCROLL_SPEED;
      }
      // More columns than fit: the row of targets scrolls at its ends
      const targets = document.querySelector<HTMLElement>('.pb-move__targets');
      if (targets && point.y > targets.getBoundingClientRect().top) {
        if (point.x < SIDE_EDGE) targets.scrollLeft -= SCROLL_SPEED / 2;
        else if (point.x > window.innerWidth - SIDE_EDGE) targets.scrollLeft += SCROLL_SPEED / 2;
      }
      placeFloat();
      readTarget();
      frame = requestAnimationFrame(tick);
    };

    const lift = () => {
      if (!press) return;
      const { card } = press;
      const rect = card.getBoundingClientRect();
      const groupId = card.closest('[data-kb-column]')?.getAttribute('data-kb-column');
      const taskId = card.getAttribute('data-kb-card');
      if (!groupId || !taskId) return;
      grab = { x: point.x - rect.left, y: point.y - rect.top };
      hasMoved = false;
      ignoreClick = true;
      navigator.vibrate?.(15);
      update({
        taskId,
        groupId,
        mode: 'dragging',
        overGroupId: null,
        overIndex: null,
        width: rect.width,
      });
      frame = requestAnimationFrame(tick);
    };

    const stop = () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      press = null;
    };

    const onPointerDown = (event: PointerEvent) => {
      ignoreClick = false;
      if (!event.isPrimary || event.button !== 0 || heldRef.current) return;
      const card = (event.target as HTMLElement).closest<HTMLElement>('[data-kb-card]');
      if (!card) return;
      press = { id: event.pointerId, x: event.clientX, y: event.clientY, card };
      point = { x: event.clientX, y: event.clientY };
      timer = setTimeout(lift, HOLD_MS);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.id) return;
      point = { x: event.clientX, y: event.clientY };
      const distance = Math.hypot(point.x - press.x, point.y - press.y);
      if (heldRef.current?.mode === 'dragging') {
        if (distance > HOLD_TOLERANCE) hasMoved = true;
      } else if (distance > HOLD_TOLERANCE) {
        stop();
      }
    };

    const onPointerUp = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.id) return;
      readTarget();
      const current = heldRef.current;
      const isOnPanel = !!document.elementFromPoint(point.x, point.y)?.closest('.pb-move');
      stop();
      if (current?.mode !== 'dragging') return;
      if (current.overGroupId) {
        update(null);
        if (current.overGroupId !== current.groupId) {
          callbacks.current.onDropOnGroup(current.taskId, current.groupId, current.overGroupId);
        }
      } else if (current.overIndex !== null) {
        update(null);
        callbacks.current.onReorder(current.taskId, current.groupId, current.overIndex);
      } else if (hasMoved && !isOnPanel) {
        update(null);
      } else {
        // Held and let go, or let go between the targets: they stay, to tap one
        update({ ...current, mode: 'picking' });
      }
    };

    // The browser took the touch over for scrolling
    const onPointerCancel = () => {
      stop();
      if (heldRef.current?.mode === 'dragging') update(null);
    };

    // Only a non-passive listener can keep the page still under a lifted card
    const onTouchMove = (event: TouchEvent) => {
      if (heldRef.current?.mode === 'dragging') event.preventDefault();
    };

    const onContextMenu = (event: Event) => {
      if ((event.target as HTMLElement).closest('[data-kb-card]')) event.preventDefault();
    };

    // Letting go of a card must not also open it
    const onClick = (event: MouseEvent) => {
      if (!ignoreClick) return;
      ignoreClick = false;
      event.preventDefault();
      event.stopPropagation();
    };

    board.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    board.addEventListener('touchmove', onTouchMove, { passive: false });
    board.addEventListener('contextmenu', onContextMenu);
    board.addEventListener('click', onClick, true);
    return () => {
      stop();
      board.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      board.removeEventListener('touchmove', onTouchMove);
      board.removeEventListener('contextmenu', onContextMenu);
      board.removeEventListener('click', onClick, true);
    };
  }, [boardRef, enabled, update]);

  const release = useCallback(() => update(null), [update]);

  return { held, floatRef, release };
};
