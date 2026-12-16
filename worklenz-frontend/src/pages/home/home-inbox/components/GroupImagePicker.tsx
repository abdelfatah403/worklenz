import React, { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Dropdown, message, Spin } from '@/shared/antd-imports';
import { Camera, Trash2 } from 'lucide-react';
import { toSquareImage } from '../utils/square-image';
import { ConversationAvatar } from './ConversationListItem';

interface GroupImagePickerProps {
  name: string;
  imageUrl?: string | null;
  size?: number;
  loading?: boolean;
  /** Without these the image is only shown. */
  onPick?: (dataUrl: string) => void;
  onRemove?: () => void;
}

/** A group's image. Whoever may change it taps it to choose, replace or remove it. */
const GroupImagePicker: React.FC<GroupImagePickerProps> = ({
  name,
  imageUrl,
  size = 88,
  loading = false,
  onPick,
  onRemove,
}) => {
  const { t } = useTranslation('home-inbox');
  const inputRef = useRef<HTMLInputElement>(null);
  const avatar = (
    <ConversationAvatar
      conversation={{ name, category: 'group', avatarUrl: imageUrl }}
      size={size}
    />
  );
  if (!onPick) return avatar;

  const handleFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = ''; // so the same file can be chosen again
    if (!file) return;
    try {
      onPick(await toSquareImage(file));
    } catch {
      message.error(
        t('imageNotReadable', { defaultValue: "This image can't be opened. Try another one." })
      );
    }
  };

  const label = imageUrl
    ? t('changeGroupImage', { defaultValue: 'Change group image' })
    : t('addGroupImage', { defaultValue: 'Add group image' });

  const choose = () => inputRef.current?.click();
  const hasMenu = !!imageUrl && !!onRemove;
  const button = (
    <button
      type="button"
      className="wl-group-image__btn"
      aria-label={label}
      title={label}
      disabled={loading}
      onClick={hasMenu ? undefined : choose}
    >
      {avatar}
      <span className="wl-group-image__badge" aria-hidden>
        {loading ? <Spin size="small" /> : <Camera size={14} />}
      </span>
    </button>
  );

  return (
    <div className="wl-group-image">
      {hasMenu ? (
        <Dropdown
          trigger={['click']}
          placement="bottom"
          menu={{
            items: [
              { key: 'change', icon: <Camera size={16} />, label, onClick: choose },
              {
                key: 'remove',
                danger: true,
                icon: <Trash2 size={16} />,
                label: t('removeGroupImage', { defaultValue: 'Remove image' }),
                onClick: onRemove,
              },
            ],
          }}
        >
          {button}
        </Dropdown>
      ) : (
        button
      )}
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        hidden
        onChange={event => void handleFile(event)}
      />
    </div>
  );
};

export default GroupImagePicker;
