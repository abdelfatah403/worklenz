import { useCallback, useEffect, useRef } from 'react';
import type React from 'react';

const LONG_PRESS_MS = 420;
const MOVE_TOLERANCE_PX = 10;
const SWIPE_TRIGGER_PX = 56;
const SWIPE_MAX_PX = 76;

interface MessageGestures {
  onSwipeReply: () => void;
  onLongPress: () => void;
}

interface Gesture {
  pointerId: number;
  x: number;
  y: number;
  mode: 'pending' | 'swipe' | 'ignored';
  distance: number;
  canSwipe: boolean;
}

/**
 * Touch gestures for a message bubble: swipe right to reply, press and hold
 * for the actions. Mouse and pen input is left alone. The bubble needs
 * `touch-action: pan-y`, so vertical drags still scroll the thread.
 *
 * The bubble follows the finger through an inline transform; its parent gets
 * `--swipe` (0..1) for the reply hint.
 */
export const useMessageGestures = ({ onSwipeReply, onLongPress }: MessageGestures) => {
  const callbacks = useRef({ onSwipeReply, onLongPress });
  useEffect(() => {
    callbacks.current = { onSwipeReply, onLongPress };
  });

  const gesture = useRef<Gesture | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const lastInputWasTouch = useRef(false);
  const swallowClick = useRef(false);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const settle = (bubble: HTMLElement) => {
    window.clearTimeout(timer.current);
    gesture.current = null;
    bubble.style.transition = 'transform 0.18s ease-out';
    bubble.style.transform = '';
    bubble.parentElement?.style.setProperty('--swipe', '0');
  };

  const onPointerDown = (event: React.PointerEvent<HTMLElement>) => {
    swallowClick.current = false;
    lastInputWasTouch.current = event.pointerType === 'touch';
    if (!lastInputWasTouch.current || !event.isPrimary) return;

    const target = event.target as HTMLElement;
    gesture.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      mode: 'pending',
      distance: 0,
      // Dragging a voice clip's waveform seeks; it must not start a reply.
      canSwipe: !target.closest('[role="slider"]'),
    };
    if (target.closest('a')) return; // links keep the browser's own long-press
    const bubble = event.currentTarget;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (gesture.current?.mode !== 'pending') return;
      swallowClick.current = true; // lifting the finger must not also "tap"
      navigator.vibrate?.(12);
      settle(bubble);
      callbacks.current.onLongPress();
    }, LONG_PRESS_MS);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLElement>) => {
    const current = gesture.current;
    if (!current || current.pointerId !== event.pointerId || current.mode === 'ignored') return;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    const bubble = event.currentTarget;

    if (current.mode === 'pending') {
      if (Math.hypot(dx, dy) < MOVE_TOLERANCE_PX) return;
      window.clearTimeout(timer.current);
      current.mode = current.canSwipe && dx > Math.abs(dy) * 1.5 ? 'swipe' : 'ignored';
      if (current.mode === 'ignored') return;
      swallowClick.current = true;
      bubble.setPointerCapture?.(event.pointerId);
    }

    const distance = Math.min(SWIPE_MAX_PX, Math.max(0, dx - MOVE_TOLERANCE_PX));
    if (distance >= SWIPE_TRIGGER_PX && current.distance < SWIPE_TRIGGER_PX) {
      navigator.vibrate?.(12);
    }
    current.distance = distance;
    bubble.style.transition = 'none';
    bubble.style.transform = `translateX(${distance}px)`;
    bubble.parentElement?.style.setProperty(
      '--swipe',
      String(Math.min(1, distance / SWIPE_TRIGGER_PX))
    );
  };

  const onPointerUp = (event: React.PointerEvent<HTMLElement>) => {
    const current = gesture.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const replied = current.mode === 'swipe' && current.distance >= SWIPE_TRIGGER_PX;
    settle(event.currentTarget);
    if (replied) callbacks.current.onSwipeReply();
  };

  // The browser took over the touch to scroll the thread.
  const onPointerCancel = (event: React.PointerEvent<HTMLElement>) => {
    if (gesture.current) settle(event.currentTarget);
  };

  const onClickCapture = (event: React.MouseEvent<HTMLElement>) => {
    if (!swallowClick.current) return;
    swallowClick.current = false;
    event.preventDefault();
    event.stopPropagation();
  };

  return {
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onClickCapture },
    wasTouch: useCallback(() => lastInputWasTouch.current, []),
  };
};
