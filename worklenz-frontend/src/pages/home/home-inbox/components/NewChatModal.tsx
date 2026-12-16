import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Flex, Input, Modal, Segmented, Spin, Typography } from '@/shared/antd-imports';
import { ArrowLeft, CircleX, Search, User, Users, X } from 'lucide-react';
import { useGetProjectsByTeamQuery } from '@/api/home-page/home-page.api.service';
import { useGetClientsQuery } from '@/api/client-portal/client-portal-api';
import { useAppSelector } from '@/hooks/useAppSelector';
import { themeWiseColor } from '@utils/themeWiseColor';
import { InboxConversation } from '../hooks/useInboxConversations';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { teamChatsApiService } from '@/api/team-chats/team-chats.api.service';
import { ITeamChat } from '@/types/home/team-chat.types';
import { IServerResponse } from '@/types/common.types';
import { useInboxVars } from '../hooks/useInboxVars';
import { useTeamPeople } from '../hooks/useTeamPeople';
import GroupImagePicker from './GroupImagePicker';
import PeoplePicker from './PeoplePicker';

export type NewChatMode = 'people' | 'group' | 'project' | 'client';

interface NewChatModalProps {
  open: boolean;
  /** What the dialog opens on; the user can switch. */
  initialMode: NewChatMode;
  canChatWithClients: boolean;
  existingConversationIds: string[];
  clientConversations: InboxConversation[];
  onOpenTeamChat: (chat: ITeamChat) => void;
  onSelectProject: (project: { id: string; name?: string; colorCode?: string }) => void;
  onSelectClientConversation: (conversation: InboxConversation) => void;
  onStartClientChat: (client: { id: string; name: string }) => void;
  onClose: () => void;
}

// Starts (or reopens) a conversation: with a teammate, a new group of them, a
// project or a client.
const NewChatModal: React.FC<NewChatModalProps> = ({
  open,
  initialMode,
  canChatWithClients,
  existingConversationIds,
  clientConversations,
  onOpenTeamChat,
  onSelectProject,
  onSelectClientConversation,
  onStartClientChat,
  onClose,
}) => {
  const { t } = useTranslation('home-inbox');
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const inboxVars = useInboxVars();
  const [mode, setMode] = useState<NewChatMode>(initialMode);
  const [search, setSearch] = useState('');
  const [groupName, setGroupName] = useState('');
  const [groupImage, setGroupImage] = useState<string | null>(null);
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [starting, setStarting] = useState(false);
  const isTeamMode = mode === 'people' || mode === 'group';
  const { people, loading: isLoadingPeople } = useTeamPeople(open);

  const { data: projectsData, isLoading: isLoadingProjects } = useGetProjectsByTeamQuery(
    undefined,
    {
      skip: !open || mode !== 'project',
    }
  );
  const { data: clientsData, isLoading: isLoadingClients } = useGetClientsQuery(
    { page: 1, limit: 100, status: 'active' },
    { skip: !open || mode !== 'client' }
  );

  const border = themeWiseColor('#e8e8e8', '#303030', themeMode);
  const hoverBg = themeWiseColor('rgba(0,0,0,.04)', 'rgba(255,255,255,.06)', themeMode);
  const iconColor = themeWiseColor('#8c8c8c', '#8c8c8c', themeMode);

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setGroupName('');
    setGroupImage(null);
    setMemberIds([]);
  }, [open, initialMode]);

  // Clears stale search text when the modal reopens or the source list
  // changes, so a leftover project query doesn't hide every client (or vice versa).
  useEffect(() => {
    if (open) setSearch('');
  }, [open, mode]);

  const start = async (request: () => Promise<IServerResponse<ITeamChat>>) => {
    setStarting(true);
    try {
      const res = await request();
      if (!res.done || !res.body) throw new Error(res.message || '');
      onOpenTeamChat(res.body);
    } catch {
      // the API client has shown the error
    } finally {
      setStarting(false);
    }
  };

  const createGroup = async () => {
    const res = await teamChatsApiService.createGroup(groupName.trim(), memberIds);
    if (!res.done || !res.body || !groupImage) return res;
    // The group exists by now: without its image it still opens, and the image can be added there.
    const withImage = await teamChatsApiService
      .setGroupImage(res.body.id, groupImage)
      .catch(() => null);
    return withImage?.body ? withImage : res;
  };

  const projects = useMemo(() => {
    const list = (projectsData?.body || []).filter(p => p.id);
    const q = search.trim().toLowerCase();
    return q ? list.filter(p => (p.name || '').toLowerCase().includes(q)) : list;
  }, [projectsData, search]);

  const conversationByClientId = useMemo(() => {
    const map = new Map<string, InboxConversation>();
    clientConversations.forEach(c => {
      if (c.clientId) map.set(c.clientId, c);
    });
    return map;
  }, [clientConversations]);

  const clients = useMemo(() => {
    const list = clientsData?.body?.clients || [];
    const q = search.trim().toLowerCase();
    return q
      ? list.filter(
          c =>
            (c.name || '').toLowerCase().includes(q) ||
            (c.company_name || '').toLowerCase().includes(q)
        )
      : list;
  }, [clientsData, search]);

  const isLoading = mode === 'project' ? isLoadingProjects : isLoadingClients;

  const rowStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '10px 12px',
    cursor: 'pointer',
    borderBottom: `1px solid ${border}`,
    borderRadius: 6,
  };

  const nameStyle: React.CSSProperties = {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    fontSize: 13,
  };

  return (
    <Modal
      closeIcon={<X size={18} style={{ display: 'block' }} />}
      open={open}
      onCancel={onClose}
      footer={null}
      title={
        mode === 'group' ? (
          <Flex align="center" gap={8}>
            <Button
              type="text"
              shape="circle"
              size="small"
              icon={<ArrowLeft size={18} />}
              aria-label={t('back', { defaultValue: 'Back' })}
              onClick={() => setMode('people')}
            />
            {t('newGroup', { defaultValue: 'New group' })}
          </Flex>
        ) : (
          t('newChat', { defaultValue: 'New chat' })
        )
      }
      width={420}
      destroyOnHidden
    >
      {mode !== 'group' && (
        <Segmented
          block
          value={mode}
          onChange={value => setMode(value as NewChatMode)}
          options={[
            { value: 'people', label: t('people', { defaultValue: 'People' }) },
            { value: 'project', label: t('tabs.projects', { defaultValue: 'Projects' }) },
            ...(canChatWithClients
              ? [{ value: 'client', label: t('tabs.clients', { defaultValue: 'Clients' }) }]
              : []),
          ]}
          style={{ marginBottom: 12 }}
        />
      )}

      {isTeamMode && (
        <div style={inboxVars}>
          {mode === 'people' ? (
            <button
              type="button"
              className="wl-people__row"
              style={{ marginBottom: 8 }}
              onClick={() => setMode('group')}
            >
              <span className="wl-people__action-icon">
                <Users size={18} />
              </span>
              <span className="wl-people__name">
                {t('newGroup', { defaultValue: 'New group' })}
              </span>
            </button>
          ) : (
            <Flex align="center" gap={12} style={{ marginBottom: 12 }}>
              <GroupImagePicker
                name={groupName}
                imageUrl={groupImage}
                size={56}
                onPick={setGroupImage}
              />
              <Input
                placeholder={t('groupName', { defaultValue: 'Group name' })}
                value={groupName}
                maxLength={100}
                autoFocus
                size="large"
                onChange={e => setGroupName(e.target.value)}
              />
            </Flex>
          )}
          <PeoplePicker
            key={mode}
            people={people}
            loading={isLoadingPeople}
            disabled={starting}
            selectedIds={mode === 'group' ? memberIds : undefined}
            onPick={person => {
              if (mode === 'people') {
                void start(() => teamChatsApiService.openDirect(person.id));
                return;
              }
              setMemberIds(prev =>
                prev.includes(person.id)
                  ? prev.filter(id => id !== person.id)
                  : [...prev, person.id]
              );
            }}
          />
          {mode === 'group' && (
            <Button
              type="primary"
              size="large"
              block
              style={{ marginTop: 12 }}
              disabled={!groupName.trim() || !memberIds.length}
              loading={starting}
              onClick={() => void start(createGroup)}
            >
              {t('createGroup', { defaultValue: 'Create group' })}
              {memberIds.length > 0 && ` (${memberIds.length})`}
            </Button>
          )}
        </div>
      )}

      {!isTeamMode && (
        <>
          <Input
            placeholder={
              mode === 'project'
                ? t('searchProjects', { defaultValue: 'Search projects' })
                : t('searchClients', { defaultValue: 'Search clients' })
            }
            prefix={
              <Search
                size={18}
                style={{ color: themeWiseColor('#bfbfbf', '#6b6b6b', themeMode) }}
              />
            }
            value={search}
            onChange={e => setSearch(e.target.value)}
            allowClear={{ clearIcon: <CircleX size={14} style={{ display: 'block' }} /> }}
            autoFocus
            style={{ marginBottom: 12 }}
          />
          <div style={{ maxHeight: 360, overflowY: 'auto' }}>
            {isLoading ? (
              <Flex align="center" justify="center" style={{ padding: 24 }}>
                <Spin />
              </Flex>
            ) : mode === 'project' ? (
              projects.length === 0 ? (
                <Flex align="center" justify="center" style={{ padding: 24 }}>
                  <Typography.Text type="secondary">
                    {t('noProjectsFound', { defaultValue: 'No projects found' })}
                  </Typography.Text>
                </Flex>
              ) : (
                projects.map(project => (
                  <div
                    key={project.id}
                    onClick={() =>
                      onSelectProject({
                        id: project.id as string,
                        name: project.name,
                        colorCode: (project as any).color_code,
                      })
                    }
                    style={rowStyle}
                    onMouseEnter={e => (e.currentTarget.style.background = hoverBg)}
                    onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                  >
                    <span
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: '50%',
                        flexShrink: 0,
                        background: (project as any).color_code || '#1677ff',
                      }}
                    />
                    <span style={nameStyle}>{decodeHtmlEntities(project.name)}</span>
                    {existingConversationIds.includes(project.id as string) && (
                      <Typography.Text type="secondary" style={{ fontSize: 11, flexShrink: 0 }}>
                        {t('alreadyStarted', { defaultValue: 'Has messages' })}
                      </Typography.Text>
                    )}
                  </div>
                ))
              )
            ) : clients.length === 0 ? (
              <Flex align="center" justify="center" style={{ padding: 24 }}>
                <Typography.Text type="secondary">
                  {t('noClientsFound', { defaultValue: 'No clients found' })}
                </Typography.Text>
              </Flex>
            ) : (
              clients.map(client => {
                const existing = conversationByClientId.get(client.id);
                return (
                  <div
                    key={client.id}
                    onClick={() =>
                      existing
                        ? onSelectClientConversation(existing)
                        : onStartClientChat({
                            id: client.id,
                            name: decodeHtmlEntities(client.name),
                          })
                    }
                    style={rowStyle}
                    onMouseEnter={e => (e.currentTarget.style.background = hoverBg)}
                    onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                  >
                    <User size={18} style={{ flexShrink: 0, color: iconColor }} />
                    <span style={nameStyle}>{decodeHtmlEntities(client.name)}</span>
                    {existing && (
                      <Typography.Text type="secondary" style={{ fontSize: 11, flexShrink: 0 }}>
                        {t('alreadyStarted', { defaultValue: 'Has messages' })}
                      </Typography.Text>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </>
      )}
    </Modal>
  );
};

export default NewChatModal;
