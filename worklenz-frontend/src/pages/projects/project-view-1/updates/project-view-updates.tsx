import { fetchUnreadCount } from '@/features/navbar/notificationSlice';
import { LinkPreviewCard, LinkPreviewDraft } from '@/components/common/link-preview/LinkPreviewCard';
import { getFirstLink } from '@/components/common/link-preview/link-previews';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useFileDropPaste } from '@/hooks/useFileDropPaste';
import { canCopyImages, copyImage } from '@/utils/copy-image';
import {
  Button,
  Flex,
  Modal,
  Space,
  Spin,
  theme,
  Tooltip,
  Input,
  message,
  Typography,
  Popover,
} from '@/shared/antd-imports';
import {
  CircleAlert,
  MessageCircle,
  ImageUp,
  Paperclip,
  Pin,
  Reply,
  SendHorizontal,
  Video,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import { useTranslation } from 'react-i18next';
import { useMediaQuery } from 'react-responsive';

import { useAppDispatch, useAppSelector } from '@/app/store';
import { useSocket } from '@/socket/socketContext';
import { SocketEvents } from '@/shared/socket-events';
import {
  getProjectComments,
  loadOlderChatMessages,
  addCommentFromSocket,
  createProjectComment,
  deleteProjectComment,
  addReactionToComment,
  updateCommentAfterEdit,
  markCommentDeleted,
  updateCommentPinState,
} from '@/features/projects/singleProject/updates/updatesSlice';
import {
  setSelectedTaskId,
  setShowTaskDrawer,
  fetchTask,
} from '@/features/task-drawer/task-drawer.slice';
import { setProjectId } from '@/features/project/project.slice';
import { IProjectUpdateCommentViewModel } from '@/types/project/project.types';
import { toggleUpgradeModal } from '@/features/admin-center/admin-center.slice';
import { useAppSumoTracking } from '@/hooks/useAppSumoTracking';
import { AppSumoUpsellEvents } from '@/types/mixpanel-events.types';
import {
  ChatThreadKind,
  getChatThreadApi,
  getChatThreadEvents,
} from '@/api/team-chats/chat-thread-api';
import { teamChatsApiService } from '@/api/team-chats/team-chats.api.service';
import { ITeamChat } from '@/types/home/team-chat.types';
import { useProjectChatParticipants } from '@/hooks/useProjectChatParticipants';
import { useAuthService } from '@/hooks/useAuth';
import { useOpenPersonChat } from '@/hooks/useOpenPersonChat';
import {
  ChatMediaAttachment,
  isAudioAttachment,
  isImageAttachment,
  isVideoAttachment,
} from '@/components/common/chat-media-attachment/ChatMediaAttachment';
import { VoiceRecorderButton } from '@/components/common/voice-recorder/VoiceRecorderButton';
import { hasBusinessFeatureAccess } from '@/utils/subscription-utils';
import {
  RichCommentEditor,
  RichCommentChange,
  MentionMemberOption,
} from '@/components/common/rich-comment-editor';
import { formatDateForSeparator, isDifferentDay } from '@/utils/chatDateFormat';
import { fromNow } from '@/utils/dateUtils';
import { toTwoPartName } from '@/utils/two-part-name';
import {
  CHAT_MAX_UPLOAD_BYTES,
  formatFileSize,
  readFileAsDataUrl,
  uploadChatAttachment,
} from '@/utils/chat-attachment-upload';
import { themeWiseColor } from '@utils/themeWiseColor';
import SingleAvatar from '@/components/common/single-avatar/single-avatar';
import ChatEmptyState from './ChatEmptyState';
import CustomMentionsInput from './CustomMentionsInput';
import ChatEmojiPicker from '@/components/common/chat-emoji-picker/ChatEmojiPicker';
import ChatMessageActions from '@/components/common/chat-message-actions/ChatMessageActions';
import VoiceMessagePlayer from '@/components/common/voice-message-player/VoiceMessagePlayer';
import '@/styles/chat-thread.css';
import { textDirection } from '@/utils/text-direction';
import './project-view-updates.css';

dayjs.extend(relativeTime);

const { useToken } = theme;

const REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🎉', '🔥'];

/**
 * Escapes plain text string into safe HTML entities using DOM textContent assignment.
 *
 * @param text - Plain text string to escape
 * @returns Escaped HTML string
 */
const escapeHtml = (text: string) => {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
};

/**
 * Wraps bare http(s) URLs that appear as plain text in anchor tags so they render as
 * clickable links. Walks text nodes only, leaving existing <a> tags and mention spans untouched.
 *
 * @param html - HTML content string
 * @returns HTML string with text URLs converted to clickable links
 */
const autoLinkUrls = (html: string) => {
  if (!html || !/https?:\/\//i.test(html)) return html;
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const targets: Text[] = [];
  let node: Node | null;
  while ((node = walker.nextNode())) {
    if ((node.parentElement as HTMLElement)?.closest('a')) continue;
    if (/https?:\/\//i.test(node.nodeValue || '')) targets.push(node as Text);
  }
  targets.forEach(textNode => {
    const text = textNode.nodeValue || '';
    const frag = doc.createDocumentFragment();
    const re = /https?:\/\/[^\s<>"]+/gi;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text))) {
      const url = match[0].replace(/[.,;:!?)]+$/, '');
      if (match.index > lastIndex) {
        frag.appendChild(doc.createTextNode(text.slice(lastIndex, match.index)));
      }
      const a = doc.createElement('a');
      a.setAttribute('href', url);
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
      a.textContent = url;
      frag.appendChild(a);
      lastIndex = match.index + url.length;
    }
    if (lastIndex < text.length) frag.appendChild(doc.createTextNode(text.slice(lastIndex)));
    textNode.parentNode?.replaceChild(frag, textNode);
  });
  return doc.body.innerHTML;
};

const NO_MESSAGES: IProjectUpdateCommentViewModel[] = [];

interface ProjectViewUpdatesProps {
  // Overrides the route param - lets this feed be embedded outside the
  // project page (e.g. the Home > Inbox "Projects" tab).
  projectId?: string;
  /** Shows a personal or group chat instead of a project's thread. */
  chat?: Pick<ITeamChat, 'id' | 'type' | 'name' | 'image_url' | 'members'>;
  /** Scrolls to a message, loading back to it when needed. Cleared through onJumped. */
  jumpToId?: string | null;
  onJumped?: () => void;
  /** Opens the personal chat with someone who was mentioned. Goes to the inbox when omitted. */
  onOpenPerson?: (userId: string) => void;
  /** Scroll to this comment and flash it once the list has loaded (notification deep link). */
  highlightCommentId?: string | null;
  // Fills the parent container instead of sizing against the viewport.
  fullHeight?: boolean;
}

/**
 * Project updates conversation for posting rich comments, mentioning colleagues,
 * attaching files, adding reactions, and editing comments in real time.
 *
 * @param props - Optional projectId override and fullHeight layout flag
 * @returns The rendered project updates thread component
 */
// Stable per-author colour, as WhatsApp assigns in group chats
const authorColorIndex = (name = ''): number => {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  return hash % 8;
};

type PendingChatFile = {
  id: string;
  file: File;
  name: string;
  type: string;
  size: number;
  previewUrl?: string;
};

/** Wraps a picked or recorded file for the composer queue. */
const toPendingFile = (file: File): PendingChatFile => ({
  id: `${file.name}-${file.size}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  file,
  name: file.name,
  type: file.type,
  size: file.size,
  // Images get a thumbnail and audio a player, both from a local object URL.
  previewUrl:
    isImageAttachment(file.type, file.name) || isAudioAttachment(file.type, file.name)
      ? URL.createObjectURL(file)
      : undefined,
});

const ProjectViewUpdates = ({
  projectId: projectIdProp,
  chat,
  onOpenPerson,
  jumpToId,
  onJumped,
  highlightCommentId,
  fullHeight,
}: ProjectViewUpdatesProps = {}) => {
  const { projectId: routeProjectId } = useParams<{ projectId: string }>();
  const kind: ChatThreadKind = chat ? 'chat' : 'project';
  const threadId = chat ? chat.id : projectIdProp || routeProjectId;
  const api = getChatThreadApi(kind);
  const dispatch = useAppDispatch();
  const { socket } = useSocket();
  const { t, i18n } = useTranslation('project-view-updates');
  const { token } = useToken();
  const [modal, modalHolder] = Modal.useModal();
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const authService = useAuthService();
  const currentSession = useMemo(() => authService.getCurrentSession(), [authService]);
  const hasBusinessAccess = hasBusinessFeatureAccess(currentSession);
  const { trackAppSumoEvent } = useAppSumoTracking();
  const isAppSumoUser = String(currentSession?.subscription_type || '')
    .toLowerCase()
    .includes('appsumo');

  const listRef = useRef<HTMLDivElement>(null);
  // On-screen keyboards have no Shift+Enter: Return breaks the line, the button sends.
  const isTouchScreen = useMediaQuery({ query: '(pointer: coarse)' });

  const updates = useAppSelector(state => state.updatesReducer);
  // Until this thread is requested, the store still holds the previous one's messages.
  const isCurrentThread = updates.threadId === threadId;
  const updatesList = isCurrentThread ? updates.updatesList : NO_MESSAGES;
  const loading = updates.loading || !isCurrentThread;
  const hasMore = isCurrentThread && updates.hasMore;
  const user = useAppSelector(state => state.userReducer);
  // Only members of the project can be mentioned (not the Owners/Admins or Team Leads who can read the chat
  // without being members; the server drops any other mention too).
  const { participants } = useProjectChatParticipants(kind === 'project' ? threadId : null);
  // Who can be mentioned. In a personal chat there is nobody else to point at.
  const chatMembers = chat?.members;
  const chatType = chat?.type;
  const members = useMemo(() => {
    if (!chatType) return participants.filter(participant => participant.is_project_member);
    if (chatType === 'direct') return [];
    return (chatMembers || [])
      .filter(member => member.is_active && member.user_id !== user.id)
      .map(member => ({
        id: member.user_id,
        team_member_id: member.user_id,
        name: member.name,
        avatar_url: member.avatar_url,
      }));
  }, [chatType, chatMembers, participants, user.id]);

  const [submitting, setSubmitting] = useState(false);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  const [commentValue, setCommentValue] = useState('');
  /** The link whose preview was closed before sending. */
  const [closedLink, setClosedLink] = useState<string | null>(null);
  const [selectedMembers, setSelectedMembers] = useState<
    { id: string; team_member_id: string; name: string; user_id?: string }[]
  >([]);

  const [editSelectedMembers, setEditSelectedMembers] = useState<
    { id: string; team_member_id: string; name: string; user_id?: string }[]
  >([]);

  const [replyTo, setReplyTo] = useState<IProjectUpdateCommentViewModel | null>(null);
  // Files stay as `File` handles (never read into memory as base64) and are
  // streamed straight to storage on send, so size is only capped at 6 GB.
  const [pendingFiles, setPendingFiles] = useState<PendingChatFile[]>([]);
  const [uploadProgress, setUploadProgress] = useState<Record<string, number>>({});
  const [uploadingAttachment, setUploadingAttachment] = useState(false);
  const pendingFilesRef = useRef(pendingFiles);
  pendingFilesRef.current = pendingFiles;

  useEffect(
    () => () => {
      pendingFilesRef.current.forEach(file => {
        if (file.previewUrl) URL.revokeObjectURL(file.previewUrl);
      });
    },
    []
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Plain-text version of a comment (mentions substituted, tags stripped) —
  // used for reply snippets and convert-to-task titles.
  const toPlainText = useCallback((item: IProjectUpdateCommentViewModel) => {
    const div = document.createElement('div');
    div.innerHTML = (item.content || '').replace(/<br\s*\/?>/gi, ' ');
    let text = div.textContent || div.innerText || '';
    (item.mentions || []).forEach((mention: any, index: number) => {
      const name = mention?.user_name || mention?.name;
      if (!name) return;
      text = text.replace(new RegExp(`\\{${index}\\}`, 'g'), `@${name}`);
    });
    return text.replace(/\s+/g, ' ').trim();
  }, []);

  useEffect(() => {
    setPendingFiles([]);
    if (threadId) {
      dispatch(getProjectComments({ id: threadId, kind }));
      // Opening the conversation clears its unread badge (Inbox + project tab)
      getChatThreadApi(kind)
        .markConversationRead(threadId)
        // The bell's notification about this chat was read with it.
        .then(() => void (kind === 'project' && dispatch(fetchUnreadCount())))
        .catch(() => {});
    }
  }, [threadId, kind, dispatch]);

  useEffect(() => {
    if (!socket || !threadId) return;
    const events = getChatThreadEvents(kind);
    const refetch = () => dispatch(getProjectComments({ id: threadId, kind }));
    /** Payloads name their project or chat: skip what belongs to another one. */
    const isOther = (payload: any) => {
      const id = payload?.chat_id || payload?.project_id;
      return !!id && id !== threadId;
    };

    let readTimer: ReturnType<typeof setTimeout> | undefined;
    const handleNewComment = (payload: any) => {
      if (!payload || isOther(payload)) return;
      // Chat events carry the whole message; project events only announce it.
      if (payload.message) dispatch(addCommentFromSocket(payload.message));
      else refetch();
      if (document.visibilityState === 'visible') {
        // Once for a burst, and after the server has made its notification, which this clears too.
        clearTimeout(readTimer);
        readTimer = setTimeout(() => {
          getChatThreadApi(kind)
            .markConversationRead(threadId)
            .then(() => void (kind === 'project' && dispatch(fetchUnreadCount())))
            .catch(() => {});
        }, 800);
      }
    };

    const handleReaction = (data: any) => {
      dispatch(
        addReactionToComment({
          comment_id: data.comment_id,
          reactions: data.reactions,
        })
      );
    };

    const handleCommentEdited = (data: any) => {
      dispatch(updateCommentAfterEdit(data));
    };

    const handleCommentDeleted = (data: any) => {
      if (isOther(data)) return;
      if (data?.comment_id) dispatch(markCommentDeleted(data.comment_id));
    };

    const handlePinChanged = (data: any) => {
      if (isOther(data)) return;
      if (data?.comment_id) dispatch(updateCommentPinState(data));
    };

    const listeners: [string, (data: any) => void][] = [
      ...events.message.map((name): [string, (data: any) => void] => [name, handleNewComment]),
      ...events.reaction.map((name): [string, (data: any) => void] => [name, handleReaction]),
      [events.edited, handleCommentEdited],
      [events.deleted, handleCommentDeleted],
      [events.pin, handlePinChanged],
      // Phones drop the connection in the background: catch up on what was missed.
      ['connect', refetch],
    ];
    listeners.forEach(([name, handler]) => socket.on(name, handler));
    return () => listeners.forEach(([name, handler]) => socket.off(name, handler));
  }, [socket, threadId, kind, dispatch]);

  // Follow the newest message: on first load, for own messages, and when already
  // reading the end. Reactions, pins and edits leave the scroll position alone.
  const lastMessageIdRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const list = listRef.current;
    const last = updatesList[updatesList.length - 1];
    if (!list || !last || last.id === lastMessageIdRef.current) return;
    const isFirstLoad = lastMessageIdRef.current === undefined;
    lastMessageIdRef.current = last.id;
    const distance = list.scrollHeight - list.scrollTop - list.clientHeight;
    if (isFirstLoad || last.user_id === user.id || distance < 300) {
      list.scrollTop = list.scrollHeight;
    }
  }, [updatesList, user.id]);

  // Older chat messages load when scrolling near the top, keeping the same message in view.
  const isLoadingOlderRef = useRef(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const fromBottomRef = useRef(0);
  const firstMessageId = updatesList[0]?.id;
  const previousFirstIdRef = useRef(firstMessageId);

  const rememberPosition = () => {
    const list = listRef.current;
    if (list) fromBottomRef.current = list.scrollHeight - list.scrollTop;
  };

  useLayoutEffect(() => {
    const list = listRef.current;
    const isFirstLoad = previousFirstIdRef.current === undefined;
    previousFirstIdRef.current = firstMessageId;
    if (list && !isFirstLoad) list.scrollTop = list.scrollHeight - fromBottomRef.current;
  }, [firstMessageId]);
  useLayoutEffect(rememberPosition);

  /** Fetches one older page, or all back to `untilId`. Returns how many messages came back. */
  const loadOlder = useCallback(
    async (untilId?: string): Promise<number> => {
      if (kind !== 'chat' || !threadId || isLoadingOlderRef.current) return 0;
      isLoadingOlderRef.current = true;
      setIsLoadingOlder(true);
      try {
        return (await dispatch(loadOlderChatMessages({ chatId: threadId, untilId })).unwrap())
          .length;
      } catch {
        return 0; // scrolling up again retries
      } finally {
        isLoadingOlderRef.current = false;
        setIsLoadingOlder(false);
      }
    },
    [dispatch, kind, threadId]
  );

  const handleListScroll = () => {
    rememberPosition();
    if (hasMore && (listRef.current?.scrollTop ?? 0) < 120) void loadOlder();
  };

  // Keep the end in view when the list shrinks (keyboard, growing composer).
  useEffect(() => {
    const list = listRef.current;
    if (!list || typeof ResizeObserver === 'undefined') return;
    let atEnd = true;
    const onScroll = () => {
      atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 60;
    };
    const observer = new ResizeObserver(() => {
      if (atEnd) list.scrollTop = list.scrollHeight;
    });
    list.addEventListener('scroll', onScroll, { passive: true });
    observer.observe(list);
    // And when a message grows after it was drawn (a link preview, a picture).
    if (list.firstElementChild) observer.observe(list.firstElementChild);
    return () => {
      list.removeEventListener('scroll', onScroll);
      observer.disconnect();
    };
  }, []);

  /** Scrolls to a message and flashes it. False when it isn't in the list. */
  const scrollToMessage = useCallback((commentId: string): boolean => {
    const row = listRef.current?.querySelector<HTMLElement>(
      `[data-comment-id="${CSS.escape(commentId)}"]`
    );
    if (!row) return false;
    row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    row.classList.remove('chat-msg-row--highlight');
    void row.offsetWidth; // restart the flash when the same message is hit twice
    row.classList.add('chat-msg-row--highlight');
    row.addEventListener('animationend', () => row.classList.remove('chat-msg-row--highlight'), {
      once: true,
    });
    return true;
  }, []);

  /** Scrolls to a message (a quote, a search result), however far back it is. */
  const goToMessage = async (commentId?: string) => {
    if (!commentId) return;
    let isFound = scrollToMessage(commentId);
    for (let attempt = 0; !isFound && attempt < 10; attempt += 1) {
      const count = await loadOlder(commentId);
      if (!count && !isLoadingOlderRef.current) break; // not in this chat any more
      // Either it needs to render, or another page was already on its way.
      await new Promise(resolve => window.setTimeout(resolve, count ? 50 : 200));
      isFound = scrollToMessage(commentId);
    }
    if (!isFound) {
      message.info(
        t('originalNotAvailable', { defaultValue: 'The original message is not available' })
      );
    }
  };

  useEffect(() => {
    if (!jumpToId) return;
    void goToMessage(jumpToId);
    onJumped?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per jump
  }, [jumpToId]);

  // Runs after the scroll-to-bottom effect above, once the target message is in the list.
  const highlightedCommentRef = useRef<string | null>(null);
  useEffect(() => {
    if (!highlightCommentId || highlightedCommentRef.current === highlightCommentId) return;
    if (!updatesList.some(item => item.id === highlightCommentId)) return;
    const timer = window.setTimeout(() => {
      highlightedCommentRef.current = highlightCommentId;
      scrollToMessage(highlightCommentId);
    }, 100);
    return () => window.clearTimeout(timer);
  }, [highlightCommentId, updatesList, scrollToMessage]);

  /** Starts a reply and moves focus to the composer, ready to type. */
  const startReply = (item: IProjectUpdateCommentViewModel) => {
    setReplyTo(item);
    window.setTimeout(() => {
      listRef.current?.parentElement
        ?.querySelector<HTMLElement>('.updates-input-container .custom-mentions-editable')
        ?.focus();
    }, 50);
  };

  /** What a quote shows for a message: its text, or what it carries instead. */
  const quoteText = (item?: IProjectUpdateCommentViewModel | null) => {
    if (!item) return '';
    const text = toPlainText(item);
    const attachment = item.attachments?.[0];
    if (text || !attachment) return text;
    return isAudioAttachment(attachment.type, attachment.name)
      ? t('voiceMessage', { defaultValue: 'Voice message' })
      : attachment.name || t('attachment', { defaultValue: 'Attachment' });
  };

  const mentionMemberOptions: MentionMemberOption[] = useMemo(
    () =>
      members
        .filter(member => member.name && member.id)
        .map(member => ({
          id: member.id,
          name: member.name!,
          avatar_url: member.avatar_url ?? undefined,
        })),
    [members]
  );

  // Plain-text composer options: value is the name typed after "@"
  const mentionsOptions = useMemo(
    () =>
      members
        .filter(member => member.name && member.id)
        .map(member => ({
          value: member.name!,
          key: member.id,
          label: (
            <Space>
              <SingleAvatar
                avatarUrl={member.avatar_url ?? undefined}
                name={member.name ?? undefined}
                size={24}
              />
              <span>{member.name}</span>
            </Space>
          ),
        })),
    [members]
  );

  const memberSelectHandler = useCallback(
    (member: any) => {
      if (!member?.value || !member?.key) return;

      const selectedMember = members.find(m => m.id === member.key);

      if (!selectedMember || !selectedMember.name) return;

      const mentionObject = {
        id: selectedMember.id,
        team_member_id: selectedMember.team_member_id,
        name: selectedMember.name,
        user_id: selectedMember.id,
      };

      setSelectedMembers(prev => {
        if (prev.some(m => m.id === selectedMember.id)) {
          return prev;
        }
        return [...prev, mentionObject];
      });
    },
    [members]
  );

  const handleCommentChange = useCallback((value: string) => {
    setCommentValue(value);
  }, []);

  /** Queues files (picked from disk or recorded) to go out with the next message. */
  const addPendingFiles = (files: File[]) => {
    files.forEach(file => {
      if (file.size > CHAT_MAX_UPLOAD_BYTES) {
        message.error(
          t('attachmentTooLarge', {
            defaultValue: 'File is too large. The maximum size is {{max}}.',
            max: formatFileSize(CHAT_MAX_UPLOAD_BYTES),
          })
        );
        return;
      }

      setPendingFiles(prev => [...prev, toPendingFile(file)]);
    });
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    addPendingFiles(files);

    // Reset so the same file can be selected again
    e.target.value = '';
  };

  const handleRemovePendingFile = (fileId: string) => {
    const removed = pendingFiles.find(file => file.id === fileId);
    if (removed?.previewUrl) URL.revokeObjectURL(removed.previewUrl);
    setPendingFiles(prev => prev.filter(file => file.id !== fileId));
  };

  const isSubmittingRef = useRef(false);

  const onFinish = async (filesOverride?: PendingChatFile[]) => {
    // Called from onClick too, where the argument is a mouse event.
    const files = Array.isArray(filesOverride) ? filesOverride : pendingFiles;
    if (!threadId || (!commentValue?.trim() && files.length === 0)) return;
    if (isSubmittingRef.current) return; // ← prevents double fire
    isSubmittingRef.current = true;

    setSubmitting(true);

    try {
      const uploadedAttachments: {
        name: string;
        url: string;
        key: string;
        type?: string;
        size?: number;
      }[] = [];

      if (files.length > 0) {
        setUploadingAttachment(true);
        try {
          for (const file of files) {
            const uploadRes = await uploadChatAttachment({
              file: file.file,
              presign: async () => {
                const res = await api.presignCommentAttachment(threadId, file);
                if (!res.done || !res.body) throw new Error(res.message || 'presign failed');
                return res.body;
              },
              confirm: key => api.confirmCommentAttachment(threadId, key, file.name, file.type),
              legacyUpload: async () =>
                api.uploadCommentAttachment(
                  threadId,
                  await readFileAsDataUrl(file.file),
                  file.name,
                  file.type
                ),
              onProgress: percent => setUploadProgress(prev => ({ ...prev, [file.id]: percent })),
            });
            if (!uploadRes.done || !uploadRes.body) {
              message.error(
                uploadRes.message ||
                  t('attachmentUploadError', { defaultValue: 'Failed to upload attachment' })
              );
              return;
            }
            uploadedAttachments.push(uploadRes.body);
          }
        } catch (uploadError: any) {
          message.error(
            uploadError?.response?.data?.message ||
              t('attachmentUploadError', { defaultValue: 'Failed to upload attachment' })
          );
          return;
        } finally {
          setUploadingAttachment(false);
          setUploadProgress({});
        }
      }

      // Someone whose mention was deleted again before sending must not be notified.
      const uniqueMentions = Array.from(
        new Map(selectedMembers.map(member => [member.id, member])).values()
      ).filter(member => !member.name || commentValue.includes(`@${member.name}`));

      const validMentions = uniqueMentions.filter(
        mention => mention.id && mention.user_id && mention.name
      );

      if (validMentions.length !== uniqueMentions.length) {
        message.warning('Some invalid mentions were removed');
      }

      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const mentionsWithValidUUIDs = validMentions.filter(mention => uuidRegex.test(mention.id));

      if (mentionsWithValidUUIDs.length !== validMentions.length) {
        message.error('Some mentions have invalid user IDs and were removed');
      }

      await dispatch(
        createProjectComment({
          kind,
          project_id: threadId,
          content: commentValue.trim(),
          mentions: mentionsWithValidUUIDs,
          attachments: uploadedAttachments.length > 0 ? uploadedAttachments : undefined,
          reply_to_id: replyTo?.id,
          hide_link_preview: !!closedLink && closedLink === getFirstLink(commentValue),
          reply_to_preview: replyTo
            ? {
                id: replyTo.id,
                author_name: replyTo.created_by,
                content_snippet: toPlainText(replyTo).slice(0, 150),
                is_deleted: false,
              }
            : undefined,
        })
      ).unwrap();

      setCommentValue('');
      setClosedLink(null);
      setSelectedMembers([]);
      setReplyTo(null);
      files.forEach(file => file.previewUrl && URL.revokeObjectURL(file.previewUrl));
      if (!filesOverride) setPendingFiles([]);

      setTimeout(() => {
        if (listRef.current) {
          listRef.current.scrollTop = listRef.current.scrollHeight;
        }
      }, 100);
    } catch (error: any) {
      if (
        error?.message?.includes('foreign_key_violation') ||
        error?.message?.includes('informed_by')
      ) {
        message.error('Failed to send comment: Invalid user reference. Please try again.');
      } else {
        message.error(t('commentError', { defaultValue: 'Failed to send comment' }));
      }
    } finally {
      setSubmitting(false);
      isSubmittingRef.current = false;
    }
  };

  /** The empty chat's button: sends a wave and leaves whatever is in the composer alone. */
  const sendHello = async () => {
    if (!threadId || isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setSubmitting(true);
    try {
      await dispatch(
        createProjectComment({ kind, project_id: threadId, content: '👋', mentions: [] })
      ).unwrap();
    } catch {
      // the API client has shown the error
    } finally {
      setSubmitting(false);
      isSubmittingRef.current = false;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      if (commentValue?.trim() && !submitting) {
        onFinish();
      }
    }
  };

  const handleDelete = async (commentId: string) => {
    if (!commentId) return;
    try {
      await dispatch(deleteProjectComment({ id: commentId, kind })).unwrap();
      message.success(t('deleteSuccess', { defaultValue: 'Comment deleted successfully' }));
    } catch (error) {
      message.error(t('deleteError', { defaultValue: 'Failed to delete comment' }));
    }
  };

  const confirmDelete = (commentId: string) => {
    modal.confirm({
      // Ant lays the icon out by this class
      icon: (
        <span className="anticon">
          <CircleAlert size={22} />
        </span>
      ),
      title: t('deleteConfirmTitle', { defaultValue: 'Delete this update?' }),
      content: t('deleteConfirmContent', {
        defaultValue: 'Are you sure you want to delete this update? This action cannot be undone.',
      }),
      okText: t('deleteButton', { defaultValue: 'Delete' }),
      okButtonProps: { danger: true },
      cancelText: t('cancelButton', { defaultValue: 'Cancel' }),
      onOk: () => handleDelete(commentId),
    });
  };

  /** Copies what the bubble shows: mentions as names, line breaks kept. */
  const handleCopy = async (commentId: string) => {
    const content = listRef.current?.querySelector<HTMLElement>(
      `[data-comment-id="${commentId}"] .chat-msg-content`
    );
    try {
      await navigator.clipboard.writeText((content?.innerText || '').trim());
      message.success(t('copySuccess', { defaultValue: 'Message copied' }));
    } catch {
      message.error(t('copyError', { defaultValue: 'Could not copy the message' }));
    }
  };

  /** The browser's own "Copy image" is hidden behind the message menu. */
  const handleCopyImage = async (url: string) => {
    try {
      await copyImage(url);
      message.success(t('copyImageSuccess', { defaultValue: 'Image copied' }));
    } catch {
      message.error(t('copyImageError', { defaultValue: 'Could not copy the image' }));
    }
  };

  const handleReaction = async (commentId: string, emoji: string) => {
    try {
      await api.addReaction(commentId, emoji);
    } catch (error) {
      console.error('Failed to add reaction', error);
    }
  };

  const handleRemoveReaction = async (commentId: string, emoji: string) => {
    try {
      await api.removeReaction(commentId, emoji);
    } catch (error) {
      console.error('Failed to remove reaction', error);
    }
  };

  const handlePinToggle = async (item: IProjectUpdateCommentViewModel) => {
    if (!item.id || !threadId) return;
    try {
      const res = await api.setPinned(item.id, threadId, !item.pinned_at);
      if (res.done && res.body) {
        dispatch(updateCommentPinState(res.body));
      }
    } catch (error) {
      message.error(t('pinError', { defaultValue: 'Failed to update pin' }));
    }
  };

  const handleConvertToTask = (item: IProjectUpdateCommentViewModel) => {
    if (!socket || !threadId) return;
    const plain = toPlainText(item);
    // tasks.name is capped at 500 chars in the DB
    const name = plain.length > 500 ? `${plain.slice(0, 499)}…` : plain;
    if (!name) {
      message.warning(
        t('convertToTaskEmpty', { defaultValue: 'Message has no text to use as a task name' })
      );
      return;
    }

    const newTask = {
      name,
      project_id: threadId,
      reporter_id: currentSession?.id,
      team_id: currentSession?.team_id,
    };

    socket.emit(SocketEvents.QUICK_TASK.toString(), JSON.stringify(newTask));
    socket.once(
      SocketEvents.QUICK_TASK.toString(),
      (task: { id?: string; project_id?: string; error?: boolean; message?: string }) => {
        if (task?.error || !task?.id) {
          message.error(
            task?.message || t('convertToTaskError', { defaultValue: 'Failed to create task' })
          );
          return;
        }
        dispatch(setSelectedTaskId(task.id));
        dispatch(fetchTask({ taskId: task.id, projectId: task.project_id || threadId }));
        dispatch(setProjectId(task.project_id || threadId));
        dispatch(setShowTaskDrawer(true));
        message.success(t('convertToTaskSuccess', { defaultValue: 'Task created from message' }));
      }
    );
  };

  const handleEdit = async (commentId: string, originalContent: string) => {
    if (!editContent.trim()) return;
    if (editContent.trim() === originalContent.trim()) {
      setEditingCommentId(null);
      return;
    }

    try {
      let contentToSave = editContent;

      let response;
      if (kind === 'chat') {
        // "@Name" stays in the text: the server keeps who was mentioned by id.
        const mentionIds = [...editMentionIdsRef.current, ...editSelectedMembers.map(m => m.id)];
        response = await teamChatsApiService.editComment(commentId, contentToSave, [
          ...new Set(mentionIds.filter(Boolean)),
        ]);
      } else {
        editSelectedMembers.forEach((member, index) => {
          contentToSave = contentToSave.replace(`@${member.name}`, `{${index}}`);
        });
        response = await api.editComment(commentId, contentToSave);
      }

      // Optimistically update the UI immediately
      if (response.done && response.body) {
        dispatch(
          updateCommentAfterEdit({
            comment_id: commentId,
            content: response.body.content ?? contentToSave,
            mentions: kind === 'chat' ? response.body.mentions : undefined,
            edited: true,
            edit_count: response.body.edit_count || 1,
            last_edited_at: new Date().toISOString(),
            last_edited_by_name:
              response.body.last_edited_by_name || user?.name || t('you', { defaultValue: 'You' }),
          })
        );
      }

      setEditingCommentId(null);
      setEditContent('');
      setEditSelectedMembers([]);

      message.success(t('editSuccess', { defaultValue: 'Comment updated successfully' }));
    } catch (error) {
      message.error(t('editError', { defaultValue: 'Failed to edit comment' }));
    }
  };

  /** Opens the inline editor with the existing HTML and normalizes supplied mention IDs. */
  // Saved comments store mentions as {0}, {1}; the editor needs mention markup to rebuild them.
  const restoreMentionSpans = (content: string, mentions?: any[]) => {
    if (!mentions?.length || !/\{\d+\}/.test(content)) return content;
    return mentions.reduce((acc: string, mention, index) => {
      const name = mention.user_name || mention.name;
      if (!name) return acc;
      return acc.replace(
        new RegExp(`\\{${index}\\}`, 'g'),
        `<span class="mentions">@${escapeHtml(name)}</span>`
      );
    }, content);
  };

  // Mentions the edited message already had: the editor only reports the ones it added.
  const editMentionIdsRef = useRef<string[]>([]);
  const startEdit = (commentId: string, content: string, mentions?: any[]) => {
    editMentionIdsRef.current = (mentions || []).map(mention => mention.user_id).filter(Boolean);
    setEditingCommentId(commentId);
    setEditContent(restoreMentionSpans(content || '', mentions));

    if (mentions && mentions.length > 0) {
      setEditSelectedMembers(
        mentions.map(mention => ({
          id: mention.user_id || mention.id,
          team_member_id: mention.team_member_id || mention.id,
          name: mention.user_name || mention.name,
          user_id: mention.user_id || mention.id,
        }))
      );
    } else {
      setEditSelectedMembers([]);
    }
  };

  const processMentions = (content: string, mentions: any[]) => {
    const html = content.replace(/\n/g, '<br/>');
    const named = (mentions || []).map(mention => ({
      name: mention.user_name || mention.name,
      userId: mention.user_id,
    }));
    // Saved as {0}, {1}; older edited messages have "@User Name" as plain text. One pass, longest
    // name first, so a name inside another one is never wrapped twice.
    const names = named
      .filter(mention => mention.name)
      .map(mention => mention.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .sort((a, b) => b.length - a.length);
    if (names.length === 0) return html;

    return html.replace(
      new RegExp(`\\{(\\d+)\\}|@(${names.join('|')})`, 'g'),
      (text, index, name) => {
        const mention = index ? named[Number(index)] : named.find(item => item.name === name);
        if (!mention?.name) return text;
        const label = `@${escapeHtml(mention.name)}`;
        return mention.userId && mention.userId !== user.id
          ? `<span class="mentions mentions--link" role="button" tabindex="0" data-user-id="${escapeHtml(mention.userId)}">${label}</span>`
          : `<span class="mentions">${label}</span>`;
      }
    );
  };

  /** A mention opens the personal chat with that person. */
  const handleMentionClick = (event: React.SyntheticEvent<HTMLElement>) => {
    const mention = (event.target as HTMLElement).closest<HTMLElement>('.mentions--link');
    const userId = mention?.dataset.userId;
    if (!userId) return;
    event.preventDefault();
    openPerson(userId);
  };

  const openPersonChat = useOpenPersonChat();
  const openPerson = (userId: string) => (onOpenPerson ? onOpenPerson(userId) : openPersonChat(userId));

  /** The sender's avatar opens their personal chat, unless this already is it. */
  const renderSenderAvatar = (item: IProjectUpdateCommentViewModel, isUserComment: boolean) => {
    const avatar = <SingleAvatar name={item.created_by} avatarUrl={item.avatar_url} size={28} />;
    if (isUserComment || chatType === 'direct' || !item.user_id) return avatar;
    return (
      <button
        type="button"
        className="chat-msg-avatar-button"
        aria-label={t('messagePerson', { defaultValue: 'Message {{name}}', name: item.created_by })}
        onClick={() => openPerson(item.user_id!)}
      >
        {avatar}
      </button>
    );
  };

  const messageDirection = (content: string | undefined, mentions?: any[]) =>
    textDirection(content, mentions?.map(mention => mention?.user_name || mention?.name));

  // spacerWidth reserves room at the end of the last line for the absolutely
  // positioned time, as WhatsApp does, so the text flows around it.
  const renderCommentContent = (htmlContent: string, mentions?: any[], spacerWidth = 0) => {
    const processedContent = mentions ? processMentions(htmlContent, mentions) : htmlContent;
    let html = autoLinkUrls(processedContent);
    if (spacerWidth > 0) {
      const spacer = `<span class="chat-msg-meta-spacer" style="width:${spacerWidth}px"></span>`;
      html = /<\/p>\s*$/i.test(html) ? html.replace(/<\/p>\s*$/i, `${spacer}</p>`) : html + spacer;
    }
    return (
      <div
        className="chat-msg-content"
        dir={messageDirection(htmlContent, mentions)}
        onClick={handleMentionClick}
        onKeyDown={event => {
          if (event.key === 'Enter' || event.key === ' ') handleMentionClick(event);
        }}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  };

  const renderTimeSeparator = (date: string) => (
    <div className="comment-time-separator">
      <span>{formatDateForSeparator(date, t, i18n.language)}</span>
    </div>
  );

  const shouldGroupWithPrevious = (currentIndex: number, list = updatesList) => {
    if (currentIndex === 0) return false;

    const current = list[currentIndex];
    const previous = list[currentIndex - 1];

    const isSameUser = current.user_id === previous.user_id;
    const timeDiff = dayjs(current.created_at).diff(dayjs(previous.created_at), 'minute');
    const isWithinTimeWindow = timeDiff < 2;

    return isSameUser && isWithinTimeWindow;
  };

  const ninetyDaysAgo = Date.now() - 90 * 24 * 60 * 60 * 1000;
  // The plan's history limit is about project threads.
  const isHistoryLimited = kind === 'project' && !hasBusinessAccess;
  const visibleUpdates = !isHistoryLimited
    ? updatesList
    : updatesList.filter(item => {
        if (!item.created_at) return true;
        return new Date(item.created_at).getTime() >= ninetyDaysAgo;
      });
  const lockedUpdatesCount = !isHistoryLimited ? 0 : updatesList.length - visibleUpdates.length;
  const [isHistoryPopoverOpen, setIsHistoryPopoverOpen] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  // Waits for a pause in the typing, so half a link is not looked up.
  const typedLink = useDebouncedValue(getFirstLink(commentValue), 400);
  const draftLink =
    typedLink && typedLink === getFirstLink(commentValue) && typedLink !== closedLink && !pendingFiles.length
      ? typedLink
      : null;
  const { areaRef, isDragOver, dropProps } = useFileDropPaste({
    onFiles: addPendingFiles,
    disabled: !threadId || submitting || uploadingAttachment || isRecording,
    isPageWide: true,
    ignoreSelector: '.updates-edit-container',
  });

  return (
    <div
      ref={areaRef}
      {...dropProps}
      className={`project-view-updates chat-thread theme-${themeMode}`}
      style={{
        height: fullHeight ? '100%' : 'calc(100vh - 260px)',
        border: fullHeight ? 'none' : `1px solid ${token.colorBorderSecondary}`,
        borderRadius: fullHeight ? 0 : token.borderRadiusLG,
      }}
    >
      {modalHolder}
      {isDragOver && (
        <div className="chat-drop-overlay">
          <ImageUp size={30} strokeWidth={1.6} aria-hidden />
          <span>{t('dropFiles', { defaultValue: 'Drop files to send them here' })}</span>
        </div>
      )}
      <div
        className={`updates-list-container${visibleUpdates.length === 0 ? ' updates-list-container--empty' : ''}`}
        ref={listRef}
        onScroll={handleListScroll}
      >
        <div style={{ width: '100%' }}>
          {loading && updatesList.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '40px' }}>
              <Spin size="large" />
            </div>
          ) : visibleUpdates.length === 0 ? (
            chat ? (
              <ChatEmptyState
                chat={chat}
                userId={currentSession?.id}
                sending={submitting}
                onSayHello={() => void sendHello()}
              />
            ) : (
              <div className="chat-empty-state">
                <MessageCircle size={48} strokeWidth={1.25} aria-hidden />
                <p>{t('emptyState')}</p>
              </div>
            )
          ) : (
            <div>
              {isLoadingOlder && (
                <div style={{ textAlign: 'center', padding: 8 }}>
                  <Spin size="small" />
                </div>
              )}
              {lockedUpdatesCount > 0 && (
                <Flex
                  align="center"
                  justify="space-between"
                  style={{ marginBottom: 12, paddingInline: 16 }}
                >
                  <span style={{ fontSize: 12, color: '#8c8c8c' }}>
                    {t('historyLockedBoundary', {
                      defaultValue: 'Chat history is limited to the last 90 days on this plan',
                    })}
                  </span>
                  <Popover
                    trigger="click"
                    open={isHistoryPopoverOpen}
                    onOpenChange={open => {
                      setIsHistoryPopoverOpen(open);
                      if (isAppSumoUser) {
                        trackAppSumoEvent(
                          open
                            ? AppSumoUpsellEvents.UPGRADE_PROMPT_SHOWN
                            : AppSumoUpsellEvents.UPGRADE_PROMPT_DISMISSED,
                          { feature: 'project_updates_history' }
                        );
                      }
                    }}
                    title={t('historyLockedTitle', { defaultValue: 'Chat History Locked' })}
                    content={
                      <Flex vertical gap={12} style={{ maxWidth: 280 }}>
                        <span>
                          {t('historyLockedBody', {
                            defaultValue:
                              'Chat history beyond 90 days is available on the Business plan.',
                          })}
                        </span>
                        <Button
                          type="primary"
                          onClick={() => {
                            setIsHistoryPopoverOpen(false);
                            if (isAppSumoUser) {
                              trackAppSumoEvent(AppSumoUpsellEvents.LOCKED_HISTORY_VIEW_CLICKED, {
                                feature: 'project_updates_history',
                              });
                              trackAppSumoEvent(AppSumoUpsellEvents.UPGRADE_NOW_CLICKED, {
                                feature: 'project_updates_history',
                              });
                            }
                            dispatch(toggleUpgradeModal());
                          }}
                        >
                          {t('upgradeNow', { defaultValue: 'Upgrade Now' })}
                        </Button>
                      </Flex>
                    }
                  >
                    <Button size="small">
                      {t('viewFullHistory', { defaultValue: 'View Full History' })}
                    </Button>
                  </Popover>
                </Flex>
              )}
              {visibleUpdates.map((item, index) => {
                const isUserComment = item.user_id === user.id;
                const isGrouped = shouldGroupWithPrevious(index, visibleUpdates);
                // First two names only: full names are often four words long.
                const authorLabel = toTwoPartName(item.created_by);

                const showTimeSeparator =
                  index === 0 ||
                  (index > 0 &&
                    isDifferentDay(
                      item.created_at || '',
                      visibleUpdates[index - 1].created_at || ''
                    ));

                const hasContent = Boolean((item.content || '').trim());
                const hasText = toPlainText(item).length > 0;
                // With files in the message there is enough to look at already.
                const firstLink =
                  item.is_deleted || item.hide_link_preview || item.attachments?.length
                    ? null
                    : getFirstLink(item.content);
                const firstImage = item.attachments?.find(({ type, name }) =>
                  isImageAttachment(type, name)
                );
                const ownReactions = (item.reactions || [])
                  .filter((reaction: any) =>
                    reaction.users?.some((u: any) => u.user_id === user.id)
                  )
                  .map((reaction: any) => reaction.emoji);
                const lastAttachment = item.attachments?.[item.attachments.length - 1];
                const endsWithVoice =
                  !!lastAttachment && isAudioAttachment(lastAttachment.type, lastAttachment.name);
                // The voice player carries the sender's avatar itself.
                const isVoiceOnly = endsWithVoice && !hasContent && !item.is_deleted;

                return (
                  <div
                    key={item.id || index}
                    data-comment-id={item.id}
                    className={`chat-msg-row ${isUserComment ? 'mine' : 'theirs'} ${isGrouped ? 'grouped' : ''}`}
                  >
                    {showTimeSeparator && renderTimeSeparator(item.created_at || '')}

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'flex-start',
                        justifyContent: isUserComment ? 'flex-end' : 'flex-start',
                      }}
                    >
                      {!isUserComment && (
                        <div className="chat-msg-avatar">
                          {!isGrouped && !isVoiceOnly && renderSenderAvatar(item, isUserComment)}
                        </div>
                      )}
                      <div
                        className="chat-msg-wrapper"
                        style={{
                          maxWidth: editingCommentId === item.id ? '85%' : undefined,
                          width: editingCommentId === item.id ? '100%' : undefined,
                        }}
                      >
                        {item.is_deleted ? (
                          <div
                            className={`chat-msg-bubble ${isUserComment ? 'mine' : 'theirs'} deleted`}
                          >
                            <span style={{ fontStyle: 'italic', opacity: 0.65 }}>
                              {t('messageDeleted', { defaultValue: 'This message was deleted' })}
                            </span>
                          </div>
                        ) : editingCommentId === item.id ? (
                          <div
                            className="updates-edit-container"
                            style={{ width: '100%', minWidth: 320, margin: '4px 0' }}
                          >
                            <RichCommentEditor
                              value={editContent}
                              controlled
                              onChange={({ html, mentions }: RichCommentChange) => {
                                setEditContent(html);
                                setEditSelectedMembers(
                                  mentions.map(m => ({
                                    id: m.id,
                                    team_member_id: m.id,
                                    name: m.name,
                                    user_id: m.id,
                                  }))
                                );
                              }}
                              onSubmit={() => handleEdit(item.id!, item.content || '')}
                              mentionOptions={mentionMemberOptions}
                              themeMode={themeMode}
                              autoFocus
                              placeholder={t('writeComment', {
                                defaultValue: 'Write a comment...',
                              })}
                              minHeight={80}
                              maxHeight={240}
                              maxLength={5000}
                            />
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'flex-end',
                                gap: 8,
                                marginTop: 8,
                              }}
                            >
                              <Typography.Text
                                type="secondary"
                                style={{ fontSize: 11, marginRight: 'auto' }}
                              >
                                {t('pressCmdEnterToSubmit', {
                                  defaultValue: 'Press Ctrl+Enter (or Cmd+Enter) to submit',
                                })}
                              </Typography.Text>
                              <Button size="small" onClick={() => setEditingCommentId(null)}>
                                {t('cancelButton', { defaultValue: 'Cancel' })}
                              </Button>
                              <Button
                                size="small"
                                type="primary"
                                onClick={() => handleEdit(item.id!, item.content || '')}
                              >
                                {t('actions.save', { defaultValue: 'Save' })}
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <ChatMessageActions
                            isMine={isUserComment}
                            reactions={REACTIONS}
                            ownReactions={ownReactions}
                            isPinned={Boolean(item.pinned_at)}
                            onReact={emoji =>
                              ownReactions.includes(emoji)
                                ? handleRemoveReaction(item.id!, emoji)
                                : handleReaction(item.id!, emoji)
                            }
                            onReply={() => startReply(item)}
                            onPinToggle={() => handlePinToggle(item)}
                            onCopy={hasText ? () => void handleCopy(item.id!) : undefined}
                            onCopyImage={
                              firstImage && canCopyImages()
                                ? () => void handleCopyImage(firstImage.url)
                                : undefined
                            }
                            onConvertToTask={
                              hasText && !chat ? () => handleConvertToTask(item) : undefined
                            }
                            onEdit={
                              isUserComment && hasText
                                ? () => startEdit(item.id!, item.content || '', item.mentions)
                                : undefined
                            }
                            onDelete={isUserComment ? () => confirmDelete(item.id!) : undefined}
                          >
                            <div
                              className={`chat-msg-bubble ${isUserComment ? 'mine' : 'theirs'}${item.attachments?.length ? ' has-attachments' : ''}${endsWithVoice ? ' has-voice' : ''}${hasContent && messageDirection(item.content, item.mentions) === 'rtl' ? ' is-rtl' : ''}`}
                            >
                              {!isGrouped && !isUserComment && chatType !== 'direct' && (
                                <div
                                  className={`chat-msg-author chat-msg-author--${authorColorIndex(item.created_by)}`}
                                  title={item.created_by}
                                >
                                  {authorLabel}
                                  {item.job_title && (
                                    <span className="chat-msg-author-title">{item.job_title}</span>
                                  )}
                                </div>
                              )}
                              {item.pinned_at && (
                                <div className="chat-msg-pin-indicator">
                                  <Pin size={13} fill="currentColor" />
                                  <span>
                                    {item.pinned_by_name
                                      ? `${t('pinnedBy', { defaultValue: 'Pinned by' })} ${item.pinned_by_name}`
                                      : t('pinned', { defaultValue: 'Pinned' })}
                                  </span>
                                </div>
                              )}
                              {item.reply_to && (
                                <div
                                  className="chat-msg-reply-quote"
                                  role="button"
                                  tabIndex={0}
                                  onClick={() => void goToMessage(item.reply_to!.id)}
                                  onKeyDown={event => {
                                    if (event.key !== 'Enter' && event.key !== ' ') return;
                                    event.preventDefault();
                                    void goToMessage(item.reply_to!.id);
                                  }}
                                >
                                  <span className="chat-msg-reply-author">
                                    {item.reply_to.is_deleted
                                      ? ''
                                      : item.reply_to.author_name || ''}
                                  </span>
                                  <span
                                    className="chat-msg-reply-snippet"
                                    dir={textDirection(
                                      item.reply_to.is_deleted
                                        ? ''
                                        : item.reply_to.content_snippet ||
                                            quoteText(updatesList.find(u => u.id === item.reply_to!.id))
                                    )}
                                  >
                                    {item.reply_to.is_deleted ? (
                                      <em>
                                        {t('messageDeleted', {
                                          defaultValue: 'This message was deleted',
                                        })}
                                      </em>
                                    ) : (
                                      item.reply_to.content_snippet ||
                                      quoteText(updatesList.find(u => u.id === item.reply_to!.id))
                                    )}
                                  </span>
                                </div>
                              )}
                              {firstLink && (
                                <LinkPreviewCard
                                  url={firstLink}
                                  // After an edit the link may be another one: ask again.
                                  known={item.edited && !item.link_preview ? undefined : item.link_preview}
                                />
                              )}
                              {hasContent &&
                                renderCommentContent(
                                  item.content || '',
                                  item.mentions,
                                  item.edited ? 112 : 58
                                )}
                              {item.attachments?.map(attachment => (
                                <ChatMediaAttachment
                                  key={attachment.id || attachment.url}
                                  url={attachment.url}
                                  name={attachment.name}
                                  type={attachment.type}
                                  fallbackLabel={t('attachment', { defaultValue: 'Attachment' })}
                                  avatarUrl={item.avatar_url}
                                  avatarName={item.created_by}
                                />
                              ))}
                              <span className="chat-msg-meta">
                                {item.edited && (
                                  <Tooltip
                                    title={
                                      item.last_edited_at
                                        ? t('editedTooltip', {
                                            defaultValue: 'Edited {{time}} by {{author}}',
                                            time: fromNow(item.last_edited_at, i18n.language),
                                            author:
                                              item.last_edited_by_name ||
                                              t('unknown', { defaultValue: 'Unknown' }),
                                          })
                                        : t('edited', { defaultValue: '(edited)' })
                                    }
                                  >
                                    <span className="chat-msg-edited">
                                      {t('edited', { defaultValue: '(edited)' })}
                                    </span>
                                  </Tooltip>
                                )}
                                <span>{dayjs(item.created_at).format('LT')}</span>
                              </span>
                            </div>
                          </ChatMessageActions>
                        )}

                        {item.reactions && item.reactions.length > 0 && (
                          <div style={{ marginTop: 6, display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                            {item.reactions.map((reaction: any) => {
                              const hasReacted = reaction.users?.some(
                                (u: any) => u.user_id === user.id
                              );
                              return (
                                <Tooltip
                                  key={reaction.emoji}
                                  title={
                                    reaction.users?.map((u: any) => u.user_name).join(', ') || ''
                                  }
                                >
                                  <span
                                    onClick={() => {
                                      if (hasReacted) {
                                        handleRemoveReaction(item.id!, reaction.emoji);
                                      } else {
                                        handleReaction(item.id!, reaction.emoji);
                                      }
                                    }}
                                    className={`reaction ${hasReacted ? 'reacted' : ''}`}
                                  >
                                    {reaction.emoji} {reaction.count}
                                  </span>
                                </Tooltip>
                              );
                            })}
                          </div>
                        )}
                      </div>
                      {isUserComment && (
                        <div className="chat-msg-avatar">
                          {!isGrouped && !isVoiceOnly && renderSenderAvatar(item, isUserComment)}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="updates-input-container">
        {replyTo && (
          <div
            className="chat-reply-bar"
            style={{
              margin: '0 auto 6px',
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '6px 10px',
              borderRadius: 8,
              background: token.colorFillTertiary,
              borderLeft: `3px solid ${token.colorPrimary}`,
            }}
          >
            <Reply size={15} style={{ color: token.colorTextSecondary }} />
            <div style={{ flex: 1, minWidth: 0, fontSize: 12 }}>
              <div style={{ fontWeight: 600 }}>
                {t('replyingTo', { defaultValue: 'Replying to' })} {replyTo.created_by}
              </div>
              <div
                dir={textDirection(quoteText(replyTo))}
                style={{
                  color: token.colorTextSecondary,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {quoteText(replyTo).slice(0, 150)}
              </div>
            </div>
            <button
              type="button"
              aria-label={t('cancelButton', { defaultValue: 'Cancel' })}
              className="chat-reply-close"
              onClick={() => setReplyTo(null)}
              style={{
                border: 'none',
                background: 'transparent',
                cursor: 'pointer',
                color: token.colorTextSecondary,
                flexShrink: 0,
              }}
            >
              <X size={14} />
            </button>
          </div>
        )}

        {draftLink && (
          <LinkPreviewDraft
            key={draftLink}
            url={draftLink}
            closeButton={
              <button
                type="button"
                aria-label={t('removeLinkPreview', { defaultValue: 'Remove preview' })}
                title={t('removeLinkPreview', { defaultValue: 'Remove preview' })}
                onClick={() => setClosedLink(draftLink)}
              >
                <X size={16} />
              </button>
            }
          />
        )}

        {pendingFiles.length > 0 && (
          <Flex
            vertical
            gap={4}
            style={{
              margin: '0 auto 8px',
              width: '100%',
            }}
          >
            {pendingFiles.map(file => (
              <Flex
                key={file.id}
                align="center"
                gap={8}
                className="chat-pending-row"
                style={{
                  padding: '6px 12px',
                  borderRadius: 8,
                  background: token.colorFillTertiary,
                  fontSize: 12,
                }}
              >
                {isImageAttachment(file.type, file.name) ? (
                  <img src={file.previewUrl} alt={file.name} className="chat-pending-thumb" />
                ) : isAudioAttachment(file.type, file.name) ? (
                  <VoiceMessagePlayer
                    src={file.previewUrl || ''}
                    label={file.name}
                    className="chat-pending-audio"
                  />
                ) : isVideoAttachment(file.type, file.name) ? (
                  <Video size={18} style={{ color: token.colorPrimary, flexShrink: 0 }} />
                ) : (
                  <Paperclip size={18} style={{ color: token.colorTextSecondary, flexShrink: 0 }} />
                )}
                {!isAudioAttachment(file.type, file.name) && (
                  <Typography.Text style={{ fontSize: 12, flex: 1 }} ellipsis>
                    {file.name}
                  </Typography.Text>
                )}
                <Typography.Text type="secondary" style={{ fontSize: 11, flexShrink: 0 }}>
                  {uploadingAttachment && uploadProgress[file.id] !== undefined
                    ? `${uploadProgress[file.id]}%`
                    : formatFileSize(file.size)}
                </Typography.Text>
                <button
                  type="button"
                  disabled={uploadingAttachment}
                  onClick={() => handleRemovePendingFile(file.id)}
                  aria-label={t('cancelButton', { defaultValue: 'Cancel' })}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    cursor: 'pointer',
                    color: token.colorTextSecondary,
                    display: 'inline-flex',
                    alignItems: 'center',
                    flexShrink: 0,
                  }}
                >
                  <X size={13} />
                </button>
              </Flex>
            ))}
          </Flex>
        )}

        <Flex
          align={commentValue.trim() || pendingFiles.length > 0 ? 'flex-end' : 'center'}
          gap={10}
          style={{
            margin: '0 auto',
            width: '100%',
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            multiple
            style={{ display: 'none' }}
            onChange={handleFileSelect}
          />
          <div className="chat-composer-pill" hidden={isRecording}>
            <ChatEmojiPicker
              onSelect={emoji => handleCommentChange(`${commentValue}${emoji}`)}
              disabled={submitting || uploadingAttachment}
            />
            <Tooltip title={t('attachFile', { defaultValue: 'Attach a file' })}>
              <button
                type="button"
                className="chat-attach-btn"
                onClick={() => fileInputRef.current?.click()}
                disabled={submitting || uploadingAttachment}
                aria-label={t('attachFile', { defaultValue: 'Attach a file' })}
                style={{ flexShrink: 0 }}
              >
                <Paperclip size={20} />
              </button>
            </Tooltip>
            <div style={{ flex: 1, minWidth: 0 }}>
              <CustomMentionsInput
                placeholder={t('typeMessage', { defaultValue: 'Type a message' })}
                options={mentionsOptions}
                value={commentValue}
                onSelect={memberSelectHandler}
                onChange={handleCommentChange}
                onKeyDown={handleKeyDown}
                enterInsertsNewline={isTouchScreen}
                themeMode={themeMode}
                filterOption={(input, option) =>
                  !input || option.value.toLowerCase().includes(input.toLowerCase())
                }
                style={{ minHeight: 42, maxHeight: 140, padding: '10px 14px', borderRadius: 21 }}
              />
            </div>
          </div>

          {/* Also while sending: a clip sent from the recorder leaves no text or queued file. */}
          {commentValue.trim() || pendingFiles.length > 0 || submitting || uploadingAttachment ? (
            <Tooltip title={t('addButton', { defaultValue: 'Send' })}>
              <Button
                type="primary"
                shape="circle"
                size="large"
                icon={<SendHorizontal size={18} />}
                aria-label={t('addButton', { defaultValue: 'Send' })}
                onClick={() => void onFinish()}
                loading={submitting || uploadingAttachment}
                className="send-button"
                style={{ flexShrink: 0 }}
              />
            </Tooltip>
          ) : (
            <div
              className={`chat-composer-mic${isRecording ? ' chat-composer-mic--recording' : ''}`}
            >
              <VoiceRecorderButton
                onRecorded={file => addPendingFiles([file])}
                onSend={file => void onFinish([toPendingFile(file)])}
                disabled={submitting || uploadingAttachment}
                onRecordingChange={setIsRecording}
                recordingClassName="chat-composer-recording"
              />
            </div>
          )}
        </Flex>
      </div>
    </div>
  );
};

export default ProjectViewUpdates;
