import {
  Button,
  Empty,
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
  RollbackOutlined,
  PushpinFilled,
  CloseOutlined,
  PaperClipOutlined,
  VideoCameraOutlined,
  SendOutlined,
} from '@ant-design/icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { useProjectChatParticipants } from '@/hooks/useProjectChatParticipants';
import { projectCommentsApiService } from '@/api/projects/comments/project-comments.api.service';
import { useAuthService } from '@/hooks/useAuth';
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
import CustomMentionsInput from './CustomMentionsInput';
import ChatEmojiPicker from '@/components/common/chat-emoji-picker/ChatEmojiPicker';
import ChatMessageActions from '@/components/common/chat-message-actions/ChatMessageActions';
import VoiceMessagePlayer from '@/components/common/voice-message-player/VoiceMessagePlayer';
import '@/styles/chat-thread.css';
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

interface ProjectViewUpdatesProps {
  // Overrides the route param - lets this feed be embedded outside the
  // project page (e.g. the Home > Inbox "Projects" tab).
  projectId?: string;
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
  highlightCommentId,
  fullHeight,
}: ProjectViewUpdatesProps = {}) => {
  const { projectId: routeProjectId } = useParams<{ projectId: string }>();
  const projectId = projectIdProp || routeProjectId;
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

  const { updatesList, loading } = useAppSelector(state => state.updatesReducer);
  const user = useAppSelector(state => state.userReducer);
  // Only members of the project can be mentioned (not the Owners/Admins or Team Leads who can read the chat
  // without being members; the server drops any other mention too).
  const { participants } = useProjectChatParticipants(projectId);
  const chatParticipants = useMemo(
    () => participants.filter(participant => participant.is_project_member),
    [participants]
  );

  const [submitting, setSubmitting] = useState(false);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  const [commentValue, setCommentValue] = useState('');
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
    if (projectId) {
      dispatch(getProjectComments(projectId));
      // Opening the conversation clears its unread badge (Inbox + project tab)
      projectCommentsApiService.markConversationRead(projectId).catch(() => {});
    }
  }, [projectId, dispatch]);

  useEffect(() => {
    if (!socket || !projectId) return;

    const handleNewComment = (payload: any) => {
      if (!payload) return;
      // Enriched payloads carry the project id — skip other projects' events
      if (typeof payload === 'object' && payload.project_id && payload.project_id !== projectId) {
        return;
      }
      dispatch(getProjectComments(projectId));
      if (document.visibilityState === 'visible') {
        projectCommentsApiService.markConversationRead(projectId).catch(() => {});
      }
    };

    const handleReactionAdded = (data: any) => {
      dispatch(
        addReactionToComment({
          comment_id: data.comment_id,
          reactions: data.reactions,
        })
      );
    };

    const handleReactionRemoved = (data: any) => {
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
      if (data?.project_id && data.project_id !== projectId) return;
      if (data?.comment_id) dispatch(markCommentDeleted(data.comment_id));
    };

    const handlePinChanged = (data: any) => {
      if (data?.project_id && data.project_id !== projectId) return;
      if (data?.comment_id) dispatch(updateCommentPinState(data));
    };

    const eventName = SocketEvents.NEW_PROJECT_COMMENT_RECEIVED.toString();
    socket.on(eventName, handleNewComment);
    socket.on(SocketEvents.PROJECT_COMMENT_REACTION_ADDED.toString(), handleReactionAdded);
    socket.on(SocketEvents.PROJECT_COMMENT_REACTION_REMOVED.toString(), handleReactionRemoved);
    socket.on(SocketEvents.PROJECT_COMMENT_EDITED.toString(), handleCommentEdited);
    socket.on(SocketEvents.PROJECT_COMMENT_DELETED.toString(), handleCommentDeleted);
    socket.on(SocketEvents.PROJECT_COMMENT_PIN_CHANGED.toString(), handlePinChanged);

    return () => {
      socket.off(eventName, handleNewComment);
      socket.off(SocketEvents.PROJECT_COMMENT_REACTION_ADDED.toString(), handleReactionAdded);
      socket.off(SocketEvents.PROJECT_COMMENT_REACTION_REMOVED.toString(), handleReactionRemoved);
      socket.off(SocketEvents.PROJECT_COMMENT_EDITED.toString(), handleCommentEdited);
      socket.off(SocketEvents.PROJECT_COMMENT_DELETED.toString(), handleCommentDeleted);
      socket.off(SocketEvents.PROJECT_COMMENT_PIN_CHANGED.toString(), handlePinChanged);
    };
  }, [socket, projectId, dispatch]);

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

  const handleQuoteClick = (commentId?: string) => {
    if (!commentId || !scrollToMessage(commentId)) {
      message.info(
        t('originalNotAvailable', { defaultValue: 'The original message is not available' })
      );
    }
  };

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
      chatParticipants
        .filter(member => member.name && member.id)
        .map(member => ({
          id: member.id,
          name: member.name!,
          avatar_url: member.avatar_url ?? undefined,
        })),
    [chatParticipants]
  );

  // Plain-text composer options: value is the name typed after "@"
  const mentionsOptions = useMemo(
    () =>
      chatParticipants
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
    [chatParticipants]
  );

  const memberSelectHandler = useCallback(
    (member: any) => {
      if (!member?.value || !member?.key) return;

      const selectedMember = chatParticipants.find(m => m.id === member.key);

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
    [chatParticipants]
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
    if (!projectId || (!commentValue?.trim() && files.length === 0)) return;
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
                const res = await projectCommentsApiService.presignCommentAttachment(
                  projectId,
                  file
                );
                if (!res.done || !res.body) throw new Error(res.message || 'presign failed');
                return res.body;
              },
              confirm: key =>
                projectCommentsApiService.confirmCommentAttachment(
                  projectId,
                  key,
                  file.name,
                  file.type
                ),
              legacyUpload: async () =>
                projectCommentsApiService.uploadCommentAttachment(
                  projectId,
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

      const uniqueMentions = Array.from(
        new Map(selectedMembers.map(member => [member.id, member])).values()
      );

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
          project_id: projectId,
          content: commentValue.trim(),
          mentions: mentionsWithValidUUIDs,
          attachments: uploadedAttachments.length > 0 ? uploadedAttachments : undefined,
          reply_to_id: replyTo?.id,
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
      await dispatch(deleteProjectComment(commentId)).unwrap();
      message.success(t('deleteSuccess', { defaultValue: 'Comment deleted successfully' }));
    } catch (error) {
      message.error(t('deleteError', { defaultValue: 'Failed to delete comment' }));
    }
  };

  const confirmDelete = (commentId: string) => {
    modal.confirm({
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

  const handleReaction = async (commentId: string, emoji: string) => {
    try {
      await projectCommentsApiService.addReaction(commentId, emoji);
    } catch (error) {
      console.error('Failed to add reaction', error);
    }
  };

  const handleRemoveReaction = async (commentId: string, emoji: string) => {
    try {
      await projectCommentsApiService.removeReaction(commentId, emoji);
    } catch (error) {
      console.error('Failed to remove reaction', error);
    }
  };

  const handlePinToggle = async (item: IProjectUpdateCommentViewModel) => {
    if (!item.id || !projectId) return;
    try {
      const res = await projectCommentsApiService.setPinned(item.id, projectId, !item.pinned_at);
      if (res.done && res.body) {
        dispatch(updateCommentPinState(res.body));
      }
    } catch (error) {
      message.error(t('pinError', { defaultValue: 'Failed to update pin' }));
    }
  };

  const handleConvertToTask = (item: IProjectUpdateCommentViewModel) => {
    if (!socket || !projectId) return;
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
      project_id: projectId,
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
        dispatch(fetchTask({ taskId: task.id, projectId: task.project_id || projectId }));
        dispatch(setProjectId(task.project_id || projectId));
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

      editSelectedMembers.forEach((member, index) => {
        contentToSave = contentToSave.replace(`@${member.name}`, `{${index}}`);
      });

      const response = await projectCommentsApiService.editComment(commentId, contentToSave);

      // Optimistically update the UI immediately
      if (response.done && response.body) {
        dispatch(
          updateCommentAfterEdit({
            comment_id: commentId,
            content: contentToSave,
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

  const startEdit = (commentId: string, content: string, mentions?: any[]) => {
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
    let processedContent = content.replace(/\n/g, '<br/>');

    if (!mentions || mentions.length === 0) {
      return processedContent;
    }

    mentions.forEach((mention, index) => {
      const userName = mention.user_name || mention.name;
      if (!userName) return;

      const escapedName = escapeHtml(userName);

      // Normal saved format: {0}, {1}
      processedContent = processedContent.replace(
        new RegExp(`\\{${index}\\}`, 'g'),
        `<span class='mentions'>@${escapedName}</span>`
      );

      // Old edited format: @User Name saved as plain text
      processedContent = processedContent.replace(
        new RegExp(`@${userName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'g'),
        `<span class='mentions'>@${escapedName}</span>`
      );
    });

    return processedContent;
  };

  // spacerWidth reserves room at the end of the last line for the absolutely
  // positioned time, as WhatsApp does, so the text flows around it.
  const renderCommentContent = (htmlContent: string, mentions?: any[], spacerWidth = 0) => {
    const processedContent = mentions ? processMentions(htmlContent, mentions) : htmlContent;
    let html = autoLinkUrls(processedContent);
    if (spacerWidth > 0) {
      const spacer = `<span class="chat-msg-meta-spacer" style="width:${spacerWidth}px"></span>`;
      html = /<\/p>\s*$/i.test(html) ? html.replace(/<\/p>\s*$/i, `${spacer}</p>`) : html + spacer;
    }
    return <div className="chat-msg-content" dangerouslySetInnerHTML={{ __html: html }} />;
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
  const visibleUpdates = hasBusinessAccess
    ? updatesList
    : updatesList.filter(item => {
        if (!item.created_at) return true;
        return new Date(item.created_at).getTime() >= ninetyDaysAgo;
      });
  const lockedUpdatesCount = hasBusinessAccess ? 0 : updatesList.length - visibleUpdates.length;
  const [isHistoryPopoverOpen, setIsHistoryPopoverOpen] = useState(false);
  const [isRecording, setIsRecording] = useState(false);

  return (
    <div
      className={`project-view-updates chat-thread theme-${themeMode}`}
      style={{
        height: fullHeight ? '100%' : 'calc(100vh - 260px)',
        border: fullHeight ? 'none' : `1px solid ${token.colorBorderSecondary}`,
        borderRadius: fullHeight ? 0 : token.borderRadiusLG,
      }}
    >
      {modalHolder}
      <div className="updates-list-container" ref={listRef}>
        <div style={{ width: '100%' }}>
          {loading && updatesList.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '40px' }}>
              <Spin size="large" />
            </div>
          ) : visibleUpdates.length === 0 ? (
            <Empty description={t('emptyState')} />
          ) : (
            <div>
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
                          {!isGrouped && !isVoiceOnly && (
                            <SingleAvatar
                              name={item.created_by}
                              avatarUrl={item.avatar_url}
                              size={28}
                            />
                          )}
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
                            onConvertToTask={hasText ? () => handleConvertToTask(item) : undefined}
                            onEdit={
                              isUserComment && hasText
                                ? () => startEdit(item.id!, item.content || '', item.mentions)
                                : undefined
                            }
                            onDelete={isUserComment ? () => confirmDelete(item.id!) : undefined}
                          >
                            <div
                              className={`chat-msg-bubble ${isUserComment ? 'mine' : 'theirs'}${item.attachments?.length ? ' has-attachments' : ''}${endsWithVoice ? ' has-voice' : ''}`}
                            >
                              {!isGrouped && !isUserComment && (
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
                                  <PushpinFilled style={{ fontSize: 11 }} />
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
                                  onClick={() => handleQuoteClick(item.reply_to!.id)}
                                  onKeyDown={event => {
                                    if (event.key !== 'Enter' && event.key !== ' ') return;
                                    event.preventDefault();
                                    handleQuoteClick(item.reply_to!.id);
                                  }}
                                >
                                  <span className="chat-msg-reply-author">
                                    {item.reply_to.is_deleted
                                      ? ''
                                      : item.reply_to.author_name || ''}
                                  </span>
                                  <span className="chat-msg-reply-snippet">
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
                          {!isGrouped && !isVoiceOnly && (
                            <SingleAvatar
                              name={item.created_by}
                              avatarUrl={item.avatar_url}
                              size={28}
                            />
                          )}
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
            <RollbackOutlined style={{ fontSize: 13, color: token.colorTextSecondary }} />
            <div style={{ flex: 1, minWidth: 0, fontSize: 12 }}>
              <div style={{ fontWeight: 600 }}>
                {t('replyingTo', { defaultValue: 'Replying to' })} {replyTo.created_by}
              </div>
              <div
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
              <CloseOutlined style={{ fontSize: 12 }} />
            </button>
          </div>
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
                  <VideoCameraOutlined
                    style={{ color: token.colorPrimary, flexShrink: 0, fontSize: 16 }}
                  />
                ) : (
                  <PaperClipOutlined style={{ color: token.colorTextSecondary, flexShrink: 0 }} />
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
                  <CloseOutlined style={{ fontSize: 11 }} />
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
                <PaperClipOutlined style={{ fontSize: 18 }} />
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
                icon={<SendOutlined />}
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
