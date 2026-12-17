import React, { useState } from 'react';
import { Check, Reply, SendHorizontal } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import CustomAvatar from '@/components/CustomAvatar';
import { Input, message, Tooltip } from '@/shared/antd-imports';
import { HomeWidgetCard, WidgetEmpty, WidgetError, WidgetLoading } from '../home-widgets/HomeWidgetCard';
import { formatTimeAgo } from '../home-widgets/homeDates';
import { useOpenHomeTask } from '../home-widgets/useOpenHomeTask';
import { WIDGET_DATA_ATTRIBUTE } from '../home-widgets/widgetInteraction';
import { useNeedsYou, type INeedsYouItem } from './useNeedsYou';

const MAX_REPLY_LENGTH = 5000;
const INBOX_PATH = '/worklenz/home/inbox';

const keyOf = (item: INeedsYouItem) => `${item.kind}-${item.id}`;

/** What teammates wrote to the user and is still unread. Each one can be answered on the spot. */
const HomeNeedsYouWidget: React.FC = () => {
  const { t } = useTranslation('home');
  const navigate = useNavigate();
  const openTask = useOpenHomeTask();
  const { items, isError, refetch, markRead, reply } = useNeedsYou();
  const [replyingTo, setReplyingTo] = useState<string | null>(null);

  const open = (item: INeedsYouItem) => {
    // The Inbox marks what it opens as read.
    if (item.kind === 'project') return navigate(`${INBOX_PATH}?project=${item.id}`);
    if (item.kind === 'chat') return navigate(`${INBOX_PATH}?chat=${item.id}`);
    openTask(item.id, item.projectId ?? '');
    markRead(item);
  };

  // The newest one is ready to be answered, until the reply button of another is used.
  const activeKey = items?.some(item => keyOf(item) === replyingTo) ? replyingTo : items?.[0] && keyOf(items[0]);

  return (
    <HomeWidgetCard
      title={t('needsYou.title', { defaultValue: 'Needs you' })}
      extra={items && items.length > 0 && <span className="home-needs__count">{items.length}</span>}
    >
      {!items && !isError && <WidgetLoading shape="list" />}
      {!items && isError && <WidgetError onRetry={refetch} />}
      {items?.length === 0 && (
        <WidgetEmpty text={t('needsYou.empty', { defaultValue: 'No unread comments or messages.' })} />
      )}
      {items && items.length > 0 && (
        <ul className="home-list home-needs" {...{ [WIDGET_DATA_ATTRIBUTE]: '' }}>
          {items.map(item => (
            <NeedsYouRow
              key={keyOf(item)}
              item={item}
              isReplying={keyOf(item) === activeKey}
              shouldFocus={keyOf(item) === replyingTo}
              onStartReply={() => setReplyingTo(keyOf(item))}
              onOpen={() => open(item)}
              onMarkRead={() => markRead(item)}
              onReply={text => reply(item, text)}
            />
          ))}
        </ul>
      )}
    </HomeWidgetCard>
  );
};

interface NeedsYouRowProps {
  item: INeedsYouItem;
  isReplying: boolean;
  shouldFocus: boolean;
  onStartReply: () => void;
  onOpen: () => void;
  onMarkRead: () => void;
  onReply: (text: string) => Promise<void>;
}

const NeedsYouRow: React.FC<NeedsYouRowProps> = ({
  item,
  isReplying,
  shouldFocus,
  onStartReply,
  onOpen,
  onMarkRead,
  onReply,
}) => {
  const { t } = useTranslation('home');
  const { kind, authorName: name, place } = item;
  const replyLabel = t('needsYou.replyTo', { defaultValue: 'Reply to {{name}}', name });
  const readLabel = t('needsYou.markRead', { defaultValue: 'Mark as read' });

  const describe = () => {
    if (kind === 'mention') return t('needsYou.mention', { defaultValue: 'mentioned you in {{place}}', place });
    if (kind === 'comment') return t('needsYou.comment', { defaultValue: 'commented on {{place}}', place });
    if (place) return t('needsYou.message', { defaultValue: 'wrote in {{place}}', place });
    return t('needsYou.directMessage', { defaultValue: 'sent you a message' });
  };

  return (
    <li>
      <CustomAvatar avatarName={name} avatarUrl={item.avatarUrl ?? undefined} size={34} />
      <button type="button" className="home-needs__open" onClick={onOpen}>
        <span>
          <b>{name}</b> {describe()}
        </span>
        <span className="home-needs__text">
          {item.text || t('needsYou.attachment', { defaultValue: 'Sent an attachment' })}
        </span>
      </button>
      <div className="home-needs__side">
        <time dateTime={item.at}>{formatTimeAgo(item.at)}</time>
        <span>
          {!isReplying && (
            <Tooltip title={replyLabel}>
              <button type="button" className="home-icon-button" aria-label={replyLabel} onClick={onStartReply}>
                <Reply size={15} aria-hidden />
              </button>
            </Tooltip>
          )}
          <Tooltip title={readLabel}>
            <button type="button" className="home-icon-button" aria-label={`${readLabel}: ${name}`} onClick={onMarkRead}>
              <Check size={15} aria-hidden />
            </button>
          </Tooltip>
        </span>
      </div>
      {isReplying && <ReplyBox label={replyLabel} shouldFocus={shouldFocus} onReply={onReply} />}
    </li>
  );
};

interface ReplyBoxProps {
  label: string;
  shouldFocus: boolean;
  onReply: (text: string) => Promise<void>;
}

const ReplyBox: React.FC<ReplyBoxProps> = ({ label, shouldFocus, onReply }) => {
  const { t } = useTranslation('home');
  const [text, setText] = useState('');
  const [isSending, setIsSending] = useState(false);

  const send = async () => {
    const trimmed = text.trim();
    if (!trimmed || isSending) return;
    setIsSending(true);
    try {
      await onReply(trimmed);
      message.success(t('needsYou.replySent', { defaultValue: 'Reply sent' }));
    } catch {
      message.error(t('needsYou.replyFailed', { defaultValue: "Couldn't send your reply. Please try again." }));
      setIsSending(false);
    }
  };

  return (
    <div className="home-needs__reply">
      <Input.TextArea
        autoFocus={shouldFocus}
        variant="borderless"
        autoSize={{ minRows: 1, maxRows: 5 }}
        maxLength={MAX_REPLY_LENGTH}
        value={text}
        disabled={isSending}
        placeholder={label}
        aria-label={label}
        onChange={event => setText(event.target.value)}
        onKeyDown={event => {
          // Enter sends and Shift+Enter starts a new line, as in the Inbox. While composing, Enter picks a word.
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          send();
        }}
      />
      <button
        type="button"
        className="home-needs__send"
        aria-label={t('needsYou.send', { defaultValue: 'Send' })}
        disabled={!text.trim() || isSending}
        onClick={send}
      >
        <SendHorizontal size={15} aria-hidden />
      </button>
    </div>
  );
};

export default HomeNeedsYouWidget;
