import { CSSProperties, memo } from 'react';
import { Avatar } from 'antd';
import { useTranslation } from 'react-i18next';

import { IReferenceItem, IReferenceUploader } from '@/types/project/reference-board.types';

interface BoardUploaderLabelProps {
  item: IReferenceItem;
  /** Board zoom: the label is drawn in screen pixels, so it reads the same at any zoom. */
  scale: number;
  currentUser: IReferenceUploader | null;
}

/**
 * Who added an image or video, and when: a small chip at the bottom-left corner inside the item,
 * shown while the pointer is over the item or the item is selected. It is part of the board's
 * overlay, never of the item, so PNG and ZIP exports leave it out, and it lets every press through
 * to the item below (drag, resize, play).
 */
export const BoardUploaderLabel = memo(({ item, scale, currentUser }: BoardUploaderLabelProps) => {
  const { t, i18n } = useTranslation('project-view');

  const screenWidth = item.width * scale;
  const screenHeight = item.height * scale;
  // Too small on screen for a readable label: the item itself matters more.
  if (screenWidth < MIN_ITEM_SIDE_PX || screenHeight < MIN_ITEM_SIDE_PX) return null;

  const name =
    resolveUploaderName(item, currentUser) ?? t('referenceUploaderUnknown', { defaultValue: 'Unknown user' });
  const avatar = item.created_by_avatar ?? (item.created_by === currentUser?.id ? currentUser?.avatar : null);
  const date = formatUploadDate(item.created_at, i18n?.language);
  const label = date
    ? t('referenceUploadedByOn', { defaultValue: 'Uploaded by {{name}} on {{date}}', name, date })
    : t('referenceUploadedBy', { defaultValue: 'Uploaded by {{name}}', name });

  // A video's length sits at the same corner: the label goes just above it.
  const unit = Math.max(1, Math.min(item.width, item.height));
  const bottomOffset = item.type === 'video' && item.data.duration !== undefined ? unit * VIDEO_BADGE_SHARE : 0;

  return (
    <div
      style={{
        position: 'absolute',
        left: item.x,
        top: item.y + item.height - bottomOffset,
        width: 0,
        height: 0,
        pointerEvents: 'none',
      }}
    >
      <div
        role="note"
        aria-label={label}
        data-uploader-label={item.id}
        style={{
          ...chipStyle,
          // Offsets in board units that come to EDGE_PX on screen.
          left: EDGE_PX / scale,
          bottom: EDGE_PX / scale,
          maxWidth: Math.max(0, screenWidth - 2 * EDGE_PX),
          transform: `scale(${1 / scale})`,
        }}
      >
        <Avatar size={AVATAR_PX} src={avatar || undefined} style={avatarStyle} aria-hidden="true">
          {initialsOf(name)}
        </Avatar>
        <span style={ellipsisStyle}>{name}</span>
        {date && (
          <span aria-hidden="true" style={{ flexShrink: 0, opacity: 0.8 }}>
            · {date}
          </span>
        )}
      </div>
    </div>
  );
});

BoardUploaderLabel.displayName = 'BoardUploaderLabel';

/**
 * The name to show for who added `item`: the name the server sent, or the signed-in user's for an
 * item they added in this session (the server has not answered with a name for it yet).
 */
export const resolveUploaderName = (item: IReferenceItem, currentUser: IReferenceUploader | null): string | null => {
  if (item.created_by_name) return item.created_by_name;
  if (currentUser?.name && item.created_by === currentUser.id) return currentUser.name;
  return null;
};

/** "9 Dec 2026" (in the user's language), or '' when the date is missing or not a date. */
export const formatUploadDate = (iso: string | undefined, language?: string): string => {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short', year: 'numeric' };
  try {
    return new Intl.DateTimeFormat(toIntlLocale(language), options).format(date);
  } catch {
    return new Intl.DateTimeFormat(undefined, options).format(date);
  }
};

// The app's language codes that are not BCP 47 tags.
const toIntlLocale = (language?: string): string | undefined => {
  if (!language) return undefined;
  const lower = language.toLowerCase();
  if (lower === 'alb') return 'sq';
  if (lower === 'zh' || lower === 'zh_cn' || lower === 'zh-cn') return 'zh-CN';
  return language.replace('_', '-');
};

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part.charAt(0).toUpperCase())
    .join('') || '?';

const MIN_ITEM_SIDE_PX = 48;
const EDGE_PX = 6;
const AVATAR_PX = 16;
// Height of a video's length badge (see BoardVideo), as a share of the item's shorter side.
const VIDEO_BADGE_SHARE = 0.13;

// Sits on photos and video frames of any colour, so it does not follow the theme.
const chipStyle: CSSProperties = {
  position: 'absolute',
  transformOrigin: '0 100%',
  display: 'inline-flex',
  alignItems: 'center',
  gap: 6,
  padding: '2px 8px 2px 2px',
  borderRadius: 999,
  background: 'rgba(0, 0, 0, 0.62)',
  color: '#fff',
  fontSize: 12,
  lineHeight: '16px',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  boxSizing: 'border-box',
  pointerEvents: 'none',
};

const avatarStyle: CSSProperties = {
  flexShrink: 0,
  fontSize: 9,
  lineHeight: `${AVATAR_PX}px`,
  background: 'rgba(255, 255, 255, 0.28)',
  color: '#fff',
};

const ellipsisStyle: CSSProperties = {
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
};
