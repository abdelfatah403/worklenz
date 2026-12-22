import React, { useEffect, useRef } from 'react';

interface StickyColumnHeaderProps {
  /** The element that scrolls the list; the header follows its sideways position. */
  scroller: HTMLElement | null;
  children: React.ReactNode;
}

/**
 * One row of column titles for the whole task list, fixed at the top of the list's card while the
 * rows scroll under it. It sits outside the scrolling list, so it mirrors the list's sideways
 * position, and a wheel over it scrolls the list.
 */
export const StickyColumnHeader: React.FC<StickyColumnHeaderProps> = ({ scroller, children }) => {
  const viewportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!scroller) return;
    const sync = () => {
      if (viewportRef.current && viewportRef.current.scrollLeft !== scroller.scrollLeft) {
        viewportRef.current.scrollLeft = scroller.scrollLeft;
      }
    };
    sync();
    scroller.addEventListener('scroll', sync, { passive: true });
    return () => scroller.removeEventListener('scroll', sync);
  }, [scroller]);

  return (
    <div
      className="tl-sticky-columns"
      onWheel={event => {
        scroller?.scrollBy({ left: event.deltaX, top: event.deltaY });
      }}
    >
      <div ref={viewportRef} className="tl-sticky-columns__viewport tl-group-card-columns">
        <div style={{ minWidth: 'max-content' }}>{children}</div>
      </div>
    </div>
  );
};
