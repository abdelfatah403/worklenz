import { useEffect, useState, useSyncExternalStore } from 'react';

// Full-screen phone views (an open chat) that need the bar out of the way while they are mounted.
let holds = 0;
const listeners = new Set<() => void>();

const changeHolds = (by: 1 | -1) => {
  holds += by;
  listeners.forEach(listener => listener());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Hides the phone bottom bar for as long as `active` is true. */
export const useHideMobileNav = (active: boolean): void => {
  useEffect(() => {
    if (!active) return;
    changeHolds(1);
    return () => changeHolds(-1);
  }, [active]);
};

export const useIsMobileNavHeld = (): boolean => useSyncExternalStore(subscribe, () => holds > 0);

// Taller than a browser toolbar sliding away, shorter than any on-screen keyboard.
const KEYBOARD_MIN_HEIGHT = 150;

const isTyping = () => {
  const element = document.activeElement as HTMLElement | null;
  return (
    !!element &&
    (element.isContentEditable || ['INPUT', 'TEXTAREA', 'IFRAME'].includes(element.tagName))
  );
};

/** True while the on-screen keyboard covers part of the page. */
export const useKeyboardOpen = (): boolean => {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    // The tallest view seen at each width, so turning the phone isn't taken for a keyboard.
    const tallest = new Map<number, number>([[window.innerWidth, window.innerHeight]]);
    const update = () => {
      const width = Math.round(viewport.width * viewport.scale);
      const height = viewport.height * viewport.scale; // unaffected by pinch zoom
      const full = Math.max(tallest.get(width) ?? 0, height);
      tallest.set(width, full);
      setOpen(full - height > KEYBOARD_MIN_HEIGHT && isTyping());
    };
    update();
    viewport.addEventListener('resize', update);
    return () => viewport.removeEventListener('resize', update);
  }, []);

  return open;
};
