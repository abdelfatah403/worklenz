import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { List, Pin } from 'lucide-react';
import { ChatThreadKind } from '@/api/team-chats/chat-thread-api';
import { toTwoPartName } from '@/utils/two-part-name';
import { textDirection } from '@/utils/text-direction';
import { usePinnedMessages } from '../hooks/usePinnedMessages';

/** With more pinned messages than this the marks get too small to read; the counter remains. */
const MAX_MARKS = 5;

interface PinnedMessagesBarProps {
  /** Project id, or the id of a personal/group chat. */
  threadId: string;
  kind: ChatThreadKind;
  onOpenMessage: (messageId: string) => void;
  isListOpen: boolean;
  onToggleList: () => void;
}

/**
 * The pinned messages above a thread, one at a time. A click scrolls to the message shown and
 * brings up the next one.
 */
const PinnedMessagesBar: React.FC<PinnedMessagesBarProps> = ({
  threadId,
  kind,
  onOpenMessage,
  isListOpen,
  onToggleList,
}) => {
  const { t } = useTranslation('home-inbox');
  const { pinned } = usePinnedMessages(threadId, kind);
  const [position, setPosition] = useState(0);
  if (pinned.length === 0) return null;

  const index = position % pinned.length;
  const current = pinned[index];
  const title = t('pinnedMessages', { defaultValue: 'Pinned messages' });

  return (
    <div className="wl-pinbar">
      <button
        type="button"
        className="wl-pinbar__message"
        onClick={() => {
          onOpenMessage(current.id);
          setPosition((index + 1) % pinned.length);
        }}
      >
        {pinned.length > 1 && pinned.length <= MAX_MARKS && (
          <span className="wl-pinbar__marks" aria-hidden>
            {pinned.map((item, i) => (
              <span key={item.id} className={i === index ? 'wl-pinbar__mark--active' : undefined} />
            ))}
          </span>
        )}
        <Pin size={16} aria-hidden />
        <span className="wl-pinbar__text" dir={textDirection(current.content_preview)}>
          <strong>{toTwoPartName(current.created_by || '')}:</strong>{' '}
          {current.content_preview || '📎'}
        </span>
        {pinned.length > 1 && (
          <span className="wl-pinbar__count">
            {index + 1}/{pinned.length}
          </span>
        )}
      </button>
      <button
        type="button"
        className={`wl-chat__icon-btn${isListOpen ? ' wl-chat__icon-btn--active' : ''}`}
        onClick={onToggleList}
        aria-label={title}
        title={title}
      >
        <List size={18} />
      </button>
    </div>
  );
};

export default PinnedMessagesBar;
