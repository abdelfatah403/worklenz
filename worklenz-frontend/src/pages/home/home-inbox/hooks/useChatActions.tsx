import React from 'react';
import { useTranslation } from 'react-i18next';
import { MenuProps, message, Modal } from '@/shared/antd-imports';
import { Archive, Bell, BellOff, CircleAlert, LogOut, Pin, Star, Trash2 } from 'lucide-react';
import { teamChatsApiService } from '@/api/team-chats/team-chats.api.service';
import { ITeamChat } from '@/types/home/team-chat.types';
import { IServerResponse } from '@/types/common.types';
import type { InboxConversation } from './useInboxConversations';
import type { InboxFlag } from './useInboxFlags';

export type ChatMenuItems = NonNullable<MenuProps['items']>;

interface ChatActionsOptions {
  userId?: string;
  pinnedIds: string[];
  onTogglePin: (conversationId: string) => void;
  onToggleFlag: (conversation: InboxConversation, flag: InboxFlag) => void;
  /** The chat is no longer in the user's list. */
  onGone: (chatId: string) => void;
}

/** What can be done with a chat from its row, its header or the group info. */
export const useChatActions = ({
  userId,
  pinnedIds,
  onTogglePin,
  onToggleFlag,
  onGone,
}: ChatActionsOptions) => {
  const { t } = useTranslation('home-inbox');
  const [modal, modalHolder] = Modal.useModal();

  const confirm = (
    chat: ITeamChat,
    texts: { title: string; content: string; okText: string },
    request: () => Promise<IServerResponse<unknown>>
  ) =>
    modal.confirm({
      // Ant lays the icon out by this class
      icon: (
        <span className="anticon">
          <CircleAlert size={22} />
        </span>
      ),
      ...texts,
      okButtonProps: { danger: true },
      cancelText: t('cancel', { defaultValue: 'Cancel' }),
      onOk: async () => {
        try {
          const res = await request();
          if (res.done) onGone(chat.id);
        } catch {
          // the API client has shown the error
        }
      },
    });

  const leaveGroup = (chat: ITeamChat) => {
    if (!userId) return;
    const title = t('leaveGroup', { defaultValue: 'Leave group' });
    confirm(
      chat,
      {
        title,
        content: t('leaveGroupConfirm', {
          defaultValue: 'You will no longer see this group or its messages.',
        }),
        okText: title,
      },
      () => teamChatsApiService.removeMember(chat.id, userId)
    );
  };

  const deleteChat = (chat: ITeamChat) =>
    confirm(
      chat,
      chat.type === 'group'
        ? {
            title: t('deleteGroup', { defaultValue: 'Delete group' }),
            content: t('deleteGroupConfirm', {
              defaultValue:
                'The group, its messages and its files will be deleted for everyone. This cannot be undone.',
            }),
            okText: t('delete', { defaultValue: 'Delete' }),
          }
        : {
            title: t('deleteChat', { defaultValue: 'Delete chat' }),
            content: t('deleteChatConfirm', {
              defaultValue:
                'The messages will be deleted for you only. The other person keeps them. This cannot be undone.',
            }),
            okText: t('delete', { defaultValue: 'Delete' }),
          },
      () => teamChatsApiService.deleteChat(chat.id)
    );

  const getMenuItems = (conversation: InboxConversation): ChatMenuItems => {
    const { teamChat, isFavorite, isArchived, isMuted } = conversation;
    const isPinned = pinnedIds.includes(conversation.id);
    const items: ChatMenuItems = [
      {
        key: 'pin',
        icon: isPinned ? <Pin size={16} fill="currentColor" /> : <Pin size={16} />,
        label: isPinned
          ? t('unpinChat', { defaultValue: 'Unpin chat' })
          : t('pinChat', { defaultValue: 'Pin chat' }),
        onClick: () => onTogglePin(conversation.id),
      },
      {
        key: 'favorite',
        icon: isFavorite ? <Star size={16} fill="currentColor" /> : <Star size={16} />,
        label: isFavorite
          ? t('removeFromFavorites', { defaultValue: 'Remove from favorites' })
          : t('addToFavorites', { defaultValue: 'Add to favorites' }),
        onClick: () => onToggleFlag(conversation, 'is_favorite'),
      },
      // Client chats send no notifications, so there is nothing to mute.
      ...(conversation.category === 'client'
        ? []
        : [
            {
              key: 'mute',
              icon: isMuted ? <Bell size={16} /> : <BellOff size={16} />,
              label: isMuted
                ? t('unmuteChat', { defaultValue: 'Unmute chat' })
                : t('muteChat', { defaultValue: 'Mute chat' }),
              onClick: () => {
                onToggleFlag(conversation, 'is_muted');
                if (!isMuted) {
                  message.info(
                    t('muteHint', { defaultValue: "You'll only be notified when someone mentions you." })
                  );
                }
              },
            },
          ]),
      {
        key: 'archive',
        icon: <Archive size={16} />,
        label: isArchived
          ? t('unarchiveChat', { defaultValue: 'Unarchive chat' })
          : t('archiveChat', { defaultValue: 'Archive chat' }),
        onClick: () => onToggleFlag(conversation, 'is_archived'),
      },
    ];
    if (!teamChat) return items;

    items.push({ type: 'divider' });
    if (teamChat.type === 'group') {
      items.push({
        key: 'leave',
        danger: true,
        icon: <LogOut size={16} />,
        label: t('leaveGroup', { defaultValue: 'Leave group' }),
        onClick: () => leaveGroup(teamChat),
      });
    }
    if (teamChat.type === 'direct' || teamChat.my_role === 'admin') {
      items.push({
        key: 'delete',
        danger: true,
        icon: <Trash2 size={16} />,
        label:
          teamChat.type === 'group'
            ? t('deleteGroup', { defaultValue: 'Delete group' })
            : t('deleteChat', { defaultValue: 'Delete chat' }),
        onClick: () => deleteChat(teamChat),
      });
    }
    return items;
  };

  return { getMenuItems, leaveGroup, deleteChat, modalHolder: modalHolder as React.ReactElement };
};
