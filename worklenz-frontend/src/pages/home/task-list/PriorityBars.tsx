import React from 'react';

const BARS = [
  { x: 0, y: 8, height: 6 },
  { x: 5.5, y: 4.5, height: 9.5 },
  { x: 11, y: 1, height: 13 },
];

/** Signal bars: one for low (0), two for medium (1), all three from high (2) up. */
export const PriorityBars: React.FC<{ level: number }> = ({ level }) => (
  <svg width="15" height="14" viewBox="0 0 15 14" aria-hidden focusable="false">
    {BARS.map(({ x, y, height }, index) => (
      <rect
        key={x}
        x={x}
        y={y}
        width="3.6"
        height={height}
        rx="1.2"
        fill="currentColor"
        opacity={index <= level ? 1 : 0.25}
      />
    ))}
  </svg>
);
