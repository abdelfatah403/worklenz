import React from 'react';
import { Button, theme, type MenuProps } from '@/shared/antd-imports';
import { useTranslation } from 'react-i18next';
import { HomeWidgetMenuButton } from './HomeWidgetMenuButton';
import './home-widgets.css';

// Shared chrome for the widgets a user can add to the Home overview: the same card, title and
// loading / empty / error states, so they look alike and each widget only supplies its content.

/** Room for the loader, so a widget doesn't jump in height once its data arrives. */
const LOADING_MIN_HEIGHT = 160;

interface HomeWidgetCardProps {
  title: React.ReactNode;
  /** Quiet text right after the title, such as the period shown. */
  subtitle?: React.ReactNode;
  /** Controls shown in the header, just before the "..." menu. */
  extra?: React.ReactNode;
  /** Entries of the widget's own for its "..." menu, listed above the ones every widget has. */
  menuItems?: MenuProps['items'];
  /** Replaces the "..." menu, for a widget whose menu also opens dialogs of its own. */
  menu?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}

export const HomeWidgetCard: React.FC<HomeWidgetCardProps> = ({
  title,
  subtitle,
  extra,
  menuItems,
  menu,
  className,
  children,
}) => (
  <section className={`home-panel${className ? ` ${className}` : ''}`}>
    <div className="home-panel__head">
      <h2 className="home-panel__title">{title}</h2>
      {subtitle && <span className="home-panel__subtitle">{subtitle}</span>}
      <div className="home-panel__extra">
        {extra}
        {menu ?? <HomeWidgetMenuButton extraItems={menuItems} />}
      </div>
    </div>
    {children}
  </section>
);

export type WidgetLoadingShape = 'list' | 'people' | 'checklist' | 'days' | 'bars' | 'table' | 'more';

const Bone: React.FC<{ w: number | string; h?: number; r?: number; className?: string }> = ({ w, h = 10, r = 5, className }) => (
  <span className={`home-skel${className ? ` ${className}` : ''}`} style={{ width: w, height: h, borderRadius: r }} />
);

/** Widths that vary a little row to row, so the skeleton doesn't look like a barcode. */
const ROW_WIDTHS = ['72%', '58%', '66%', '48%', '62%', '54%', '70%', '44%'];

/**
 * A grey outline of what the widget is about to show (rows, people, day columns…) with a soft
 * shimmer, in the room the data will take, so nothing jumps when it arrives.
 */
export const WidgetLoading: React.FC<{ shape?: WidgetLoadingShape; rows?: number }> = ({ shape = 'list', rows }) => {
  const { t } = useTranslation('home');
  const label = t('widgets.state.loading', { defaultValue: 'Loading…' });
  const count = rows ?? (shape === 'table' ? 8 : shape === 'more' ? 2 : 4);
  const lines = Array.from({ length: count }, (_, index) => ROW_WIDTHS[index % ROW_WIDTHS.length]);

  let body: React.ReactNode;
  if (shape === 'days') {
    body = (
      <div className="home-skel-days">
        {Array.from({ length: 7 }, (_, index) => (
          <div key={index} className="home-skel-day">
            <Bone w={22} h={8} />
            <Bone w={16} h={14} />
            <Bone w="80%" h={6} r={3} />
            {index % 3 !== 1 && <Bone w="80%" h={6} r={3} />}
          </div>
        ))}
      </div>
    );
  } else if (shape === 'bars') {
    body = (
      <div className="home-skel-bars">
        {[46, 70, 38, 84, 58, 26, 64].map((height, index) => (
          <Bone key={index} w="100%" h={height} r={6} className="home-skel-bar" />
        ))}
      </div>
    );
  } else {
    body = (
      <div className={`home-skel-rows is-${shape}`}>
        {shape === 'table' && (
          <div className="home-skel-row is-head">
            <Bone w={60} h={8} />
            <Bone w={50} h={8} className="home-skel-end" />
            <Bone w={50} h={8} />
          </div>
        )}
        {lines.map((width, index) => (
          <div key={index} className="home-skel-row">
            {shape === 'checklist' ? (
              <Bone w={16} h={16} r={5} />
            ) : shape === 'people' ? (
              <Bone w={30} h={30} r={15} />
            ) : (
              <Bone w={18} h={18} r={9} />
            )}
            <span className="home-skel-text">
              <Bone w={width} h={11} />
              {(shape === 'list' || shape === 'people') && <Bone w="34%" h={8} />}
            </span>
            {shape === 'table' && <Bone w={70} h={9} className="home-skel-end" />}
            {shape !== 'checklist' && <Bone w={44} h={9} className={shape === 'table' ? undefined : 'home-skel-end'} />}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div
      data-widget-data
      className="home-skel-wrap"
      role="status"
      aria-busy="true"
      aria-label={label}
      style={{ minHeight: shape === 'more' ? undefined : LOADING_MIN_HEIGHT }}
    >
      {body}
    </div>
  );
};

interface WidgetMessageProps {
  text: string;
  action?: React.ReactNode;
}

/** An empty list: say so plainly, and offer the next step if there is one. */
export const WidgetEmpty: React.FC<WidgetMessageProps> = ({ text, action }) => {
  const { token } = theme.useToken();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: '12px 0 4px' }}>
      <div style={{ fontSize: 13, textAlign: 'center', color: token.colorTextSecondary }}>{text}</div>
      {action}
    </div>
  );
};

/** The widget could not load: explain, and let the user try again. */
export const WidgetError: React.FC<{ onRetry: () => void }> = ({ onRetry }) => {
  const { t } = useTranslation('home');
  return (
    <WidgetEmpty
      text={t('widgets.state.error', { defaultValue: "Couldn't load this widget." })}
      action={
        <Button size="small" onClick={onRetry}>
          {t('widgets.state.retry', { defaultValue: 'Retry' })}
        </Button>
      }
    />
  );
};
