import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { MenuProps } from '@/shared/antd-imports';
import { HomeWidgetProvider, type HomeWidgetContextValue } from './HomeWidgetContext';
import { HomeWidgetMenuButton } from './HomeWidgetMenuButton';
import { HOME_HEADER_SECTIONS, type HomeHeaderId } from '../home-layout/homeLayout';
import './home-widgets.css';

interface HomeHeaderSectionProps {
  id: HomeHeaderId;
  onRemove: (id: HomeHeaderId) => void;
  menuItems?: MenuProps['items'];
  children: React.ReactNode;
}

/**
 * Gives the greeting and the numbers beside it the same "..." menu as the widgets below them. They
 * are never dragged or moved, so the menu only removes them; "Add widget" brings them back.
 */
export const HomeHeaderSection: React.FC<HomeHeaderSectionProps> = ({ id, onRemove, menuItems, children }) => {
  const { t } = useTranslation('home');
  const section = HOME_HEADER_SECTIONS.find(other => other.id === id);
  const title = section ? t(section.titleKey, { defaultValue: section.titleDefault }) : '';

  const contextValue = useMemo<HomeWidgetContextValue>(
    () => ({
      id,
      title,
      actions: { otherColumn: null, canRemove: true, onMoveToOtherColumn: () => {}, onRemove: () => onRemove(id) },
    }),
    [id, title, onRemove]
  );

  return (
    <HomeWidgetProvider value={contextValue}>
      <div className={`home-header__section home-header__section--${id}`}>
        {children}
        <HomeWidgetMenuButton extraItems={menuItems} />
      </div>
    </HomeWidgetProvider>
  );
};
