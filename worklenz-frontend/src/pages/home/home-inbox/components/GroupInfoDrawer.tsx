import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Drawer, Dropdown, Flex, Input, Modal } from '@/shared/antd-imports';
import {
  ArrowLeft,
  CircleAlert,
  Crown,
  EllipsisVertical,
  LogOut,
  MessageCircle,
  Pencil,
  Search,
  Star,
  Trash2,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react';
import { teamChatsApiService } from '@/api/team-chats/team-chats.api.service';
import { ITeamChat, ITeamChatMember } from '@/types/home/team-chat.types';
import { IServerResponse } from '@/types/common.types';
import type { ChatMenuItems } from '../hooks/useChatActions';
import { useInboxVars } from '../hooks/useInboxVars';
import { useTeamPeople } from '../hooks/useTeamPeople';
import { PersonAvatar } from './ConversationListItem';
import GroupImagePicker from './GroupImagePicker';
import PeoplePicker from './PeoplePicker';

interface GroupInfoDrawerProps {
  open: boolean;
  chat: ITeamChat;
  userId?: string;
  isFavorite: boolean;
  onToggleFavorite: () => void;
  onSearch: () => void;
  onChanged: (chat: ITeamChat) => void;
  onLeave: () => void;
  onDelete: () => void;
  onMessageMember: (userId: string) => void;
  onClose: () => void;
}

/** A group's name and members. Admins can rename it and manage members; anyone can leave. */
const GroupInfoDrawer: React.FC<GroupInfoDrawerProps> = ({
  open,
  chat,
  userId,
  isFavorite,
  onToggleFavorite,
  onSearch,
  onChanged,
  onLeave,
  onDelete,
  onMessageMember,
  onClose,
}) => {
  const { t, i18n } = useTranslation('home-inbox');
  const inboxVars = useInboxVars();
  const [modal, modalHolder] = Modal.useModal();
  const [isRenaming, setIsRenaming] = useState(false);
  const [name, setName] = useState('');
  const [isAdding, setIsAdding] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const { people, loading } = useTeamPeople(open && isAdding);
  const isAdmin = chat.my_role === 'admin';

  useEffect(() => {
    setIsRenaming(false);
    setIsAdding(false);
    setSelectedIds([]);
  }, [open, chat.id]);

  const candidates = useMemo(() => {
    const memberIds = new Set(chat.members.map(member => member.user_id));
    return people.filter(person => !memberIds.has(person.id));
  }, [people, chat.members]);

  // The user first, then admins; everyone else keeps the server's order.
  const members = useMemo(() => {
    const rank = (member: ITeamChatMember) =>
      member.user_id === userId ? 0 : member.role === 'admin' ? 1 : 2;
    return [...chat.members].sort((a, b) => rank(a) - rank(b));
  }, [chat.members, userId]);

  /** Runs a change and hands the group's new state up. True when it worked. */
  const save = async (request: () => Promise<IServerResponse<ITeamChat | null>>) => {
    setSaving(true);
    try {
      const res = await request();
      if (!res.done) throw new Error(res.message || '');
      if (res.body) onChanged(res.body);
      return true;
    } catch {
      return false; // the API client has shown the error
    } finally {
      setSaving(false);
    }
  };

  const rename = async () => {
    const next = name.trim();
    if (!next || next === chat.name) {
      setIsRenaming(false);
      return;
    }
    if (await save(() => teamChatsApiService.renameGroup(chat.id, next))) setIsRenaming(false);
  };

  const addSelected = async () => {
    if (await save(() => teamChatsApiService.addMembers(chat.id, selectedIds))) {
      setIsAdding(false);
      setSelectedIds([]);
    }
  };

  const confirmRemove = (member: ITeamChatMember) =>
    modal.confirm({
      // Ant lays the icon out by this class
      icon: (
        <span className="anticon">
          <CircleAlert size={22} />
        </span>
      ),
      title: t('removeMember', { defaultValue: 'Remove from group' }),
      content: t('removeMemberConfirm', {
        defaultValue: '{{name}} will no longer see this group.',
        name: member.name,
      }),
      okText: t('remove', { defaultValue: 'Remove' }),
      okButtonProps: { danger: true },
      cancelText: t('cancel', { defaultValue: 'Cancel' }),
      onOk: async () => {
        await save(() => teamChatsApiService.removeMember(chat.id, member.user_id));
      },
    });

  const memberMenu = (member: ITeamChatMember): ChatMenuItems => {
    const items: ChatMenuItems = [];
    if (member.is_active) {
      items.push({
        key: 'message',
        icon: <MessageCircle size={16} />,
        label: t('messagePerson', { defaultValue: 'Send a message' }),
        onClick: () => onMessageMember(member.user_id),
      });
    }
    if (!isAdmin) return items;
    if (member.role === 'admin' || member.is_active) {
      const role = member.role === 'admin' ? 'member' : 'admin';
      items.push({
        key: 'role',
        icon: <Crown size={16} />,
        label:
          role === 'admin'
            ? t('makeAdmin', { defaultValue: 'Make group admin' })
            : t('removeAdmin', { defaultValue: 'Dismiss as admin' }),
        onClick: () =>
          void save(() => teamChatsApiService.setMemberRole(chat.id, member.user_id, role)),
      });
    }
    items.push({
      key: 'remove',
      danger: true,
      icon: <UserMinus size={16} />,
      label: t('removeMember', { defaultValue: 'Remove from group' }),
      onClick: () => confirmRemove(member),
    });
    return items;
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      placement="right"
      width="min(400px, 100vw)"
      closable={false}
      styles={{ body: { padding: 0 } }}
    >
      {modalHolder}
      <div className="wl-group" style={inboxVars}>
        <div className="wl-chat__header">
          <button
            type="button"
            className="wl-chat__icon-btn"
            onClick={isAdding ? () => setIsAdding(false) : onClose}
            aria-label={
              isAdding ? t('back', { defaultValue: 'Back' }) : t('close', { defaultValue: 'Close' })
            }
          >
            {isAdding ? <ArrowLeft size={18} /> : <X size={18} />}
          </button>
          <div className="wl-chat__name">
            {isAdding
              ? t('addMembers', { defaultValue: 'Add members' })
              : t('groupInfo', { defaultValue: 'Group info' })}
          </div>
        </div>

        {isAdding ? (
          <div className="wl-group__add">
            <PeoplePicker
              people={candidates}
              loading={loading}
              selectedIds={selectedIds}
              onPick={person =>
                setSelectedIds(prev =>
                  prev.includes(person.id)
                    ? prev.filter(id => id !== person.id)
                    : [...prev, person.id]
                )
              }
            />
            <Button
              type="primary"
              size="large"
              block
              disabled={!selectedIds.length}
              loading={saving}
              onClick={() => void addSelected()}
            >
              {t('addMembers', { defaultValue: 'Add members' })}
              {selectedIds.length > 0 && ` (${selectedIds.length})`}
            </Button>
          </div>
        ) : (
          <>
            <div className="wl-group__card wl-group__hero">
              <GroupImagePicker
                name={chat.name || ''}
                size={104}
                imageUrl={chat.image_url}
                loading={saving}
                onPick={
                  isAdmin
                    ? image => void save(() => teamChatsApiService.setGroupImage(chat.id, image))
                    : undefined
                }
                onRemove={() => void save(() => teamChatsApiService.removeGroupImage(chat.id))}
              />
              {isRenaming ? (
                <Flex gap={8} style={{ width: '100%' }}>
                  <Input
                    value={name}
                    maxLength={100}
                    autoFocus
                    onChange={event => setName(event.target.value)}
                    onPressEnter={() => void rename()}
                    onKeyDown={event => {
                      if (event.key !== 'Escape') return;
                      event.stopPropagation();
                      setIsRenaming(false);
                    }}
                    aria-label={t('groupName', { defaultValue: 'Group name' })}
                  />
                  <Button
                    type="primary"
                    loading={saving}
                    disabled={!name.trim()}
                    onClick={() => void rename()}
                  >
                    {t('save', { defaultValue: 'Save' })}
                  </Button>
                </Flex>
              ) : (
                <div className="wl-group__name">
                  <span>{chat.name}</span>
                  {isAdmin && (
                    <button
                      type="button"
                      className="wl-chat__icon-btn"
                      aria-label={t('renameGroup', { defaultValue: 'Rename group' })}
                      onClick={() => {
                        setName(chat.name || '');
                        setIsRenaming(true);
                      }}
                    >
                      <Pencil size={16} />
                    </button>
                  )}
                </div>
              )}
              <div className="wl-group__created">
                {t('createdOn', {
                  defaultValue: 'Created on {{date}}',
                  date: new Date(chat.created_at).toLocaleDateString(i18n.language, {
                    dateStyle: 'medium',
                  }),
                })}
              </div>
              <div className="wl-group__actions">
                {isAdmin && (
                  <button type="button" onClick={() => setIsAdding(true)}>
                    <UserPlus size={20} />
                    {t('add', { defaultValue: 'Add' })}
                  </button>
                )}
                <button type="button" onClick={onSearch}>
                  <Search size={20} />
                  {t('search', { defaultValue: 'Search' })}
                </button>
                <button type="button" aria-pressed={isFavorite} onClick={onToggleFavorite}>
                  <Star size={20} fill={isFavorite ? 'currentColor' : 'none'} />
                  {t('favorite', { defaultValue: 'Favorite' })}
                </button>
              </div>
            </div>

            <div className="wl-group__card">
              <div className="wl-group__section">
                {t('members', { defaultValue: 'Members' })}
                <span className="wl-group__count">{members.length}</span>
              </div>
              {members.map(member => {
                const isMe = member.user_id === userId;
                const menu = isMe ? [] : memberMenu(member);
                const detail = member.is_active
                  ? member.job_title
                  : t('noLongerInTeam', { defaultValue: 'No longer in the team' });
                return (
                  <div
                    key={member.user_id}
                    className={`wl-group__member${member.is_active ? '' : ' wl-group__member--inactive'}`}
                  >
                    <PersonAvatar name={member.name} avatarUrl={member.avatar_url} size={40} />
                    <span className="wl-people__body">
                      <span className="wl-people__name">
                        {isMe ? t('you', { defaultValue: 'You' }) : member.name}
                      </span>
                      {detail && <span className="wl-people__detail">{detail}</span>}
                    </span>
                    {member.role === 'admin' && (
                      <span className="wl-group__role">
                        {t('groupAdmin', { defaultValue: 'Group admin' })}
                      </span>
                    )}
                    {menu.length > 0 && (
                      <Dropdown menu={{ items: menu }} trigger={['click']} placement="bottomRight">
                        <button
                          type="button"
                          className="wl-chat__icon-btn"
                          aria-label={`${t('memberOptions', { defaultValue: 'Member options' })}: ${member.name}`}
                        >
                          <EllipsisVertical size={18} />
                        </button>
                      </Dropdown>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="wl-group__card">
              <button type="button" className="wl-group__danger" onClick={onLeave}>
                <LogOut size={18} />
                {t('leaveGroup', { defaultValue: 'Leave group' })}
              </button>
              {isAdmin && (
                <button type="button" className="wl-group__danger" onClick={onDelete}>
                  <Trash2 size={18} />
                  {t('deleteGroup', { defaultValue: 'Delete group' })}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </Drawer>
  );
};

export default GroupInfoDrawer;
