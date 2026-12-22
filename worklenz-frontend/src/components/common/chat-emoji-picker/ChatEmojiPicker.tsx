import { useState } from 'react';
import { Popover, theme } from 'antd';
import { Smile } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import './chat-emoji-picker.css';

const GROUPS: { key: string; emojis: string[] }[] = [
  {
    key: 'smileys',
    emojis: [
      '😀',
      '😃',
      '😄',
      '😁',
      '😆',
      '😅',
      '🤣',
      '😂',
      '🙂',
      '😉',
      '😊',
      '😇',
      '🥰',
      '😍',
      '🤩',
      '😘',
      '😋',
      '😜',
      '🤪',
      '😎',
      '🤓',
      '🧐',
      '🤔',
      '🤨',
      '😐',
      '😶',
      '🙄',
      '😏',
      '😒',
      '😔',
      '😢',
      '😭',
      '😤',
      '😠',
      '🤯',
      '😳',
      '🥺',
      '😱',
      '😴',
      '🤤',
      '🤒',
      '🤕',
      '🤮',
      '🥳',
      '🤠',
      '🤗',
      '🤫',
      '🤭',
    ],
  },
  {
    key: 'gestures',
    emojis: [
      '👍',
      '👎',
      '👌',
      '✌️',
      '🤞',
      '🤟',
      '🤘',
      '👏',
      '🙌',
      '🙏',
      '💪',
      '🤝',
      '👋',
      '✋',
      '🖐️',
      '👉',
      '👈',
      '👆',
      '👇',
      '☝️',
      '✊',
      '👊',
      '🫶',
      '❤️',
      '🧡',
      '💛',
      '💚',
      '💙',
      '💜',
      '🖤',
      '💔',
      '💯',
    ],
  },
  {
    key: 'objects',
    emojis: [
      '🔥',
      '⭐',
      '✨',
      '🎉',
      '🎊',
      '🚀',
      '💡',
      '✅',
      '❌',
      '⚠️',
      '📌',
      '📎',
      '📅',
      '⏰',
      '📝',
      '📊',
      '💻',
      '📱',
      '🔧',
      '🐛',
      '👀',
      '🎯',
      '🏆',
      '🥇',
      '☕',
      '🍕',
      '🎂',
      '🌟',
      '🌈',
      '☀️',
      '🌙',
      '⚡',
    ],
  },
];

interface ChatEmojiPickerProps {
  onSelect: (emoji: string) => void;
  disabled?: boolean;
  /** The trigger's class (the chat composer's by default). */
  buttonClassName?: string;
  iconSize?: number;
}

/** WhatsApp-style emoji panel: a smiley button that opens a scrollable grid. */
const ChatEmojiPicker = ({
  onSelect,
  disabled,
  buttonClassName = 'chat-attach-btn',
  iconSize = 20,
}: ChatEmojiPickerProps) => {
  const { t } = useTranslation('project-view-updates');
  const { token } = theme.useToken();
  const [open, setOpen] = useState(false);
  const label = t('emojiButton', { defaultValue: 'Emoji' });

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      trigger="click"
      placement="topLeft"
      arrow={false}
      overlayInnerStyle={{ padding: 8 }}
      content={
        <div
          className="chat-emoji-panel"
          role="listbox"
          aria-label={label}
          style={
            {
              '--emoji-group-color': token.colorTextSecondary,
              '--emoji-hover-bg': token.colorFillSecondary,
            } as React.CSSProperties
          }
        >
          {GROUPS.map(group => (
            <div key={group.key} className="chat-emoji-group">
              <div className="chat-emoji-group-title">
                {t(`emojiGroups.${group.key}`, { defaultValue: group.key })}
              </div>
              <div className="chat-emoji-grid">
                {group.emojis.map(emoji => (
                  <button
                    key={emoji}
                    type="button"
                    role="option"
                    aria-selected={false}
                    className="chat-emoji-cell"
                    onClick={() => onSelect(emoji)}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      }
    >
      <button
        type="button"
        className={buttonClassName}
        disabled={disabled}
        aria-label={label}
        aria-expanded={open}
        style={{ flexShrink: 0 }}
      >
        <Smile size={iconSize} aria-hidden />
      </button>
    </Popover>
  );
};

export default ChatEmojiPicker;
