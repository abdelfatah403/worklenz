import { CSSProperties, memo } from 'react';
import { useTranslation } from 'react-i18next';

import { Avatar, Tooltip } from '@/shared/antd-imports';
import { IBoardView } from '@/types/project/reference-board.types';
import { IBoardCursor, IBoardPeer } from './useBoardPresence';

interface BoardCursorsLayerProps {
  cursors: IBoardCursor[];
  view: IBoardView;
}

/**
 * Other people's pointers on the board: an arrow in their colour with their name. Positions are in
 * board coordinates, placed here with this viewer's own zoom and pan. Part of the overlay, never of
 * the board, so it takes no presses and is not exported.
 */
export const BoardCursorsLayer = memo(({ cursors, view }: BoardCursorsLayerProps) => (
  <div
    aria-hidden
    style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none', zIndex: 3 }}
  >
    {cursors.map(cursor => (
      <div
        key={cursor.id}
        data-board-cursor={cursor.userId}
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          transform: `translate(${cursor.x * view.scale + view.x}px, ${cursor.y * view.scale + view.y}px)`,
          // Updates arrive about 25 times a second: a short glide hides the steps between them.
          transition: 'transform 80ms linear',
          willChange: 'transform',
        }}
      >
        <svg
          width="18"
          height="22"
          viewBox="0 0 18 22"
          style={{ display: 'block', filter: 'drop-shadow(0 1px 1px rgba(0,0,0,0.3))' }}
        >
          <path
            d="M1 1 L1 17.5 L5.6 13.4 L8.6 20.4 L11.6 19.1 L8.7 12.3 L15 12.3 Z"
            fill={cursor.color}
            stroke="#ffffff"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </svg>
        <span style={{ ...labelStyle, background: cursor.color }}>{cursor.name}</span>
      </div>
    ))}
  </div>
));

BoardCursorsLayer.displayName = 'BoardCursorsLayer';

interface BoardPresenceAvatarsProps {
  peers: IBoardPeer[];
  currentUserId?: string;
}

/** Who has the board open right now, in the board's header (the signed-in user first). */
export const BoardPresenceAvatars = ({ peers, currentUserId }: BoardPresenceAvatarsProps) => {
  const { t } = useTranslation('project-view');
  if (peers.length < 2) return null;
  const ordered = [...peers].sort(
    (a, b) => Number(b.userId === currentUserId) - Number(a.userId === currentUserId)
  );
  return (
    <div
      role="group"
      aria-label={t('referencePresenceLabel', { defaultValue: 'On this board now' })}
      style={{ display: 'flex', alignItems: 'center', paddingInline: 4 }}
    >
      <Avatar.Group max={{ count: 5 }} size="small">
        {ordered.map(peer => {
          const label =
            peer.userId === currentUserId
              ? t('referencePresenceYou', { defaultValue: '{{name}} (you)', name: peer.name })
              : peer.name;
          return (
            <Tooltip key={peer.userId} title={label}>
              <Avatar
                src={peer.avatarUrl || undefined}
                alt={label}
                style={{
                  background: peer.color,
                  border: `2px solid ${peer.color}`,
                  color: '#ffffff',
                }}
              >
                {initials(peer.name)}
              </Avatar>
            </Tooltip>
          );
        })}
      </Avatar.Group>
    </div>
  );
};

const initials = (name: string): string =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0]?.toUpperCase() ?? '')
    .join('');

// Sits on the person's own colour, so it does not follow the theme.
const labelStyle: CSSProperties = {
  position: 'absolute',
  left: 14,
  top: 18,
  maxWidth: 160,
  padding: '1px 6px',
  borderRadius: 4,
  color: '#ffffff',
  fontSize: 12,
  lineHeight: '18px',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  boxShadow: '0 1px 2px rgba(0,0,0,0.25)',
};
