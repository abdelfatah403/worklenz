import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ChevronDown,
  Copy,
  Image as ImageIcon,
  ListTodo,
  Pencil,
  Pin,
  PinOff,
  Reply,
  SmilePlus,
  Trash2,
} from 'lucide-react';

import { Drawer, Dropdown, MenuProps, Popover, Tooltip, theme } from '@/shared/antd-imports';
import { useMessageGestures } from './useMessageGestures';
import './chat-message-actions.css';

const MENU_ICON = { size: 18, strokeWidth: 1.75 };

interface ChatMessageActionsProps {
  isMine: boolean;
  reactions: string[];
  /** Emojis the current user already put on this message. */
  ownReactions: string[];
  isPinned: boolean;
  onReact: (emoji: string) => void;
  onReply: () => void;
  onPinToggle: () => void;
  /** Optional actions: the entry is left out when the handler is missing. */
  onCopy?: () => void;
  onCopyImage?: () => void;
  onConvertToTask?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  /** The message bubble; right-clicking it opens the menu. */
  children: React.ReactElement;
}

type OpenPanel = 'context' | 'more' | 'react' | 'sheet' | null;

interface MessageAction {
  key: string;
  icon: React.ReactElement;
  label: string;
  onClick: () => void;
  danger?: boolean;
}

const isTouchScreen = () => window.matchMedia?.('(pointer: coarse)')?.matches ?? false;

/**
 * Message actions, WhatsApp style. Hovering a message shows round react and
 * reply buttons beside the bubble and a chevron in its corner; the chevron and
 * a right-click open the same menu, with quick reactions floating above it.
 * On touch screens, swiping the bubble right replies, and pressing and holding
 * it opens the same actions as a bottom sheet.
 */
const ChatMessageActions = ({
  isMine,
  reactions,
  ownReactions,
  isPinned,
  onReact,
  onReply,
  onPinToggle,
  onCopy,
  onCopyImage,
  onConvertToTask,
  onEdit,
  onDelete,
  children,
}: ChatMessageActionsProps) => {
  const { t } = useTranslation('project-view-updates');
  const { token } = theme.useToken();
  const [openPanel, setOpenPanel] = useState<OpenPanel>(null);

  const panelProps = (panel: Exclude<OpenPanel, null>) => ({
    open: openPanel === panel,
    onOpenChange: (open: boolean) =>
      setOpenPanel(current => (open ? panel : current === panel ? null : current)),
  });

  // Finger still down from the long-press: lifting it must not close the sheet.
  const holdingRef = useRef(false);
  const { handlers, wasTouch } = useMessageGestures({
    onSwipeReply: onReply,
    onLongPress: () => {
      holdingRef.current = true;
      const release = () => {
        window.removeEventListener('pointerup', release);
        window.removeEventListener('pointercancel', release);
        window.setTimeout(() => {
          holdingRef.current = false;
        }, 50);
      };
      window.addEventListener('pointerup', release);
      window.addEventListener('pointercancel', release);
      setOpenPanel('sheet');
    },
  });

  const actions: MessageAction[] = [
    {
      key: 'reply',
      icon: <Reply {...MENU_ICON} />,
      label: t('actions.reply', { defaultValue: 'Reply' }),
      onClick: onReply,
    },
  ];
  if (onCopy) {
    actions.push({
      key: 'copy',
      icon: <Copy {...MENU_ICON} />,
      label: t('actions.copy', { defaultValue: 'Copy text' }),
      onClick: onCopy,
    });
  }
  if (onCopyImage) {
    actions.push({
      key: 'copyImage',
      icon: <ImageIcon {...MENU_ICON} />,
      label: t('actions.copyImage', { defaultValue: 'Copy image' }),
      onClick: onCopyImage,
    });
  }
  actions.push({
    key: 'pin',
    icon: isPinned ? <PinOff {...MENU_ICON} /> : <Pin {...MENU_ICON} />,
    label: isPinned
      ? t('actions.unpin', { defaultValue: 'Unpin message' })
      : t('actions.pin', { defaultValue: 'Pin message' }),
    onClick: onPinToggle,
  });
  if (onConvertToTask) {
    actions.push({
      key: 'convert',
      icon: <ListTodo {...MENU_ICON} />,
      label: t('actions.convertToTask', { defaultValue: 'Convert to task' }),
      onClick: onConvertToTask,
    });
  }
  if (onEdit) {
    actions.push({
      key: 'edit',
      icon: <Pencil {...MENU_ICON} />,
      label: t('actions.edit', { defaultValue: 'Edit' }),
      onClick: onEdit,
    });
  }
  if (onDelete) {
    actions.push({
      key: 'delete',
      danger: true,
      icon: <Trash2 {...MENU_ICON} />,
      label: t('deleteButton', { defaultValue: 'Delete' }),
      onClick: onDelete,
    });
  }

  const items: MenuProps['items'] = actions.flatMap(action =>
    action.danger ? [{ type: 'divider' as const }, { ...action }] : [{ ...action }]
  );

  const reactionRow = (
    <div className="chat-actions-reactions">
      {reactions.map(emoji => (
        <button
          key={emoji}
          type="button"
          aria-label={emoji}
          aria-pressed={ownReactions.includes(emoji)}
          className="chat-actions-emoji"
          onClick={() => {
            onReact(emoji);
            setOpenPanel(null);
          }}
        >
          {emoji}
        </button>
      ))}
    </div>
  );

  const colors = {
    '--chat-actions-bg': token.colorBgElevated,
    '--chat-actions-border': token.colorBorderSecondary,
    '--chat-actions-danger': token.colorError,
    '--chat-actions-danger-bg': token.colorErrorBg,
    '--chat-actions-hover': token.colorFillSecondary,
    '--chat-actions-active': token.colorPrimaryBg,
    '--chat-actions-icon': token.colorTextSecondary,
    '--chat-actions-text': token.colorText,
    '--chat-actions-shadow': token.boxShadowSecondary,
  } as React.CSSProperties;

  const renderMenu = (menu: React.ReactNode) => (
    <div className="chat-actions-popup" style={colors}>
      {reactionRow}
      <div className="chat-actions-card">
        {React.cloneElement(menu as React.ReactElement<{ style?: React.CSSProperties }>, {
          style: { boxShadow: 'none', background: 'transparent', padding: 0 },
        })}
      </div>
    </div>
  );

  // Keep the browser's own menu for links and selected text.
  const keepNativeMenu = (event: React.MouseEvent<HTMLElement>) => {
    const onLink = (event.target as HTMLElement).closest('a');
    if (onLink) {
      event.stopPropagation();
    } else if (wasTouch()) {
      // Android also fires this on long-press, where the sheet opens instead.
      event.preventDefault();
      event.stopPropagation();
    } else if (window.getSelection()?.toString()) {
      event.stopPropagation();
    }
  };

  const reactLabel = t('actions.react', { defaultValue: 'Add reaction' });
  const replyLabel = t('actions.reply', { defaultValue: 'Reply' });
  const moreLabel = t('actions.more', { defaultValue: 'More actions' });

  return (
    <>
      <span className="chat-actions-swipe-hint" style={colors} aria-hidden>
        <Reply size={17} strokeWidth={2} />
      </span>
      <Drawer
        open={openPanel === 'sheet'}
        onClose={() => {
          if (!holdingRef.current) setOpenPanel(null);
        }}
        placement="bottom"
        height="auto"
        closable={false}
        destroyOnHidden
        rootClassName="chat-actions-sheet"
        styles={{ body: { padding: 0 } }}
      >
        <div style={colors}>
          <div className="chat-actions-sheet-grip" aria-hidden />
          {reactionRow}
          {actions.map(action => (
            <button
              key={action.key}
              type="button"
              className={`chat-actions-sheet-item${action.danger ? ' is-danger' : ''}`}
              onClick={() => {
                setOpenPanel(null);
                action.onClick();
              }}
            >
              {action.icon}
              {action.label}
            </button>
          ))}
        </div>
      </Drawer>
      <div className={`chat-actions-side${openPanel === 'react' ? ' is-open' : ''}`} style={colors}>
        <Popover
          {...panelProps('react')}
          trigger="click"
          placement="top"
          arrow={false}
          styles={{ body: { padding: 0, background: 'transparent', boxShadow: 'none' } }}
          content={<div style={colors}>{reactionRow}</div>}
        >
          <button type="button" className="chat-actions-btn" aria-label={reactLabel}>
            <SmilePlus size={17} strokeWidth={1.75} />
          </button>
        </Popover>
        <Tooltip title={replyLabel}>
          <button
            type="button"
            className="chat-actions-btn"
            aria-label={replyLabel}
            onClick={onReply}
          >
            <Reply size={17} strokeWidth={1.75} />
          </button>
        </Tooltip>
      </div>
      <Dropdown
        open={openPanel === 'more'}
        onOpenChange={open => {
          if (open) setOpenPanel(isTouchScreen() ? 'sheet' : 'more');
          else setOpenPanel(current => (current === 'more' ? null : current));
        }}
        trigger={['click']}
        placement={isMine ? 'bottomRight' : 'bottomLeft'}
        menu={{ items }}
        popupRender={renderMenu}
      >
        <button
          type="button"
          className={`chat-actions-chevron${openPanel === 'more' ? ' is-open' : ''}`}
          aria-label={moreLabel}
        >
          <ChevronDown size={18} strokeWidth={2} />
        </button>
      </Dropdown>
      <Dropdown
        {...panelProps('context')}
        trigger={['contextMenu']}
        menu={{ items }}
        popupRender={renderMenu}
      >
        {React.cloneElement(children as React.ReactElement<React.HTMLAttributes<HTMLElement>>, {
          ...handlers,
          onContextMenuCapture: keepNativeMenu,
        })}
      </Dropdown>
    </>
  );
};

export default ChatMessageActions;
