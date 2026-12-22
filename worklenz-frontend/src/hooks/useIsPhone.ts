import { useDebouncedMediaQuery } from './useDebouncedMediaQuery';

/** Phone widths, where the project page has its own layout. Same limit as the CSS (767px). */
export const useIsPhone = (): boolean => useDebouncedMediaQuery('(max-width: 767px)');
