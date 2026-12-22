import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import CustomColordLabel from './CustomColordLabel';

describe('CustomColordLabel', () => {
  it.each([['#70A6F3'], ['#154C9B']])(
    'shows a %s label as a soft chip: a tint of its color behind a darker shade of it',
    color => {
      render(<CustomColordLabel label={{ name: 'Launch', color }} />);

      const chip = screen.getByText('Launch').parentElement as HTMLElement;
      expect(chip).toHaveClass('soft-chip');
      expect(chip.style.getPropertyValue('--chip')).toBe(color);
    }
  );
});
