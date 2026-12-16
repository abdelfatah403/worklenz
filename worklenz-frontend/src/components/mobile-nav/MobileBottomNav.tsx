import React, { useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Crown, Ellipsis, X } from 'lucide-react';
import { Drawer, theme } from '@/shared/antd-imports';
import { useAppSelector } from '@/hooks/useAppSelector';
import { NAV_RAIL_BG_DARK, NAV_RAIL_BG_LIGHT } from '@/components/nav-rail/nav-rail-constants';
import type { MobileNavItem } from './mobile-nav.types';
import { isWorthShowing, splitNavItems } from './splitNavItems';
import { useIsMobileNavHeld, useKeyboardOpen } from './mobileNavVisibility';
import './mobile-nav.css';

interface MobileBottomNavProps {
  /** Every page of the section this user may see, in order. */
  items: MobileNavItem[];
  /** Keys in order of importance: the first four that can be opened go on the bar. */
  rank: string[];
  activeKey: string;
  onSelect: (key: string) => void;
  /** Shown above the list in the More sheet. */
  sheetExtra?: React.ReactNode;
}

const Badge: React.FC<{ count?: number }> = ({ count }) =>
  count ? <span className="mobile-nav__badge">{count > 99 ? '99+' : count}</span> : null;

/**
 * Phones only: the section's left rail as a bar along the bottom of the screen. Pages that don't
 * fit are in the More sheet. While it shows, `--mobile-nav-height` on the root element holds its
 * height, and the page shells (section-shell.css) keep that much clear.
 */
const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  items,
  rank,
  activeKey,
  onSelect,
  sheetExtra,
}) => {
  const { t } = useTranslation('mobile-nav');
  const { token } = theme.useToken();
  const isDark = useAppSelector(state => state.themeReducer.mode) === 'dark';
  const [moreOpen, setMoreOpen] = useState(false);
  const held = useIsMobileNavHeld();
  const keyboardOpen = useKeyboardOpen();

  const { bar, more } = splitNavItems(items, rank);
  const visible = isWorthShowing(items) && !held && !keyboardOpen;

  useLayoutEffect(() => {
    if (!visible) return;
    const root = document.documentElement;
    root.style.setProperty('--mobile-nav-height', 'calc(56px + var(--safe-bottom))');
    return () => {
      root.style.removeProperty('--mobile-nav-height');
    };
  }, [visible]);

  // The keyboard already covers the phone's home indicator, so nothing has to stay clear of it.
  useLayoutEffect(() => {
    if (!keyboardOpen) return;
    const root = document.documentElement;
    root.style.setProperty('--safe-bottom', '0px');
    return () => {
      root.style.removeProperty('--safe-bottom');
    };
  }, [keyboardOpen]);

  const vars = {
    '--mobile-nav-bg': isDark ? NAV_RAIL_BG_DARK : NAV_RAIL_BG_LIGHT,
    '--mobile-nav-line': token.colorBorderSecondary,
    '--mobile-nav-text': token.colorText,
    '--mobile-nav-muted': token.colorTextSecondary,
    '--mobile-nav-active': token.colorPrimary,
    '--mobile-nav-press': token.colorFillSecondary,
    '--mobile-nav-badge': token.colorError,
  } as React.CSSProperties;

  const isMoreActive = more.some(item => item.key === activeKey);
  const hasMoreBadge = more.some(item => !!item.badge);

  const selectFromSheet = (key: string) => {
    setMoreOpen(false);
    onSelect(key);
  };

  return (
    <>
      {visible &&
        createPortal(
          <nav
            className="mobile-nav"
            style={vars}
            aria-label={t('navLabel', { defaultValue: 'Section navigation' })}
          >
            {bar.map(item => {
              const active = item.key === activeKey;
              return (
                <button
                  key={item.key}
                  type="button"
                  className={`mobile-nav__item${active ? ' is-active' : ''}`}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => onSelect(item.key)}
                >
                  <span className="mobile-nav__icon">
                    {item.icon}
                    <Badge count={item.badge} />
                  </span>
                  <span className="mobile-nav__label">{item.shortLabel ?? item.label}</span>
                </button>
              );
            })}
            {(more.length > 0 || sheetExtra) && (
              <button
                type="button"
                className={`mobile-nav__item${isMoreActive ? ' is-active' : ''}`}
                aria-haspopup="dialog"
                aria-expanded={moreOpen}
                onClick={() => setMoreOpen(true)}
              >
                <span className="mobile-nav__icon">
                  <Ellipsis />
                  {hasMoreBadge && <span className="mobile-nav__dot" />}
                </span>
                <span className="mobile-nav__label">{t('more', { defaultValue: 'More' })}</span>
              </button>
            )}
          </nav>,
          document.body
        )}

      <Drawer
        open={moreOpen && visible}
        placement="bottom"
        height="auto"
        closable={false}
        rootClassName="mobile-nav-sheet"
        styles={{ body: { padding: 0 } }}
        onClose={() => setMoreOpen(false)}
      >
        <div style={vars}>
          <div className="mobile-nav-sheet__header">
            <h2>{t('more', { defaultValue: 'More' })}</h2>
            <button
              type="button"
              className="mobile-nav-sheet__close"
              aria-label={t('close', { defaultValue: 'Close' })}
              onClick={() => setMoreOpen(false)}
            >
              <X size={20} />
            </button>
          </div>
          {sheetExtra}
          {more.map((item, index) => {
            const active = item.key === activeKey;
            const startsGroup = !!item.group && item.group !== more[index - 1]?.group;
            return (
              <React.Fragment key={item.key}>
                {startsGroup && <h3 className="mobile-nav-sheet__group">{item.group}</h3>}
                <button
                  type="button"
                  className={`mobile-nav-sheet__row${active ? ' is-active' : ''}`}
                  aria-current={active ? 'page' : undefined}
                  disabled={item.disabled}
                  onClick={() => selectFromSheet(item.key)}
                >
                  {item.icon}
                  <span className="mobile-nav-sheet__label">{item.label}</span>
                  {item.tag && <span className="mobile-nav-sheet__tag">{item.tag}</span>}
                  {item.locked && <Crown className="mobile-nav-sheet__crown" />}
                  <Badge count={item.badge} />
                </button>
              </React.Fragment>
            );
          })}
        </div>
      </Drawer>
    </>
  );
};

export default MobileBottomNav;
