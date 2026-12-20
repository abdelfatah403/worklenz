import React from 'react';
import { useTranslation } from 'react-i18next';
import { formatDate } from '@/utils/dateUtils';
import { Spin, Tooltip } from '@/shared/antd-imports';
import { Pin, PinOff, X } from 'lucide-react';
import { ChatThreadKind } from '@/api/team-chats/chat-thread-api';
import { useInboxVars } from '../hooks/useInboxVars';
import { usePinnedMessages } from '../hooks/usePinnedMessages';
import { textDirection } from '@/utils/text-direction';
import { PersonAvatar } from './ConversationListItem';

interface PinnedMessagesPanelProps {
  /** Project id, or the id of a personal/group chat. */
  threadId: string;
  kind: ChatThreadKind;
  onOpenMessage: (messageId: string) => void;
  onClose: () => void;
}

/** The open chat's pinned messages. Picking one scrolls the thread to it. */
const PinnedMessagesPanel: React.FC<PinnedMessagesPanelProps> = ({
  threadId,
  kind,
  onOpenMessage,
  onClose,
}) => {
  const { t, i18n } = useTranslation('home-inbox');
  const inboxVars = useInboxVars();
  const { pinned, loading, unpin } = usePinnedMessages(threadId, kind);
  const unpinLabel = t('unpinMessage', { defaultValue: 'Unpin' });

  return (
    <div className="wl-search" style={inboxVars}>
      <div className="wl-chat__header">
        <button
          type="button"
          className="wl-chat__icon-btn"
          onClick={onClose}
          aria-label={t('close', { defaultValue: 'Close' })}
        >
          <X size={18} />
        </button>
        <div className="wl-chat__name">
          {t('pinnedMessages', { defaultValue: 'Pinned messages' })}
        </div>
      </div>

      <div className="wl-search__results">
        {loading ? (
          <div className="wl-search__note">
            <Spin />
          </div>
        ) : pinned.length === 0 ? (
          <div className="wl-search__note wl-search__note--empty">
            <Pin size={40} strokeWidth={1.25} aria-hidden />
            {t('noPinnedMessages', { defaultValue: 'No pinned messages yet' })}
          </div>
        ) : (
          pinned.map(item => (
            <div key={item.id} className="wl-pinned">
              <button
                type="button"
                className="wl-search__result"
                onClick={() => onOpenMessage(item.id)}
              >
                <PersonAvatar name={item.created_by} avatarUrl={item.avatar_url} size={32} />
                <span className="wl-search__result-body">
                  <span className="wl-people__name wl-pinned__author">{item.created_by}</span>
                  <span className="wl-search__text wl-pinned__text" dir={textDirection(item.content_preview)}>
                    {item.content_preview || '📎'}
                  </span>
                  <span className="wl-pinned__meta">
                    {item.created_at
                      ? formatDate(item.created_at, 'MMM D, YYYY h:mm A', i18n.language)
                      : ''}
                    {item.pinned_by_name
                      ? ` · ${t('pinnedBy', { defaultValue: 'Pinned by' })} ${item.pinned_by_name}`
                      : ''}
                  </span>
                </span>
              </button>
              <Tooltip title={unpinLabel}>
                <button
                  type="button"
                  className="wl-chat__icon-btn wl-pinned__unpin"
                  aria-label={unpinLabel}
                  onClick={() => void unpin(item.id)}
                >
                  <PinOff size={16} />
                </button>
              </Tooltip>
            </div>
          ))
        )}
      </div>
    </div>
  );
};

export default PinnedMessagesPanel;
