import React from 'react';

export type StatusRingState = 'todo' | 'doing' | 'done';

/** A ring that fills as work moves: dashed, half, then a tick. Decorative: the status is also written out. */
export const StatusRing: React.FC<{ state: StatusRingState; size?: number }> = ({ state, size = 18 }) => (
  <svg
    className={`home-ring home-ring--${state}`}
    width={size}
    height={size}
    viewBox="0 0 18 18"
    aria-hidden
    focusable="false"
  >
    {state === 'done' ? (
      <>
        <circle cx="9" cy="9" r="8.1" fill="currentColor" />
        <path
          d="m5.6 9.2 2.3 2.3 4.5-4.8"
          fill="none"
          stroke="var(--home-panel)"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </>
    ) : (
      <circle
        cx="9"
        cy="9"
        r="7.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeDasharray={state === 'todo' ? '2.9 1.62' : undefined}
      />
    )}
    {state === 'doing' && <path d="M9 4.6a4.4 4.4 0 0 1 0 8.8z" fill="currentColor" />}
  </svg>
);
