import { RefObject, useLayoutEffect, useState } from 'react';

/**
 * Height that takes an element of the project page down to the bottom of the screen, so it can
 * scroll inside itself. Null until measured. `key` re-measures when the element is swapped.
 */
export const useFillScreenHeight = (
  ref: RefObject<HTMLElement | null>,
  {
    enabled = true,
    minHeight = 320,
    bottomGap = 16,
    key,
  }: { enabled?: boolean; minHeight?: number; bottomGap?: number; key?: unknown } = {}
): number | null => {
  const [height, setHeight] = useState<number | null>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!enabled || !element) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const top = element.getBoundingClientRect().top + window.scrollY;
        setHeight(Math.max(minHeight, Math.round(window.innerHeight - top - bottomGap)));
      });
    };
    measure();
    window.addEventListener('resize', measure);
    // Whatever sits above can change height (wrapping, banners, search, loading) or appear later,
    // which makes the page itself taller
    const observer = new ResizeObserver(measure);
    observer.observe(document.body);
    for (let node: Element | null = element; node && node !== document.body; node = node.parentElement) {
      for (let above = node.previousElementSibling; above; above = above.previousElementSibling) {
        observer.observe(above);
      }
    }
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', measure);
      observer.disconnect();
    };
  }, [ref, enabled, minHeight, bottomGap, key]);

  return height;
};
