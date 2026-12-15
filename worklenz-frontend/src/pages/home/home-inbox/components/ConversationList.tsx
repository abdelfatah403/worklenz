import React from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Input, Skeleton, Tooltip, Typography } from '@/shared/antd-imports';
import { LockOutlined, PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { InboxConversation } from '../hooks/useInboxConversations';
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
  onTogglePin: (conversationId: string) => void;
  onNewChat: () => void;
}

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
  onTogglePin,
  onNewChat,
}: ConversationListProps<K>) => {
  const { t } = useTranslation('home-inbox');
  const newChatLabel = t('newChat', { defaultValue: 'New chat' });

  return (
    <>
      <div className="wl-inbox__header">
        <h2 className="wl-inbox__title">{t('chats', { defaultValue: 'Chats' })}</h2>
        <Tooltip title={newChatLabel}>
          <Button
            type="text"
            shape="circle"
            icon={<PlusOutlined />}
            aria-label={newChatLabel}
            onClick={onNewChat}
          />
        </Tooltip>
      </div>

      <div className="wl-inbox__search">
        <Input
          placeholder={t('searchPlaceholder', { defaultValue: 'Search chats' })}
          prefix={<SearchOutlined style={{ opacity: 0.45 }} />}
          value={search}
          onChange={e => onSearchChange(e.target.value)}
          allowClear
          variant="filled"
          style={{ borderRadius: 999 }}
        />
      </div>

      <div className="wl-inbox__filters" role="group">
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
              {filter.locked && <LockOutlined style={{ fontSize: 10 }} />}
              {filter.badge > 0 && <span className="wl-inbox__chip-count">{filter.badge}</span>}
            </button>
          );
          return filter.locked ? (
            <Tooltip
              key={filter.key}
              title={t('clientsLockedTooltip', { defaultValue: 'Available on the Business plan' })}
            >
              {chip}
            </Tooltip>
          ) : (
            chip
          );
        })}
      </div>

      <div className="wl-inbox__list">
        {loading ? (
          [0, 1, 2, 3, 4].map(index => (
            <div key={index} className="wl-inbox__skeleton">
              <Skeleton.Avatar active size={48} />
              <Skeleton active title={false} paragraph={{ rows: 2, width: ['60%', '90%'] }} />
            </div>
          ))
        ) : conversations.length === 0 ? (
          <div className="wl-inbox__empty">
            {search ? (
              <>
                <Typography.Text type="secondary">
                  {t('noConversations', { defaultValue: 'No conversations found' })}
                </Typography.Text>
                <Button size="small" onClick={() => onSearchChange('')}>
                  {t('clearSearch', { defaultValue: 'Clear search' })}
                </Button>
              </>
            ) : (
              <>
                <Typography.Text strong>
                  {t('noConversationsYet', { defaultValue: 'No conversations yet' })}
                </Typography.Text>
                <Typography.Text type="secondary" style={{ fontSize: 12, maxWidth: 220 }}>
                  {t('startFirstChat', {
                    defaultValue: 'Start a conversation with a project or client to see it here.',
                  })}
                </Typography.Text>
                <Button size="small" type="primary" icon={<PlusOutlined />} onClick={onNewChat}>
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
              onTogglePin={() => onTogglePin(conversation.id)}
            />
          ))
        )}
      </div>
    </>
  );
};

export default ConversationList;
