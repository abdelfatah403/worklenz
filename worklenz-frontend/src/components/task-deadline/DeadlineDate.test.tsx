import React from 'react';
import dayjs from 'dayjs';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfigProvider, theme } from 'antd';

import { DeadlineDate } from './DeadlineDate';
import { getDeadlineColors, isDarkToken } from './deadline-colors';

vi.mock('@/shared/antd-imports', async () => ({
  ...(await import('antd')),
  ...(await import('@ant-design/icons')),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key,
  }),
}));

afterEach(cleanup);

const today = dayjs().startOf('day');

/** WCAG relative luminance / contrast ratio of two #rrggbb colours. */
const luminance = (hex: string) => {
  const channels = [1, 3, 5]
    .map(index => parseInt(hex.slice(index, index + 2), 16) / 255)
    .map(value => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
};
const contrast = (a: string, b: string) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
};
/** Flattens an rgba() token over a solid background. */
const flatten = (color: string, background: string) => {
  const match = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
  if (!match) return color;
  const alpha = match[4] === undefined ? 1 : Number(match[4]);
  const bg = [1, 3, 5].map(index => parseInt(background.slice(index, index + 2), 16));
  return `#${[1, 2, 3]
    .map((group, index) => Math.round(Number(match[group]) * alpha + bg[index] * (1 - alpha)))
    .map(value => value.toString(16).padStart(2, '0'))
    .join('')}`;
};

for (const [mode, algorithm] of [
  ['light', theme.defaultAlgorithm],
  ['dark', theme.darkAlgorithm],
] as const) {
  describe(`Deadline colours in ${mode} theme`, () => {
    const token = theme.getDesignToken({ algorithm });
    const colors = getDeadlineColors(token, isDarkToken(token));

    it('detects the theme from the tokens', () => {
      expect(isDarkToken(token)).toBe(mode === 'dark');
    });

    const renderDeadline = (date: dayjs.Dayjs, isDone = false) => {
      const { container } = render(
        <ConfigProvider theme={{ algorithm }}>
          <DeadlineDate date={date} isDone={isDone} />
        </ConfigProvider>
      );
      return container.querySelector('[data-deadline-state]') as HTMLElement;
    };

    it('keeps every state readable (contrast of at least 4.5:1)', () => {
      const container = token.colorBgContainer;
      for (const state of ['normal', 'today', 'overdue', 'done'] as const) {
        const tone = colors.tones[state];
        const background =
          tone.background === 'transparent' ? container : flatten(tone.background, container);
        expect(contrast(flatten(tone.color, background), background)).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(colors.accent, container)).toBeGreaterThanOrEqual(4.5);
    });

    it('gives each state its own colour, different from the default text', () => {
      const used = ['normal', 'today', 'overdue', 'done'].map(
        state => colors.tones[state as 'normal'].color
      );
      expect(new Set(used).size).toBe(4);
      expect(colors.accent).not.toBe(token.colorText);
      expect(colors.tones.normal.color).toBe(colors.accent);
    });

    it('shows a future deadline in the accent colour', () => {
      const element = renderDeadline(today.add(3, 'day'));
      expect(element).toHaveAttribute('data-deadline-state', 'normal');
      expect(element).toHaveStyle({ color: colors.accent });
      expect(element.querySelector('svg')).toBeNull();
      expect(element).toHaveTextContent(today.add(3, 'day').format('MMM DD, YYYY'));
    });

    it('shows a deadline due today in the warning colour with an icon', () => {
      const element = renderDeadline(today);
      expect(element).toHaveAttribute('data-deadline-state', 'today');
      expect(element).toHaveStyle({ color: colors.tones.today.color });
      expect(element.querySelector('svg')).not.toBeNull();
      expect(element.getAttribute('aria-label')).toContain('Due today');
    });

    it('shows an overdue deadline of an open task in strong red with an icon', () => {
      const element = renderDeadline(today.subtract(2, 'day'));
      expect(element).toHaveAttribute('data-deadline-state', 'overdue');
      expect(element).toHaveStyle({ color: colors.tones.overdue.color, fontWeight: '600' });
      expect(element.querySelector('svg')).not.toBeNull();
      expect(element.getAttribute('aria-label')).toContain('Overdue');
      expect(element.getAttribute('aria-label')).toContain('Deadline');
    });

    it('shows the deadline of a finished task muted, never as overdue', () => {
      const element = renderDeadline(today.subtract(2, 'day'), true);
      expect(element).toHaveAttribute('data-deadline-state', 'done');
      expect(element.querySelector('svg')).toBeNull();
      expect(element.getAttribute('aria-label')).not.toContain('Overdue');
    });

    it('renders nothing without a deadline', () => {
      const { container } = render(
        <ConfigProvider theme={{ algorithm }}>
          <DeadlineDate date={null} />
        </ConfigProvider>
      );
      expect(container).toBeEmptyDOMElement();
    });
  });
}
