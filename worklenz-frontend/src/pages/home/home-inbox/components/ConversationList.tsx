import React, { useEffect } from 'react';
import useEmblaCarousel from 'embla-carousel-react';
import { useTranslation } from 'react-i18next';
import { Button, Input, Tooltip } from '@/shared/antd-imports';
import {
  Archive,
  ArrowLeft,
  CircleX,
  Lock,
  MessageCirclePlus,
  Plus,
  Search,
  SearchX,
} from 'lucide-react';
import { InboxConversation } from '../hooks/useInboxConversations';
import type { ChatMenuItems } from '../hooks/useChatActions';
import ConversationListItem from './ConversationListItem';

export interface ConversationFilter<K extends string = string> {
  key: K;
  label: string;
  badge: number;
  locked?: boolean;
}

interface ConversationListProps<K extends string> {
  conversations: InboxConversation[];
  selectedId: string | null;
  pinnedIds: string[];
  loading: boolean;
  search: string;
  filters: ConversationFilter<K>[];
  activeFilter: K;
  showCategoryTag?: boolean;
  onFilterChange: (key: K) => void;
  onSearchChange: (value: string) => void;
  onSelect: (conversation: InboxConversation) => void;
  getMenuItems: (conversation: InboxConversation) => ChatMenuItems;
  onNewChat: () => void;
  /** Archived chats that can be opened from here; 0 hides the entry. */
  archivedCount: number;
  archivedUnread: number;
  /** Showing the archived chats instead of the tabs. */
  isArchivedView: boolean;
  onToggleArchivedView: () => void;
  /** Shown when this tab is empty, in place of the invitation to start a chat. */
  emptyNote?: { icon: React.ReactNode; text: string };
}

/** Name and message widths (%) of the rows shown while the chats load. */
const SKELETON_WIDTHS = [
  [46, 82],
  [34, 60],
  [58, 74],
  [40, 88],
  [52, 50],
  [30, 70],
  [48, 64],
  [38, 78],
];

/** Uses the real row's classes, so nothing moves when the chats arrive. */
const ConversationSkeleton: React.FC<{ name: number; preview: number }> = ({ name, preview }) => (
  <div className="wl-conv wl-conv--skeleton" aria-hidden>
    <span className="wl-conv__avatar" />
    <div className="wl-conv__body">
      <div className="wl-conv__top">
        <span className="wl-conv__name">
          <i style={{ width: `${name}%` }} />
        </span>
        <span className="wl-conv__time">
          <i style={{ width: 34 }} />
        </span>
      </div>
      <div className="wl-conv__bottom">
        <span className="wl-conv__preview">
          <i style={{ width: `${preview}%` }} />
        </span>
      </div>
    </div>
  </div>
);

const ConversationList = <K extends string>({
  conversations,
  selectedId,
  pinnedIds,
  loading,
  search,
  filters,
  activeFilter,
  showCategoryTag,
  onFilterChange,
  onSearchChange,
  onSelect,
  getMenuItems,
  onNewChat,
  archivedCount,
  archivedUnread,
  isArchivedView,
  onToggleArchivedView,
  emptyNote,
}: ConversationListProps<K>) => {
  const { t } = useTranslation('home-inbox');
  const newChatLabel = t('newChat', { defaultValue: 'New chat' });
  const archivedLabel = t('archived', { defaultValue: 'Archived' });

  // The tabs can be wider than the list: swipe on touch, drag with a mouse.
  const [filtersViewportRef, filtersApi] = useEmblaCarousel({
    align: 'start',
    containScroll: 'trimSnaps',
    dragFree: true,
    skipSnaps: true,
    inViewThreshold: 0.99,
  });
  const activeIndex = filters.findIndex(filter => filter.key === activeFilter);
  useEffect(() => {
    if (!filtersApi || activeIndex < 0 || filtersApi.slidesInView().includes(activeIndex)) return;
    filtersApi.scrollTo(Math.min(activeIndex, filtersApi.scrollSnapList().length - 1));
  }, [filtersApi, activeIndex]);

  return (
    <>
      {isArchivedView ? (
        <div className="wl-inbox__header wl-inbox__header--archived">
          <Button
            type="text"
            shape="circle"
            icon={<ArrowLeft size={18} />}
            aria-label={t('back', { defaultValue: 'Back' })}
            onClick={onToggleArchivedView}
          />
          <h2 className="wl-inbox__title">{archivedLabel}</h2>
        </div>
      ) : (
        <div className="wl-inbox__header">
          <h2 className="wl-inbox__title">{t('chats', { defaultValue: 'Chats' })}</h2>
          <Tooltip title={newChatLabel}>
            <Button
              type="text"
              shape="circle"
              icon={<Plus size={18} />}
              aria-label={newChatLabel}
              onClick={onNewChat}
            />
          </Tooltip>
        </div>
      )}

      <div className="wl-inbox__search">
        <Input
          placeholder={t('searchPlaceholder', { defaultValue: 'Search chats' })}
          prefix={<Search size={18} style={{ opacity: 0.45 }} />}
          value={search}
          onChange={e => onSearchChange(e.target.value)}
          allowClear={{ clearIcon: <CircleX size={14} style={{ display: 'block' }} /> }}
          variant="filled"
          style={{ borderRadius: 999 }}
        />
      </div>

      {/* Hidden rather than removed, so the carousel keeps its measurements. */}
      <div className="wl-inbox__filters" ref={filtersViewportRef} hidden={isArchivedView}>
        <div className="wl-inbox__filters-track" role="group">
          {filters.map(filter => {
            const chip = (
              <button
                key={filter.key}
                type="button"
                className={`wl-inbox__chip${activeFilter === filter.key ? ' wl-inbox__chip--active' : ''}`}
                aria-pressed={activeFilter === filter.key}
                onClick={() => onFilterChange(filter.key)}
              >
                {filter.label}
                {filter.locked && <Lock size={12} />}
                {filter.badge > 0 && <span className="wl-inbox__chip-count">{filter.badge}</span>}
              </button>
            );
            return filter.locked ? (
              <Tooltip
                key={filter.key}
                title={t('clientsLockedTooltip', {
                  defaultValue: 'Available on the Business plan',
                })}
              >
                {chip}
              </Tooltip>
            ) : (
              chip
            );
          })}
        </div>
      </div>

      <div className="wl-inbox__list">
        {archivedCount > 0 && !isArchivedView && !search && !loading && (
          <button type="button" className="wl-inbox__archived" onClick={onToggleArchivedView}>
            <Archive size={18} />
            <span>{archivedLabel}</span>
            <span className={archivedUnread ? 'wl-conv__unread' : 'wl-conv__time'}>
              {archivedUnread || archivedCount}
            </span>
          </button>
        )}
        {loading ? (
          SKELETON_WIDTHS.map(([name, preview], index) => (
            <ConversationSkeleton key={index} name={name} preview={preview} />
          ))
        ) : conversations.length === 0 ? (
          <div className="wl-inbox__empty">
            <span className="wl-inbox__empty-icon" aria-hidden>
              {search ? <SearchX /> : (emptyNote?.icon ?? <MessageCirclePlus />)}
            </span>
            {search ? (
              <>
                <p>{t('noConversations', { defaultValue: 'No conversations found' })}</p>
                <Button shape="round" onClick={() => onSearchChange('')}>
                  {t('clearSearch', { defaultValue: 'Clear search' })}
                </Button>
              </>
            ) : emptyNote ? (
              <p>{emptyNote.text}</p>
            ) : (
              <>
                <h3>{t('noConversationsYet', { defaultValue: 'No conversations yet' })}</h3>
                <p>
                  {t('startFirstChat', {
                    defaultValue:
                      'Start a conversation with a teammate, project or client to see it here.',
                  })}
                </p>
                <Button type="primary" shape="round" size="large" onClick={onNewChat}>
                  <Plus size={18} />
                  {newChatLabel}
                </Button>
              </>
            )}
          </div>
        ) : (
          conversations.map(conversation => (
            <ConversationListItem
              key={conversation.id}
              conversation={conversation}
              isActive={selectedId === conversation.id}
              isPinned={pinnedIds.includes(conversation.id)}
              showCategoryTag={showCategoryTag}
              onClick={() => onSelect(conversation)}
              menuItems={getMenuItems(conversation)}
            />
          ))
        )}
      </div>
    </>
  );
};

export default ConversationList;
