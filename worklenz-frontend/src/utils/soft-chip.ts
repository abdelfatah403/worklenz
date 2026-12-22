import type { CSSProperties } from 'react';

/**
 * A soft chip in a given color: a light tint of it behind darker text of the same hue.
 * Dark mode is handled by the `soft-chip` class (index.css), which reads `--chip`.
 */
export const softChipStyle = (color: string | undefined | null, fallback = '#8a94a3'): CSSProperties => {
  const chip = color || fallback;
  return {
    '--chip': chip,
    backgroundColor: `color-mix(in srgb, ${chip} 16%, transparent)`,
    color: `color-mix(in srgb, ${chip} 72%, #000)`,
  } as CSSProperties;
};
