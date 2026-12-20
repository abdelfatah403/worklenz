import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useIsMuted,
  useIsSpeaking,
  useParticipants,
  type ReceivedChatMessage,
  type TrackReferenceOrPlaceholder,
} from '@livekit/components-react';
import { Track, type Participant } from 'livekit-client';
import dayjs from 'dayjs';
import {
  Hand,
  Mic,
  MicOff,
  MoreHorizontal,
  Power,
  Send,
  UserCheck,
  Users,
  Video,
  VideoOff,
  X,
} from 'lucide-react';

import { Dropdown, Popconfirm, message } from '@/shared/antd-imports';
import type { IMeetingJoinRequestItem } from '@/types/meetings/meetings.types';
import {
  displayName,
  initials,
  parseParticipantMetadata,
  personColor,
  resolveUserId,
} from './participantInfo';
import { useParticipantMenu } from './useParticipantMenu';
import { textDirection } from '@/utils/text-direction';
import { useRoomView } from './RoomViewContext';

type Panel = 'people' | 'chat';

interface RoomSidePanelProps {
  panel: Panel;
  isAdmin: boolean;
  requests: IMeetingJoinRequestItem[];
  respondingId: string | null;
  isEnding: boolean;
  chatMessages: ReceivedChatMessage[];
  /** False when the host turned chat off (only the host can still write). */
  allowChat: boolean;
  isSending: boolean;
  onSend: (text: string) => Promise<unknown>;
  onPanel: (panel: Panel | null) => void;
  onRespond: (requestId: string, action: 'approve' | 'reject') => void;
  onEndForAll: () => void;
}

const Avatar: React.FC<{ name: string; url?: string | null; colorKey: string; size?: number }> = ({
  name,
  url,
  colorKey,
  size = 30,
}) => (
  <span
    className="room-avatar"
    style={{ width: size, height: size, background: personColor(colorKey), fontSize: size * 0.38 }}
  >
    {url ? <img src={url} alt="" /> : initials(name)}
  </span>
);

const PersonRow: React.FC<{ participant: Participant }> = ({ participant }) => {
  const { t } = useTranslation('meetings');
  const metadata = parseParticipantMetadata(participant);
  const name = displayName(participant, metadata);
  const userId = resolveUserId(participant, metadata);
  const speaking = useIsSpeaking(participant);
  const micMuted = useIsMuted({
    participant,
    source: Track.Source.Microphone,
  } as TrackReferenceOrPlaceholder);
  const camOff = useIsMuted({
    participant,
    source: Track.Source.Camera,
  } as TrackReferenceOrPlaceholder);
  const menu = useParticipantMenu(participant);
  const handUp = useRoomView().hands.has(participant.identity);

  return (
    <Dropdown menu={menu} trigger={['contextMenu']}>
      <div className="room-person">
        <Avatar name={name} url={metadata.avatarUrl} colorKey={userId} />
        <div className="room-person__who">
          <div className="room-person__name">
            {name}
            {participant.isLocal ? ` ${t('youSuffix')}` : ''}
          </div>
          {metadata.isAdmin || speaking ? (
            <div className="room-person__sub">{speaking ? t('speaking') : t('hostBadge')}</div>
          ) : null}
        </div>
        {handUp ? (
          <span className="room-person__state is-hand" aria-label={t('handRaised')}>
            <Hand size={15} />
          </span>
        ) : null}
        <span
          className={`room-person__state${micMuted ? ' is-off' : speaking ? ' is-live' : ''}`}
          aria-label={micMuted ? t('mutedLabel') : t('micOnLabel')}
        >
          {micMuted ? <MicOff size={15} /> : <Mic size={15} />}
        </span>
        <span
          className={`room-person__state${camOff ? ' is-off' : ''}`}
          aria-label={camOff ? t('cameraOffLabel') : t('cameraOnLabel')}
        >
          {camOff ? <VideoOff size={15} /> : <Video size={15} />}
        </span>
        <Dropdown menu={menu} trigger={['click']} placement="bottomRight">
          <button type="button" className="room-person__more" aria-label={t('moreFor', { name })}>
            <MoreHorizontal size={15} />
          </button>
        </Dropdown>
      </div>
    </Dropdown>
  );
};

/** People (with join requests) and chat, beside the call. */
export const RoomSidePanel: React.FC<RoomSidePanelProps> = ({
  panel,
  isAdmin,
  requests,
  respondingId,
  isEnding,
  chatMessages,
  allowChat,
  isSending,
  onSend,
  onPanel,
  onRespond,
  onEndForAll,
}) => {
  const { t } = useTranslation('meetings');
  const participants = useParticipants();
  const view = useRoomView();
  const raised = view.handOrder
    .map(identity => participants.find(p => p.identity === identity))
    .filter((p): p is NonNullable<typeof p> => !!p);
  const pending = requests.filter(r => r.status === 'pending');
  const [text, setText] = useState('');
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (panel === 'chat' && listRef.current)
      listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [panel, chatMessages.length]);

  const send = async () => {
    const value = text.trim();
    if (!value || isSending) return;
    setText('');
    try {
      await onSend(value);
    } catch {
      setText(value);
      message.error(t('chatSendFailed'));
    }
  };

  // You first, then the host, then everyone by name.
  const sorted = [...participants].sort((a, b) => {
    if (a.isLocal !== b.isLocal) return a.isLocal ? -1 : 1;
    const ah = parseParticipantMetadata(a).isAdmin ? 0 : 1;
    const bh = parseParticipantMetadata(b).isAdmin ? 0 : 1;
    return ah - bh || displayName(a).localeCompare(displayName(b));
  });

  return (
    <aside className="room-panel" aria-label={panel === 'people' ? t('peopleTab') : t('chatTab')}>
      <div className="room-panel__head">
        <div className="room-panel__tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={panel === 'people'}
            className={panel === 'people' ? 'is-on' : ''}
            onClick={() => onPanel('people')}
          >
            <Users size={14} /> {t('peopleTab')} <em>{participants.length}</em>
            {pending.length ? <span className="room-panel__badge">{pending.length}</span> : null}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={panel === 'chat'}
            className={panel === 'chat' ? 'is-on' : ''}
            onClick={() => onPanel('chat')}
          >
            {t('chatTab')}
          </button>
        </div>
        <button
          type="button"
          className="room-panel__close"
          aria-label={t('closePanel')}
          onClick={() => onPanel(null)}
        >
          <X size={16} />
        </button>
      </div>

      {panel === 'people' ? (
        <>
          <div className="room-panel__body">
            {isAdmin && pending.length ? (
              <div className="room-knocks">
                {pending.length > 1 ? (
                  <button
                    type="button"
                    className="room-knocks__all"
                    disabled={!!respondingId}
                    onClick={() => pending.forEach(req => onRespond(req.id, 'approve'))}
                  >
                    <UserCheck size={15} /> {t('letEveryoneIn', { count: pending.length })}
                  </button>
                ) : null}
                {pending.map(req => (
                  <div key={req.id} className="room-knock">
                    <div className="room-knock__who">
                      <Avatar name={req.user_name} url={req.avatar_url} colorKey={req.user_id} />
                      <span>{t('wantsToJoin', { name: req.user_name })}</span>
                    </div>
                    <div className="room-knock__acts">
                      <button
                        type="button"
                        className="is-yes"
                        disabled={respondingId === req.id}
                        onClick={() => onRespond(req.id, 'approve')}
                      >
                        {t('letIn')}
                      </button>
                      <button
                        type="button"
                        disabled={respondingId === req.id}
                        onClick={() => onRespond(req.id, 'reject')}
                      >
                        {t('declineAction', { defaultValue: 'Decline' })}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
            {raised.length ? (
              <>
                <div className="room-panel__label">
                  {t('raisedHands')} <em>{raised.length}</em>
                </div>
                {raised.map((p, i) => (
                  <div key={p.identity} className="room-hand">
                    <span className="room-hand__n">{i + 1}</span>
                    <Hand size={15} className="room-hand__icon" />
                    <span className="room-hand__name">
                      {displayName(p)}
                      {p.isLocal ? ` ${t('youSuffix')}` : ''}
                    </span>
                    {p.isLocal ? (
                      <button type="button" onClick={view.toggleMyHand}>
                        {t('lowerHand')}
                      </button>
                    ) : isAdmin ? (
                      <button type="button" onClick={() => view.lowerHand(p)}>
                        {t('lowerHand')}
                      </button>
                    ) : null}
                  </div>
                ))}
              </>
            ) : null}
            <div className="room-panel__label">{t('inTheRoom')}</div>
            {sorted.map(p => (
              <PersonRow key={p.identity} participant={p} />
            ))}
          </div>
          {isAdmin ? (
            <div className="room-panel__host is-single">
              <Popconfirm
                title={t('endRoomConfirmTitle', { defaultValue: 'End and delete this room?' })}
                description={t('endRoomConfirmBody', {
                  defaultValue: 'Everyone will be disconnected immediately.',
                })}
                okText={t('endRoomConfirmOk', { defaultValue: 'End Room' })}
                cancelText={t('cancelButton', { defaultValue: 'Cancel' })}
                okButtonProps={{ danger: true, loading: isEnding }}
                onConfirm={onEndForAll}
              >
                <button type="button" className="is-danger" disabled={isEnding}>
                  <Power size={15} /> {t('endForAll')}
                </button>
              </Popconfirm>
            </div>
          ) : null}
        </>
      ) : (
        <>
          <div className="room-panel__body room-chat" ref={listRef}>
            {chatMessages.length ? (
              chatMessages.map(msg => {
                const from = msg.from;
                const name = from ? displayName(from) : '';
                const mine = !!from?.isLocal;
                return (
                  <div key={msg.id} className={`room-msg${mine ? ' is-mine' : ''}`}>
                    <div className="room-msg__meta">
                      <b>{mine ? t('youLabel') : name}</b> {dayjs(msg.timestamp).format('HH:mm')}
                    </div>
                    <div className="room-msg__text" dir={textDirection(msg.message)}>{msg.message}</div>
                  </div>
                );
              })
            ) : (
              <p className="room-chat__empty">{t('chatEmpty')}</p>
            )}
          </div>
          {!allowChat && !isAdmin ? (
            <p className="room-chat__off">{t('hostTurnedOffChat')}</p>
          ) : (
            <form
              className="room-chat__form"
              onSubmit={e => {
                e.preventDefault();
                void send();
              }}
            >
              <input
                dir={textDirection(text)}
                value={text}
                maxLength={2000}
                placeholder={t('chatPlaceholder')}
                aria-label={t('chatPlaceholder')}
                onChange={e => setText(e.target.value)}
              />
              <button
                type="submit"
                disabled={!text.trim() || isSending}
                aria-label={t('sendMessage')}
              >
                <Send size={16} />
              </button>
            </form>
          )}
        </>
      )}
    </aside>
  );
};
