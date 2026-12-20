import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Input, Spin } from '@/shared/antd-imports';
import { CircleX, Search, X } from 'lucide-react';
import { ChatThreadKind } from '@/api/team-chats/chat-thread-api';
import { teamChatsApiService } from '@/api/team-chats/team-chats.api.service';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAuthService } from '@/hooks/useAuth';
import { IChatSearchResult } from '@/types/home/team-chat.types';
import { hasBusinessFeatureAccess } from '@/utils/subscription-utils';
import { useInboxVars } from '../hooks/useInboxVars';
import { searchLoadedMessages, splitMatches } from '../utils/message-search';
import { textDirection } from '@/utils/text-direction';
import { formatTime, PersonAvatar } from './ConversationListItem';

const HISTORY_LIMIT_MS = 90 * 24 * 60 * 60 * 1000;

interface ChatSearchPanelProps {
  /** Project id, or the id of a personal/group chat. */
  threadId: string;
  kind: ChatThreadKind;
  onOpenMessage: (messageId: string) => void;
  onClose: () => void;
}

/** Finds messages in the open chat. Picking one scrolls the thread to it. */
const ChatSearchPanel: React.FC<ChatSearchPanelProps> = ({
  threadId,
  kind,
  onOpenMessage,
  onClose,
}) => {
  const { t, i18n } = useTranslation('home-inbox');
  const inboxVars = useInboxVars();
  const session = useAuthService().getCurrentSession();
  const isHistoryLimited = !hasBusinessFeatureAccess(session);
  const updates = useAppSelector(state => state.updatesReducer);
  const [search, setSearch] = useState('');
  const [serverResults, setServerResults] = useState<IChatSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const query = search.trim();

  // Personal and group chats load in pages, so the server searches them.
  useEffect(() => {
    if (kind !== 'chat' || !query) {
      setServerResults([]);
      setLoading(false);
      return;
    }
    let isCurrent = true;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await teamChatsApiService.searchMessages(threadId, query);
        if (isCurrent) setServerResults((res.done && res.body) || []);
      } catch {
        if (isCurrent) setServerResults([]);
      } finally {
        if (isCurrent) setLoading(false);
      }
    }, 300);
    return () => {
      isCurrent = false;
      window.clearTimeout(timer);
    };
  }, [kind, threadId, query]);

  // A project's thread is loaded whole. Messages the plan hides stay hidden here too.
  const loadedResults = useMemo(() => {
    if (kind !== 'project' || updates.threadId !== threadId) return [];
    const oldest = isHistoryLimited ? Date.now() - HISTORY_LIMIT_MS : 0;
    return searchLoadedMessages(
      updates.updatesList.filter(
        item => !oldest || !item.created_at || new Date(item.created_at).getTime() >= oldest
      ),
      query
    );
  }, [kind, threadId, updates.threadId, updates.updatesList, isHistoryLimited, query]);

  const results = kind === 'chat' ? serverResults : loadedResults;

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
          {t('searchMessages', { defaultValue: 'Search messages' })}
        </div>
      </div>
      <div className="wl-search__input">
        <Input
          autoFocus
          allowClear={{ clearIcon: <CircleX size={14} style={{ display: 'block' }} /> }}
          maxLength={100}
          variant="filled"
          prefix={<Search size={18} style={{ opacity: 0.45 }} />}
          placeholder={t('searchMessages', { defaultValue: 'Search messages' })}
          value={search}
          onChange={event => setSearch(event.target.value)}
          style={{ borderRadius: 999 }}
        />
      </div>
      <div className="wl-search__results">
        {loading && results.length === 0 ? (
          <div className="wl-search__note">
            <Spin />
          </div>
        ) : results.length === 0 ? (
          <div className="wl-search__note">
            {query
              ? t('noMessagesFound', { defaultValue: 'No messages found' })
              : t('searchMessagesHint', { defaultValue: 'Search for messages in this chat' })}
          </div>
        ) : (
          results.map(result => (
            <button
              key={result.id}
              type="button"
              className="wl-search__result"
              onClick={() => onOpenMessage(result.id)}
            >
              <PersonAvatar name={result.created_by} avatarUrl={result.avatar_url} size={32} />
              <span className="wl-search__result-body">
                <span className="wl-search__result-top">
                  <span className="wl-people__name">{result.created_by}</span>
                  <span className="wl-conv__time">
                    {formatTime(
                      result.created_at,
                      t('yesterday', { defaultValue: 'Yesterday' }),
                      i18n.language
                    )}
                  </span>
                </span>
                <span className="wl-search__text" dir={textDirection(result.text)}>
                  {splitMatches(result.text, query).map((part, index) =>
                    part.isMatch ? <mark key={index}>{part.text}</mark> : part.text
                  )}
                </span>
              </span>
            </button>
          ))
        )}
      </div>
    </div>
  );
};

export default ChatSearchPanel;
