import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Inbox } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NAV_REGISTRY } from '@/features/navigation/nav-registry';
import { ANALYTICS_NAV } from '@/lib/reporting/analytics-nav';
import { reportingsItems } from '@/lib/reporting/reporting-constants';
import MobileBottomNav from './MobileBottomNav';
import type { MobileNavItem } from './mobile-nav.types';
import {
  ANALYTICS_REPORTS_ICONS,
  ANALYTICS_REPORTS_RANK,
  CLASSIC_REPORTS_ICONS,
  CLASSIC_REPORTS_RANK,
  MOBILE_NAV_CONFIG,
} from './mobile-nav-config';
import { useHideMobileNav } from './mobileNavVisibility';
import { splitNavItems } from './splitNavItems';

vi.mock('@/hooks/useAppSelector', () => ({ useAppSelector: () => 'light' }));
vi.mock('react-i18next', async importOriginal => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (_key: string, o?: { defaultValue?: string }) => o?.defaultValue }),
}));

const item = (key: string, extra: Partial<MobileNavItem> = {}): MobileNavItem => ({
  key,
  label: key,
  icon: <Inbox />,
  ...extra,
});
const keys = (items: MobileNavItem[]) => items.map(i => i.key);
const homeItems = () => NAV_REGISTRY.home.groups.flatMap(g => g.items).map(i => item(i.key));

describe('splitNavItems', () => {
  it('puts the four main Home pages on the bar, in the sidebar order', () => {
    const { bar, more } = splitNavItems(homeItems(), MOBILE_NAV_CONFIG.home.rank);
    expect(keys(bar)).toEqual(['overview', 'my-tasks', 'meetings', 'inbox']);
    expect(keys(more)).toEqual(['calendar', 'log-time', 'todo', 'my-team']);
  });

  it('moves the next page up when one is hidden', () => {
    const items = homeItems().filter(i => i.key !== 'meetings');
    expect(keys(splitNavItems(items, MOBILE_NAV_CONFIG.home.rank).bar)).toEqual([
      'overview',
      'my-tasks',
      'calendar',
      'inbox',
    ]);
  });

  it('needs no More when everything fits', () => {
    const items = ['a', 'b', 'c', 'd', 'e'].map(key => item(key));
    expect(splitNavItems(items, [])).toEqual({ bar: items, more: [] });
  });

  it('keeps locked and coming-soon pages off the bar', () => {
    const items = [item('a', { locked: true }), item('b', { disabled: true }), item('c')];
    const { bar, more } = splitNavItems(items, ['a', 'b', 'c']);
    expect(keys(bar)).toEqual(['c']);
    expect(keys(more)).toEqual(['a', 'b']);
  });
});

describe('mobile nav config', () => {
  it.each(Object.entries(MOBILE_NAV_CONFIG))(
    'ranks and has an icon for every %s page',
    (surface, config) => {
      const pages = NAV_REGISTRY[surface as keyof typeof MOBILE_NAV_CONFIG].groups
        .flatMap(g => g.items)
        .map(i => i.key)
        .sort();
      expect([...config.rank].sort()).toEqual(pages);
      expect(Object.keys(config.icons).sort()).toEqual(pages);
    }
  );

  it('covers both report menus', () => {
    const classic = reportingsItems.flatMap(i => i.children ?? [i]).map(i => i.key);
    expect(Object.keys(CLASSIC_REPORTS_ICONS).sort()).toEqual(classic.sort());
    expect(classic).toEqual(expect.arrayContaining(CLASSIC_REPORTS_RANK));

    const analytics = [ANALYTICS_NAV.allReports, ...ANALYTICS_NAV.groups.flatMap(g => g.items)];
    const analyticsKeys = analytics.map(i => i.key);
    expect(Object.keys(ANALYTICS_REPORTS_ICONS).sort()).toEqual(analyticsKeys.sort());
    expect(analyticsKeys).toEqual(expect.arrayContaining(ANALYTICS_REPORTS_RANK));
  });
});

const navHeight = () => document.documentElement.style.getPropertyValue('--mobile-nav-height');
const Chat = ({ open }: { open: boolean }) => {
  useHideMobileNav(open);
  return null;
};

describe('MobileBottomNav', () => {
  const onSelect = vi.fn();
  const nav = (items = homeItems(), activeKey = 'inbox') => (
    <MobileBottomNav
      items={items}
      rank={MOBILE_NAV_CONFIG.home.rank}
      activeKey={activeKey}
      onSelect={onSelect}
    />
  );
  let viewport: EventTarget & { width: number; height: number; scale: number };

  beforeEach(() => {
    viewport = Object.assign(new EventTarget(), {
      width: window.innerWidth,
      height: window.innerHeight,
      scale: 1,
    });
    vi.stubGlobal('visualViewport', viewport);
  });
  afterEach(() => {
    cleanup();
    onSelect.mockClear();
    vi.unstubAllGlobals();
  });

  it('marks the open page and opens another one', () => {
    render(nav());
    expect(screen.getByRole('button', { name: 'inbox' })).toHaveAttribute('aria-current', 'page');
    fireEvent.click(screen.getByRole('button', { name: 'my-tasks' }));
    expect(onSelect).toHaveBeenCalledWith('my-tasks');
  });

  it('opens the other pages from the More sheet', () => {
    render(nav());
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'log-time' }));
    expect(onSelect).toHaveBeenCalledWith('log-time');
  });

  it('stays away when there is only one page to open', () => {
    render(nav([item('overview'), item('export', { disabled: true })]));
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(navHeight()).toBe('');
  });

  it('hides while a chat is open, and gives its space back', () => {
    const view = (open: boolean) => (
      <>
        {nav()}
        <Chat open={open} />
      </>
    );
    const { rerender } = render(view(false));
    expect(navHeight()).not.toBe('');
    rerender(view(true));
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(navHeight()).toBe('');
    rerender(view(false));
    expect(screen.getByRole('navigation')).toBeInTheDocument();
  });

  it('hides while the keyboard is open, but not when a browser toolbar appears', () => {
    render(
      <>
        {nav()}
        <input aria-label="field" />
      </>
    );
    screen.getByLabelText('field').focus();
    const resize = (height: number) =>
      act(() => {
        viewport.height = height;
        viewport.dispatchEvent(new Event('resize'));
      });

    resize(window.innerHeight - 60);
    expect(screen.getByRole('navigation')).toBeInTheDocument();
    resize(window.innerHeight - 300);
    expect(screen.queryByRole('navigation')).toBeNull();
    resize(window.innerHeight);
    expect(screen.getByRole('navigation')).toBeInTheDocument();
  });
});
