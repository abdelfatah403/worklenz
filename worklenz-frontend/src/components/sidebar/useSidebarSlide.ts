import { useCallback, useLayoutEffect, useRef } from 'react';

const SLIDE: KeyframeAnimationOptions = {
  duration: 220,
  easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
};

/** The page beside the sidebar (section-shell.css). */
const pageBeside = (sidebar: HTMLElement) =>
  sidebar.parentElement?.querySelector<HTMLElement>(':scope > .section-shell__content');

const iconsIn = (sidebar: HTMLElement) =>
  sidebar.querySelectorAll<HTMLElement>('.sidebar-item__icon, .sidebar__toggle');

/**
 * Makes opening and collapsing smooth. The layout changes once, up front; after that the page and
 * the icons only move with transforms from where they were, which stays smooth even when the page
 * is full of tables and charts. Call `rememberPlaces` right before toggling.
 */
export const useSidebarSlide = (collapsed: boolean) => {
  const ref = useRef<HTMLElement>(null);
  const placesRef = useRef<Map<HTMLElement, DOMRect> | null>(null);
  const slidesRef = useRef<Animation[]>([]);

  // Places include any slide still going on, so toggling halfway carries on from there.
  const rememberPlaces = useCallback(() => {
    const sidebar = ref.current;
    if (!sidebar) return;
    const page = pageBeside(sidebar);
    const elements = [...(page ? [page] : []), ...iconsIn(sidebar)];
    placesRef.current = new Map(
      elements.map(element => [element, element.getBoundingClientRect()])
    );
  }, []);

  useLayoutEffect(() => {
    const sidebar = ref.current;
    const places = placesRef.current;
    placesRef.current = null;
    slidesRef.current.forEach(slide => slide.cancel());
    slidesRef.current = [];
    if (!sidebar || !places) return;
    if (!sidebar.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    const page = pageBeside(sidebar);
    // Set before measuring, or starting to move would lay the page out a second time.
    if (page) page.style.willChange = 'transform';

    const moves = [...places].map(([element, before]) => {
      const after = element.getBoundingClientRect();
      return { element, x: before.left - after.left, y: before.top - after.top };
    });
    moves.forEach(({ element, x, y }) => {
      const isPage = element === page;
      // Only sideways: the page doesn't move up or down.
      const from = `translate(${x}px, ${isPage ? 0 : y}px)`;
      const slide = element.animate([{ transform: from }, { transform: 'none' }], SLIDE);
      slidesRef.current.push(slide);
      if (!isPage) return;
      // Coming in from the left, the page is short of the right side of the screen.
      page.style.boxShadow = x < 0 ? `${-x}px 0 0 ${getComputedStyle(page).backgroundColor}` : '';
      slide.onfinish = () => {
        page.style.boxShadow = '';
        page.style.willChange = '';
      };
    });
  }, [collapsed]);

  useLayoutEffect(() => () => slidesRef.current.forEach(slide => slide.cancel()), []);

  return { ref, rememberPlaces };
};
