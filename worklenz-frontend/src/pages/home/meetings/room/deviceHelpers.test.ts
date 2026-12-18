import { describe, expect, it } from 'vitest';

import { isTypingTarget, shortcutLabel } from './deviceHelpers';

describe('device helpers', () => {
  it('leaves key presses in text fields alone', () => {
    expect(isTypingTarget(document.createElement('input'))).toBe(true);
    expect(isTypingTarget(document.createElement('textarea'))).toBe(true);
    expect(isTypingTarget(document.createElement('button'))).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });

  it('writes shortcuts for the platform', () => {
    expect(['Ctrl+D', '⌘D']).toContain(shortcutLabel('D'));
    expect(shortcutLabel('Enter', false)).toBe('Enter');
  });
});
