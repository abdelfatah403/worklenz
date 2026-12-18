import React, { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  VideoTrack,
  isTrackReference,
  useIsMuted,
  useIsSpeaking,
  useTracks,
  type TrackReferenceOrPlaceholder,
} from '@livekit/components-react';
import { Track } from 'livekit-client';
import { Crown, Hand, Mic, MicOff, MonitorUp, MoreHorizontal, Pin, Sparkles } from 'lucide-react';

import { Dropdown } from '@/shared/antd-imports';

import {
  displayName,
  gridColumns,
  initials,
  parseParticipantMetadata,
  personColor,
  resolveUserId,
} from './participantInfo';
import { useRoomView } from './RoomViewContext';
import { useRoomPrefs } from './RoomPrefs';
import { useParticipantMenu } from './useParticipantMenu';
import { ConnectionBars } from './ConnectionBars';

const Tile: React.FC<{ trackRef: TrackReferenceOrPlaceholder; small?: boolean }> = ({
  trackRef,
  small,
}) => {
  const { t } = useTranslation('meetings');
  const participant = trackRef.participant;
  const metadata = parseParticipantMetadata(participant);
  const name = displayName(participant, metadata);
  const speaking = useIsSpeaking(participant);
  const micMuted = useIsMuted({
    participant,
    source: Track.Source.Microphone,
  } as TrackReferenceOrPlaceholder);
  const isScreen = trackRef.source === Track.Source.ScreenShare;
  const videoOn =
    isTrackReference(trackRef) && !trackRef.publication.isMuted && !!trackRef.publication.track;
  const color = personColor(resolveUserId(participant, metadata));
  const view = useRoomView();
  const prefs = useRoomPrefs();
  const tileRef = useRef<HTMLDivElement>(null);
  const fullscreen = () => {
    const el = tileRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.();
  };
  const menu = useParticipantMenu(participant, fullscreen);
  const pinned = view.localPin === participant.identity;
  const spotlit = view.spotlight === participant.identity;
  const handIndex = isScreen ? -1 : view.handOrder.indexOf(participant.identity);
  const myReactions = isScreen ? [] : view.reactions.filter(r => r.identity === participant.identity);

  return (
    <Dropdown menu={menu} trigger={['contextMenu']}>
      <div
        ref={tileRef}
        className={`room-tile${speaking && !isScreen ? ' is-speaking' : ''}${isScreen ? ' is-screen' : ''}${small ? ' is-small' : ''}`}
        onDoubleClick={fullscreen}
      >
        {pinned || spotlit ? (
          <span className="room-tile__flag" title={pinned ? t('pinnedForYou') : t('spotlitByHost')}>
            {pinned ? <Pin size={12} /> : <Sparkles size={12} />}
            <span>{pinned ? t('pinnedForYou') : t('spotlitByHost')}</span>
          </span>
        ) : null}
        {handIndex >= 0 ? (
          <span className="room-tile__hand" title={t('handRaised')}>
            <Hand size={14} />
            {view.handOrder.length > 1 ? <b>{handIndex + 1}</b> : null}
          </span>
        ) : null}
        {myReactions.length ? (
          <span className="room-tile__reactions" aria-live="polite">
            {myReactions.map(r => (
              <span key={r.id} className="room-tile__reaction">
                {r.emoji}
              </span>
            ))}
          </span>
        ) : null}
        <Dropdown menu={menu} trigger={['click']} placement="bottomRight">
          <button
            type="button"
            className="room-tile__more"
            aria-label={t('moreFor', { name })}
            onClick={e => e.stopPropagation()}
          >
            <MoreHorizontal size={16} />
          </button>
        </Dropdown>
        {videoOn && isTrackReference(trackRef) ? (
          <VideoTrack
            trackRef={trackRef}
            className={`room-tile__video${participant.isLocal && !isScreen && prefs.mirror ? ' is-mirror' : ''}`}
          />
        ) : (
          <span className="room-tile__face" style={{ background: color }}>
            {metadata.avatarUrl ? <img src={metadata.avatarUrl} alt="" /> : initials(name)}
          </span>
        )}
        <div className="room-tile__name">
          {isScreen ? (
            <>
              <MonitorUp size={13} />{' '}
              {t('presenting', { name: participant.isLocal ? t('youLower') : name })}
            </>
          ) : (
            <>
              {!micMuted ? <Mic size={13} className={speaking ? 'is-live' : ''} /> : null}
              <span className="room-tile__label">
                {name}
                {participant.isLocal ? ` ${t('youSuffix')}` : ''}
              </span>
              <ConnectionBars participant={participant} />
              {metadata.isAdmin ? (
                <span className="room-tile__host">
                  <Crown size={11} /> {t('hostBadge')}
                </span>
              ) : null}
            </>
          )}
        </div>
        {!isScreen && micMuted ? (
          <span className="room-tile__muted" aria-label={t('mutedLabel')}>
            <MicOff size={14} />
          </span>
        ) : null}
      </div>
    </Dropdown>
  );
};

/** Everyone's camera (or initials), and a big view of any shared screen with the cameras beside it. */
/** Memoised: tiles follow LiveKit themselves, so the room's own redraws don't redraw every tile. */
export const RoomStage: React.FC = React.memo(function RoomStage() {
  const tracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false }
  );
  const screens = tracks.filter(
    tr => tr.source === Track.Source.ScreenShare && isTrackReference(tr)
  );
  const cameras = tracks.filter(tr => tr.source === Track.Source.Camera);
  const key = (tr: TrackReferenceOrPlaceholder) => `${tr.participant.identity}:${tr.source}`;
  const { focus } = useRoomView();

  // Big view: the pinned or spotlit person (their shared screen if they share one), else any shared screen.
  const focused =
    (focus &&
      (screens.find(tr => tr.participant.identity === focus) ??
        cameras.find(tr => tr.participant.identity === focus))) ||
    screens[0];
  if (focused && tracks.length > 1) {
    const rest = [...screens, ...cameras].filter(tr => key(tr) !== key(focused));
    return (
      <div className="room-stage is-focus">
        <div className="room-stage__focus">
          <Tile trackRef={focused} />
        </div>
        {rest.length ? (
          <div className="room-stage__strip">
            {rest.map(tr => (
              <Tile key={key(tr)} trackRef={tr} small />
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  const cols = gridColumns(cameras.length);
  const rows = Math.max(1, Math.ceil(cameras.length / cols));
  return (
    <div
      className="room-stage"
      style={{
        gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
        gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
      }}
    >
      {cameras.map(tr => (
        <Tile key={key(tr)} trackRef={tr} />
      ))}
    </div>
  );
});
