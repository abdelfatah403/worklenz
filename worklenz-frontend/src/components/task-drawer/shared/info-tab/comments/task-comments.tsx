import { useState, useEffect, useRef, useCallback, useMemo, type SyntheticEvent } from 'react';
import {
  Skeleton,
  Tooltip,
  Button,
  Space,
  Popover,
  Dropdown,
  Modal,
  message,
  Typography,
} from '@/shared/antd-imports';
import { Link2, MoreHorizontal, Pencil, Trash2 } from 'lucide-react';
import { Comment } from '@ant-design/compatible';
import dayjs from 'dayjs';

import { ITaskComment, ITaskCommentViewModel, ReactionType } from '@/types/tasks/task-comments.types';
import taskCommentsApiService from '@/api/tasks/task-comments.api.service';
import { useAuthService } from '@/hooks/useAuth';
import { fromNow } from '@/utils/dateUtils';
import logger from '@/utils/errorLogger';
import './task-comments.css';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { setTargetCommentId } from '@/features/task-drawer/task-drawer.slice';

import { updateTaskCounts } from '@/features/task-management/task-management.slice';
import { themeWiseColor } from '@/utils/themeWiseColor';
import { colors } from '@/styles/colors';
import AttachmentsGrid from '../attachments/attachments-grid';
import { VoiceNotePlayer } from './voice/VoiceNotePlayer';
import { isVoiceNote } from './voice/voice-note';
import { TFunction } from 'i18next';
import { formatDate } from '@/utils/dateUtils';
import SingleAvatar from '@/components/common/single-avatar/single-avatar';
import { sanitizeCommentContent, stripHtmlTags } from '@/utils/sanitizeInput';
import { REACTION_CONFIGS } from '@/shared/reaction-config';
import { toggleUpgradeModal } from '@/features/admin-center/admin-center.slice';
import { hasBusinessFeatureAccess } from '@/utils/subscription-utils';
import { teamMembersApiService } from '@/api/team-members/teamMembers.api.service';
import { ITeamMember } from '@/types/teamMembers/teamMember.types';
import { RichCommentEditor, RichCommentChange, MentionMemberOption } from '@/components/common/rich-comment-editor';
import '../info-tab-footer.css';
import { useAppSumoTracking } from '@/hooks/useAppSumoTracking';
import { AppSumoUpsellEvents } from '@/types/mixpanel-events.types';
import { useSocket } from '@/socket/socketContext';
import { textDirection } from '@/utils/text-direction';
import { useOpenPersonChat } from '@/hooks/useOpenPersonChat';
import { linkMentions } from './link-mentions';
import { SocketEvents } from '@/shared/socket-events';

// Helper function to format date for time separators
const formatDateForSeparator = (date: string, t?: TFunction) => {
  const today = dayjs();
  const commentDate = dayjs(date);

  if (commentDate.isSame(today, 'day')) {
    return t ? t('today', { defaultValue: 'Today' }) : 'Today';
  } else if (commentDate.isSame(today.subtract(1, 'day'), 'day')) {
    return t ? t('yesterday', { defaultValue: 'Yesterday' }) : 'Yesterday';
  } else {
    return formatDate(commentDate, 'LL');
  }
};

/**
 * Checks whether two ISO date strings fall on different calendar days.
 *
 * @param date1 - First ISO date string
 * @param date2 - Second ISO date string
 * @returns True if the dates are on different days, false otherwise
 */
const isDifferentDay = (date1: string, date2: string) => {
  return !dayjs(date1).isSame(dayjs(date2), 'day');
};

/**
 * Checks whether HTML content already includes processed mention spans.
 *
 * @param content - HTML comment string to check
 * @returns True if mention spans are detected, false otherwise
 */
const hasProcessedMentions = (content: string): boolean => {
  return content.includes('<span class="mentions">');
};

/**
 * Highlights known member mention names as formatted mention spans within comment HTML.
 *
 * @param content - Raw or sanitized comment text
 * @param knownNames - List of member names known to be mentioned
 * @returns Comment HTML with mention names wrapped in mention spans
 */
const processMentions = (content: string, knownNames?: string[]) => {
  if (!content) return '';
  if (hasProcessedMentions(content)) return content;

  if (knownNames && knownNames.length > 0) {
    let result = content;
    for (const name of knownNames) {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // Match @name only when followed by whitespace, punctuation, or end-of-string
      // \b alone isn't enough — we need to exclude word chars after the name
      const regex = new RegExp(`@${escaped}(?=\\s|[.,;:!?)]|$)`, 'g');
      result = result.replace(
        regex,
        `<span class="mentions">@${name}</span>`
      );
    }
    return result;
  }

  return content;
};

/**
 * Converts plain-text URLs in a string into safe, clickable anchor tags.
 */
const linkifyUrls = (content: string): string => {
  if (!content) return '';

  const URL_REGEX = /(?<!href="|href=')(https?:\/\/[\w\-._~:/?#[\]@!$&'()*+,;=%]+)/gi;

  return content.replace(URL_REGEX, rawUrl => {
    const safeHref = rawUrl.replace(/"/g, '%22').replace(/'/g, '%27');
    const label = rawUrl.replace(/^https?:\/\//, '');

    return (
      `<a ` +
      `href="${safeHref}" ` +
      `target="_blank" ` +
      `rel="noopener noreferrer" ` +
      `class="comment-link"` +
      `>${label}</a>`
    );
  });
};

/**
 * Sanitizes and formats comment content for display, resolving mentions and links.
 *
 * @param content - Stored comment content string
 * @param knownNames - Optional list of mentioned member names
 * @returns Sanitized, linkified, and mention-highlighted HTML string
 */
const processContent = (content: string, knownNames?: string[]) => {
  if (!content) return '';

  let processed = sanitizeCommentContent(content);

  if (!hasProcessedMentions(processed)) {
    processed = processMentions(processed, knownNames);
  }

  processed = linkifyUrls(processed);

  return processed;
};

/**
 * Strips all HTML markup from stored comment content so the textarea shows
 * plain text ready for re-editing.
 * Handles both tight format <span class="mentions">@Name</span>
 * and the backend's space-padded format <span class="mentions"> @Name </span>.
 */
const prepareContentForEditing = (content: string): string => {
  if (!content) return '';

  // The backend stores: `hello <span class="mentions"> @Name </span> world`
  // That produces "hello  @Name   world" if we just strip tags (double spaces).
  // Strategy:
  //   1. Replace the span (including any surrounding whitespace that is part of
  //      the span's padding) with a single "@Name" token.
  //   2. Collapse any double-spaces that result from the span's internal padding
  //      merging with the surrounding text spaces.
  const withoutMentionSpans = content.replace(
    /\s*<span class="mentions">\s*@([\w]+(?:\s+[\w]+)*)\s*<\/span>\s*/g,
    ' @$1 '
  );

  const withRawUrls = withoutMentionSpans.replace(/<a[^>]*href="([^"]*)"[^>]*>[^<]*<\/a>/gi, '$1');

  // Strip any remaining HTML tags, then trim leading/trailing whitespace
  return stripHtmlTags(withRawUrls);
};

/**
 * Renders the task comments thread in the task drawer, displaying existing comments,
 * attachments, reactions, live updates, and inline editing via the rich comment editor.
 *
 * @param props - Task ID, translation function, and guest flag
 * @returns The rendered task comments component
 */
const TaskComments = ({ taskId, t, isGuest = false }: { taskId?: string; t: TFunction; isGuest?: boolean }) => {
  const [loading, setLoading] = useState(true);
  const [comments, setComments] = useState<ITaskCommentViewModel[]>([]);
  const commentsViewRef = useRef<HTMLDivElement>(null);
  const auth = useAuthService();
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const currentSession = auth.getCurrentSession();
  const currentUserId = currentSession?.id;
  const teamMemberId = currentSession?.team_member_id;
  const openPersonChat = useOpenPersonChat();

  /** A mention of someone else opens their personal chat. */
  const handleMentionClick = (event: SyntheticEvent<HTMLElement>) => {
    const mention = (event.target as HTMLElement).closest<HTMLElement>('.mentions--link');
    if (!mention?.dataset.id) return;
    event.preventDefault();
    openPersonChat(mention.dataset.id);
  };
  const hasBusinessAccess = hasBusinessFeatureAccess(currentSession);
  const { trackAppSumoEvent } = useAppSumoTracking();
  const isAppSumoUser = String(currentSession?.subscription_type || '').toLowerCase().includes('appsumo');
  const { targetCommentId } = useAppSelector(state => state.taskDrawerReducer);
  const dispatch = useAppDispatch();
  const [highlightedCommentId, setHighlightedCommentId] = useState<string | null>(null);
  const { socket } = useSocket();


  // Inline-edit state
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  const [editLoading, setEditLoading] = useState(false);
  const [editSelectedMembers, setEditSelectedMembers] = useState<{ team_member_id: string; name: string }[]>([]);

  // Members for mention dropdown (shared with edit input)
  const [members, setMembers] = useState<ITeamMember[]>([]);
  const { projectId } = useAppSelector(state => state.projectReducer);

  const mentionMemberOptions: MentionMemberOption[] = useMemo(
    () => members.map(m => ({ id: m.id!, name: m.name!, avatar_url: (m as { avatar_url?: string }).avatar_url })),
    [members]
  );

  useEffect(() => {
    if (!projectId) return;
    teamMembersApiService
      .get(1, 10, null, null, null, true)
      .then(res => {
        if (res.done) {
          setMembers((res.body.data ?? []).filter(m => !m.pending_invitation) as ITeamMember[]);
        }
      })
      .catch(e => logger.error('Failed to fetch members for edit mentions', e));
  }, [projectId]);

  const getComments = useCallback(
    async (showLoading = true) => {
      if (!taskId) return;

      try {
        if (showLoading) {
          setLoading(true);
        }

        const res = await taskCommentsApiService.getByTaskId(taskId);
        if (res.done) {
          // Some comments can come back as multiple rows sharing the same id
          // (e.g. if a backend join fans out per-attachment). Merge by id so
          // React never sees two elements with the same key.
          const byId = new Map<string, ITaskCommentViewModel>();
          for (const row of res.body) {
            const existing = byId.get(row.id!);
            if (!existing) {
              byId.set(row.id!, { ...row, attachments: row.attachments ? [...row.attachments] : [] });
            } else if (row.attachments?.length) {
              const existingIds = new Set(existing.attachments?.map(a => a.id));
              for (const att of row.attachments) {
                if (!existingIds.has(att.id)) existing.attachments!.push(att);
              }
            }
          }

          const sortedComments = Array.from(byId.values()).sort((a, b) => {
            return dayjs(a.created_at).isBefore(dayjs(b.created_at)) ? -1 : 1;
          });

          // Process content for display but preserve task_id from response
          sortedComments.forEach(comment => {
            if (comment.content) {
              comment.raw_content = comment.content;
              // Primary: use the mentions array from backend
              let knownNames: string[] | undefined = (comment as any).mentions
                ?.map((m: any) => m.user_name || m.name)
                .filter(Boolean) as string[] | undefined;

              // Fallback: if mentions array is missing/empty, extract @names
              // directly from raw content to handle the post-edit case where
              // the backend may not return the mentions array populated
              if (!knownNames || knownNames.length === 0) {
                const extracted = Array.from(
                  comment.content.matchAll(/@(\w+)/g),
                  m => m[1]
                );
                if (extracted.length > 0) {
                  knownNames = extracted;
                }
              }

              comment.content = processContent(comment.content, knownNames);
            }
            if (!comment.task_id) {
              comment.task_id = taskId;
            }
          });

          setComments(sortedComments);

          dispatch(
            updateTaskCounts({
              taskId,
              counts: {
                // Don't count soft-deleted comments
                comments_count: sortedComments.filter(c => !c.is_deleted).length,
              },
            })
          );
        }

        setLoading(false);
      } catch (e) {
        logger.error('Error fetching comments', e);
        setLoading(false);
      }
    },
    [taskId, dispatch]
  );

  useEffect(() => {
    if (taskId) {
      getComments();
    }

    return () => {
      setComments([]);
    };
  }, [taskId, getComments]);

  const scrollIntoView = useCallback(() => {
    commentsViewRef.current?.scrollIntoView();
  }, []);

  useEffect(() => {
    const handleCommentCreate = () => {
      getComments(false);
      scrollIntoView();
    };

    const handleCommentUpdate = () => {
      getComments(false);
    };

    document.addEventListener('task-comment-create', handleCommentCreate);
    document.addEventListener('task-comment-update', handleCommentUpdate);

    return () => {
      document.removeEventListener('task-comment-create', handleCommentCreate);
      document.removeEventListener('task-comment-update', handleCommentUpdate);
    };
  }, [taskId, getComments, scrollIntoView]);

  // Real-time sync for other members viewing the same task (Inbox / Project Updates pattern)
  useEffect(() => {
    if (!socket || !taskId) return;

    const handleCommentsUpdated = (data: string | { task_id?: string }) => {
      const updatedTaskId = typeof data === 'string' ? data : data?.task_id;
      if (!updatedTaskId || updatedTaskId !== taskId) return;
      getComments(false);
    };

    socket.on(SocketEvents.TASK_COMMENTS_UPDATED.toString(), handleCommentsUpdated);

    return () => {
      socket.off(SocketEvents.TASK_COMMENTS_UPDATED.toString(), handleCommentsUpdated);
    };
  }, [socket, taskId, getComments]);

  const canEdit = (userId?: string) => {
    if (!userId) return false;
    return userId === currentUserId;
  };

  // Scroll to and highlight the target comment from a notification click.
  // Uses a polling approach so it works regardless of when comments finish rendering.
  useEffect(() => {
    if (!targetCommentId) return;
    if (loading) return;


    let attempts = 0;
    const maxAttempts = 20;
    let rafId: number;
    let timerId: ReturnType<typeof setTimeout>;

    const tryScroll = () => {
      attempts++;
      const el = document.getElementById(`comment-${targetCommentId}`);

      if (el) {
        const scrollContainer = el.closest('.ant-drawer-body') as HTMLElement | null;
        if (scrollContainer) {
          const offset = el.offsetTop - scrollContainer.clientHeight / 2 + el.clientHeight / 2;
          scrollContainer.scrollTo({ top: offset, behavior: 'smooth' });
        } else {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        setHighlightedCommentId(targetCommentId);

        timerId = setTimeout(() => {
          setHighlightedCommentId(null);
          dispatch(setTargetCommentId(null));
        }, 2500);
        return;
      }

      if (attempts < maxAttempts) {
        timerId = setTimeout(() => {
          rafId = requestAnimationFrame(tryScroll);
        }, 100);
      } else {
        // Comment truly isn't there (deleted, or comments list came back empty) — clear silently
        dispatch(setTargetCommentId(null));
      }
    };

    timerId = setTimeout(() => {
      rafId = requestAnimationFrame(tryScroll);
    }, 300);

    return () => {
      clearTimeout(timerId);
      cancelAnimationFrame(rafId);
    };
  }, [targetCommentId, loading, dispatch]);


  // ─── Copy Comment Link ────────────────────────────────────────────────────

  const copyCommentLink = async (commentId?: string) => {
    if (!commentId) return;

    try {
      const commentLink = `${window.location.origin}/worklenz/c/${commentId}`;

      await navigator.clipboard.writeText(commentLink);
      message.success(
        t('taskInfoTab.comments.linkCopied', {
          defaultValue: 'Comment link copied',
        })
      );
    } catch (error) {
      logger.error('Error copying comment link', error);
      message.error(
        t('taskInfoTab.comments.linkCopyFailed', {
          defaultValue: 'Failed to copy link',
        })
      );
    }
  };

  // ─── Reactions ────────────────────────────────────────────────────────────

  const handleReactionClick = async (item: ITaskCommentViewModel, reactionType: ReactionType) => {
    if (!item.id || !taskId) return;

    try {
      const res = await taskCommentsApiService.updateReaction(item.id, {
        reaction_type: reactionType,
        task_id: taskId,
      });
      if (res.done) {
        getComments(false);
        document.dispatchEvent(new Event('task-comment-update'));
      }
    } catch (e) {
      logger.error('Error updating reaction', e);
    }
  };

  const hasUserReacted = (item: ITaskCommentViewModel, reactionType: ReactionType): boolean => {
    if (!teamMemberId || !item?.reactions) return false;
    return item.reactions[reactionType]?.reacted_member_ids?.includes(teamMemberId) || false;
  };

  const getExistingReactions = (item: ITaskCommentViewModel) => {
    if (!item.reactions) return [];
    return Object.entries(item.reactions)
      .filter(([_, details]) => details.count > 0)
      .map(([type, details]) => {
        const config = REACTION_CONFIGS.find(c => c.type === type);
        return {
          type: type as ReactionType,
          emoji: config?.emoji || '👍',
          count: details.count,
          members: details.reacted_members || [],
          isUserReacted: hasUserReacted(item, type as ReactionType),
        };
      });
  };

  // ─── Delete ───────────────────────────────────────────────────────────────

  const deleteComment = async (id?: string) => {
    if (!taskId || !id) return;

    try {
      const res = await taskCommentsApiService.delete(id, taskId);
      if (res.done) {
        await getComments(false);
      }
    } catch (e) {
      logger.error('Error deleting comment', e);
    }
  };

  // ─── Edit ─────────────────────────────────────────────────────────────────

  /** Opens the inline editor with the comment's HTML and clears selected mentions. */
  const startEdit = (item: ITaskCommentViewModel) => {
    setEditingCommentId(item.id || null);
    setEditContent(item.raw_content ?? item.content ?? '');
    setEditSelectedMembers([]);
  };

  const cancelEdit = () => {
    setEditingCommentId(null);
    setEditContent('');
    setEditSelectedMembers([]);
  };

  /**
   * Saves changed comment HTML with mentions deduplicated by team member ID.
   * Missing IDs or blank content are ignored; unchanged content closes the editor.
   * Success refreshes comments and dispatches task-comment-update. Request errors
   * are caught and shown as messages, leaving the editor open for retry.
   */
  const saveEdit = async (item: ITaskCommentViewModel) => {
    const resolvedTaskId = item.task_id || taskId;

    if (!item.id || !resolvedTaskId || !editContent.trim()) return;

    const originalContent = item.raw_content ?? item.content ?? '';
    if (editContent.trim() === originalContent.trim()) {
      cancelEdit();
      return;
    }

    try {
      setEditLoading(true);

      // Deduplicate mentions by team_member_id
      const uniqueMentions = Array.from(
        new Map(editSelectedMembers.map(m => [m.team_member_id, m])).values()
      );

      const res = await taskCommentsApiService.update(item.id, {
        task_id: resolvedTaskId,
        content: editContent,
        mentions: uniqueMentions,
      } as ITaskComment);

      if (res.done) {
        setEditingCommentId(null);
        setEditContent('');
        setEditSelectedMembers([]);
        getComments(false);
        document.dispatchEvent(
          new CustomEvent('task-comment-update', {
            detail: { taskId: resolvedTaskId },
          })
        );
      } else {
        message.error(
          res.message ||
            t('taskInfoTab.comments.saveCommentError', {
              defaultValue: 'Failed to save comment. Please try again.',
            })
        );
      }
    } catch (e) {
      logger.error('Error updating comment', e);
      message.error(
        t('taskInfoTab.comments.saveCommentError', {
          defaultValue: 'Failed to save comment. Please try again.',
        })
      );
    } finally {
      setEditLoading(false);
    }
  };

  // ─── Delete Attachment ────────────────────────────────────────────────────

  const deleteAttachment = async (attachmentId: string) => {
    if (!attachmentId || !taskId) return;

    try {
      const res = await taskCommentsApiService.deleteAttachment(attachmentId, taskId);
      if (res.done) {
        await getComments(false);
        document.dispatchEvent(
          new CustomEvent('task-comment-update', {
            detail: { taskId },
          })
        );
      }
    } catch (e) {
      logger.error('Error deleting attachment', e);
    }
  };

  // Theme-aware styles
  const authorStyle = {
    color: themeWiseColor(colors.lightGray, colors.deepLightGray, themeMode),
    fontSize: '12px',
  };

  const dateStyle = {
    color: themeWiseColor(colors.deepLightGray, colors.lightGray, themeMode),
    fontSize: '11px',
  };

  const renderTimeSeparator = (date: string) => (
    <div className="comment-time-separator">
      <span
        style={{
          backgroundColor: themeWiseColor('#fff', '#1e1e1e', themeMode),
        }}
      >
        {formatDateForSeparator(date, t)}
      </span>
    </div>
  );

  const isCurrentUser = (userId?: string) => {
    return userId === currentUserId;
  };

  const ninetyDaysAgo = Date.now() - 90 * 24 * 60 * 60 * 1000;
  const visibleComments = hasBusinessAccess
    ? comments
    : comments.filter(comment => {
      if (!comment.created_at) return true;
      return new Date(comment.created_at).getTime() >= ninetyDaysAgo;
    });
  const lockedCommentsCount = hasBusinessAccess ? 0 : comments.length - visibleComments.length;

  // Replies sit right under the comment they answer, oldest first; a reply whose comment is gone stands alone.
  const orderedComments = useMemo(() => {
    const ids = new Set(visibleComments.map(comment => comment.id));
    const replies = new Map<string, ITaskCommentViewModel[]>();
    for (const comment of visibleComments) {
      if (comment.reply_to_id && ids.has(comment.reply_to_id)) {
        replies.set(comment.reply_to_id, [...(replies.get(comment.reply_to_id) || []), comment]);
      }
    }
    const ordered: { item: ITaskCommentViewModel; isReply: boolean }[] = [];
    for (const comment of visibleComments) {
      if (comment.reply_to_id && ids.has(comment.reply_to_id)) continue;
      ordered.push({ item: comment, isReply: false });
      for (const reply of replies.get(comment.id || '') || []) ordered.push({ item: reply, isReply: true });
    }
    return ordered;
  }, [visibleComments]);

  const handleReply = (item: ITaskCommentViewModel) => {
    document.dispatchEvent(
      new CustomEvent('task-comment-reply', {
        detail: {
          taskId,
          commentId: item.reply_to_id || item.id,
          memberName: item.member_name,
          teamMemberId: item.team_member_id,
        },
      })
    );
  };

  // WhatsApp-style: only the last non-deleted comment sent by the current user is editable
  const lastOwnCommentId = useMemo(() => {
    for (let i = visibleComments.length - 1; i >= 0; i--) {
      const c = visibleComments[i];
      if (c.user_id === currentUserId && !c.is_deleted) {
        return c.id;
      }
    }
    return null;
  }, [visibleComments, currentUserId]);
  const [isHistoryPopoverOpen, setIsHistoryPopoverOpen] = useState(false);
  // Themed confirm dialogs (the static Modal.confirm ignores dark mode).
  const [modal, modalContextHolder] = Modal.useModal();

  return (
    <div className={`task-view-comments theme-${themeMode}`} ref={commentsViewRef}>
      {modalContextHolder}
      <Skeleton loading={loading}>
        {visibleComments.length > 0 ? (
          <>
            {lockedCommentsCount > 0 && (
              <div style={{ marginBottom: 12, display: 'flex', justifyContent: 'space-between' }}>
                <p style={{ margin: 0, fontSize: 12, color: '#8c8c8c' }}>
                  {t('taskInfoTab.comments.historyLockedBoundary', {
                    defaultValue: 'Comment history is limited to the last 90 days on this plan',
                  })}
                </p>
                <Popover
                  trigger="click"
                  open={isHistoryPopoverOpen}
                  onOpenChange={open => {
                    setIsHistoryPopoverOpen(open);
                    if (isAppSumoUser) {
                      trackAppSumoEvent(
                        open ? AppSumoUpsellEvents.UPGRADE_PROMPT_SHOWN : AppSumoUpsellEvents.UPGRADE_PROMPT_DISMISSED,
                        { feature: 'comment_history' }
                      );
                    }
                  }}
                  title={t('taskInfoTab.comments.historyLockedTitle', {
                    defaultValue: 'Comment History Locked',
                  })}
                  content={
                    <div style={{ maxWidth: 280, display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <span>
                        {t('taskInfoTab.comments.historyLockedBody', {
                          defaultValue:
                            'Comments beyond 90 days are available on the Business plan.',
                        })}
                      </span>
                      <Button
                        type="primary"
                        onClick={() => {
                          setIsHistoryPopoverOpen(false);
                          if (isAppSumoUser) {
                            trackAppSumoEvent(AppSumoUpsellEvents.LOCKED_HISTORY_VIEW_CLICKED, { feature: 'comment_history' });
                            trackAppSumoEvent(AppSumoUpsellEvents.UPGRADE_NOW_CLICKED, { feature: 'comment_history' });
                          }
                          dispatch(toggleUpgradeModal());
                        }}
                      >
                        {t('upgradeNow', { defaultValue: 'Upgrade Now' })}
                      </Button>
                    </div>
                  }
                >
                  <Button size="small">
                    {t('taskInfoTab.comments.viewFullComments', {
                      defaultValue: 'View comment history',
                    })}
                  </Button>
                </Popover>
              </div>
            )}
            {orderedComments.map(({ item, isReply }, index) => {
              const isUserComment = isCurrentUser(item.user_id);
              const existingReactions = getExistingReactions(item);
              const isEditing = editingCommentId === item.id;
              const isDeleted = item.is_deleted === true;

              return (
                <div
                  key={item.id}
                  id={`comment-${item.id}`}
                  className={
                    [
                      isReply ? 'task-comment-reply' : '',
                      // A thread line runs on from here when the next row is a reply in the same thread.
                      orderedComments[index + 1]?.isReply ? 'has-next-reply' : '',
                      item.is_deleted ? 'is-deleted-comment' : '',
                    ]
                      .join(' ')
                      .trim() || undefined
                  }
                  style={
                    highlightedCommentId === item.id
                      ? {
                        borderRadius: 6,
                        transition: 'background-color 0.4s ease',
                        backgroundColor: themeMode === 'dark'
                          ? 'rgba(24, 144, 255, 0.18)'
                          : 'rgba(24, 144, 255, 0.12)',
                        outline: themeMode === 'dark'
                          ? '1.5px solid rgba(24, 144, 255, 0.45)'
                          : '1.5px solid rgba(24, 144, 255, 0.35)',
                      }
                      : { transition: 'background-color 0.4s ease', outline: '1.5px solid transparent' }

                  }
                >
                  {!isReply &&
                    (index === 0 ||
                    (index > 0 &&
                      isDifferentDay(
                        item.created_at || '',
                        orderedComments[index - 1].item.created_at || ''
                      ))) &&
                    renderTimeSeparator(item.created_at || '')}

                  <Comment
                    key={item.id}
                    author={<span style={authorStyle}>{item.member_name}</span>}
                    datetime={
                      <span style={dateStyle}>
                        {fromNow(item.created_at || '')}
                        {/* ── Edited indicator ── */}
                        {item.is_edited && (
                          <span
                            style={{
                              marginLeft: 6,
                              fontSize: '10px',
                              color: themeWiseColor(colors.lightGray, colors.deepLightGray, themeMode),
                              fontStyle: 'italic',
                            }}
                          >
                            {t('taskInfoTab.comments.edited', { defaultValue: '(edited)' })}
                          </span>
                        )}
                      </span>
                    }
                    avatar={
                      !isGuest && item.user_id && item.user_id !== currentUserId ? (
                        <button
                          type="button"
                          className="comment-avatar-button"
                          aria-label={t('taskInfoTab.comments.messagePerson', {
                            defaultValue: 'Message {{name}}',
                            name: item.member_name,
                          })}
                          onClick={() => openPersonChat(item.user_id)}
                        >
                          <SingleAvatar name={item.member_name} avatarUrl={item.avatar_url} />
                        </button>
                      ) : (
                        <SingleAvatar name={item.member_name} avatarUrl={item.avatar_url} />
                      )
                    }
                    content={
                      <div className="comment-wrapper">
                        {/* ── ⋯ menu, shown when the comment is hovered ── */}
                        {!isEditing && !isDeleted && (
                          <Dropdown
                            trigger={['click']}
                            placement="bottomRight"
                            menu={{
                              items: [
                                {
                                  key: 'copy',
                                  icon: <Link2 size={14} aria-hidden />,
                                  label: t('taskInfoTab.comments.copyLink', { defaultValue: 'Copy Link' }),
                                  onClick: () => copyCommentLink(item.id),
                                },
                                // WhatsApp-style: only the last own comment can be edited.
                                ...(isUserComment && item.id === lastOwnCommentId
                                  ? [
                                      {
                                        key: 'edit',
                                        icon: <Pencil size={14} aria-hidden />,
                                        label: t('taskInfoTab.comments.edit', { defaultValue: 'Edit' }),
                                        onClick: () => startEdit(item),
                                      },
                                    ]
                                  : []),
                                ...(isUserComment
                                  ? [
                                      { type: 'divider' as const },
                                      {
                                        key: 'delete',
                                        danger: true,
                                        icon: <Trash2 size={14} aria-hidden />,
                                        label: t('taskInfoTab.comments.delete', { defaultValue: 'Delete' }),
                                        onClick: () =>
                                          modal.confirm({
                                            title: t('taskInfoTab.comments.confirmDeleteComment', {
                                              defaultValue: 'Delete this comment?',
                                            }),
                                            okText: t('taskInfoTab.comments.delete', { defaultValue: 'Delete' }),
                                            okButtonProps: { danger: true },
                                            cancelText: t('common.no', { defaultValue: 'No' }),
                                            onOk: () => deleteComment(item.id),
                                          }),
                                      },
                                    ]
                                  : []),
                              ],
                            }}
                          >
                            <button
                              type="button"
                              className="comment-more-btn"
                              aria-label={t('taskInfoTab.comments.moreActions', { defaultValue: 'More actions' })}
                            >
                              <MoreHorizontal size={16} aria-hidden />
                            </button>
                          </Dropdown>
                        )}

                        {/* ── Comment body ───────────────────────────────── */}
                        <div className={`comment-content-${themeMode}`}>
                          {isDeleted ? (
                            <p
                              style={{
                                fontStyle: 'italic',
                                color: themeWiseColor(colors.lightGray, colors.deepLightGray, themeMode),
                                margin: 0,
                              }}
                            >
                              {t('taskInfoTab.comments.messageDeleted', {
                                defaultValue: 'This message was deleted',
                              })}
                            </p>
                          ) : isEditing ? (
                            <div className="comment-edit-container">
                              <div className="comment-edit-input">
                                <RichCommentEditor
                                  value={editContent}
                                  controlled
                                  onChange={({ html, mentions }: RichCommentChange) => {
                                    setEditContent(html);
                                    setEditSelectedMembers(
                                      mentions.map(m => ({
                                        team_member_id: m.id,
                                        name: m.name,
                                      }))
                                    );
                                  }}
                                  onSubmit={() => saveEdit(item)}
                                  mentionOptions={mentionMemberOptions}
                                  themeMode={themeMode}
                                  autoFocus
                                  placeholder={t('taskInfoTab.comments.addCommentPlaceholder', {
                                    defaultValue: 'Add a comment...',
                                  })}
                                  minHeight={90}
                                  maxHeight={200}
                                />
                              </div>

                              <div className="comment-edit-actions">
                                <Typography.Text
                                  type="secondary"
                                  style={{ fontSize: 11, marginRight: 'auto' }}
                                >
                                  {t('taskInfoTab.comments.pressCmdEnterToSubmit', {
                                    defaultValue: 'Press Ctrl+Enter (or Cmd+Enter) to submit',
                                  })}
                                </Typography.Text>

                                <Button
                                  size="small"
                                  onClick={cancelEdit}
                                >
                                  {t('taskInfoTab.comments.cancel', {
                                    defaultValue: 'Cancel',
                                  })}
                                </Button>

                                <Button
                                  size="small"
                                  type="primary"
                                  loading={editLoading}
                                  onClick={() => saveEdit(item)}
                                >
                                  {t('taskInfoTab.comments.save', {
                                    defaultValue: 'Save',
                                  })}
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <>
                              <div
                                className="rich-comment-rendered"
                                dir={textDirection(item.content)}
                                onClick={isGuest ? undefined : handleMentionClick}
                                onKeyDown={
                                  isGuest
                                    ? undefined
                                    : event => {
                                        if (event.key === 'Enter' || event.key === ' ') handleMentionClick(event);
                                      }
                                }
                                dangerouslySetInnerHTML={{
                                  __html: isGuest
                                    ? sanitizeCommentContent(item.content || '')
                                    : linkMentions(sanitizeCommentContent(item.content || ''), item.mentions, currentUserId),
                                }}
                              />
                              {item.attachments?.filter(isVoiceNote).map(note => (
                                <VoiceNotePlayer key={note.id} id={note.id} url={note.url || ''} name={note.name} />
                              ))}
                              {item.attachments && item.attachments.some(file => !isVoiceNote(file)) && (
                                <div className="ant-upload-list ant-upload-list-picture-card">
                                  <AttachmentsGrid
                                    attachments={item.attachments.filter(file => !isVoiceNote(file))}
                                    t={t}
                                    loadingTask={false}
                                    uploading={false}
                                    handleFilesSelected={() => { }}
                                    isCommentAttachment={true}
                                    isGuest={isGuest}
                                  />
                                </div>
                              )}
                            </>
                          )}

                          {!isEditing && !isDeleted && (
                            <div className="comment-actions-row">
                              <Popover
                                trigger="hover"
                                placement="topLeft"
                                arrow={false}
                                mouseEnterDelay={0.3}
                                overlayClassName="comment-react-popover"
                                content={
                                  <div className="comment-react-picker" role="group">
                                    {REACTION_CONFIGS.slice(0, 6).map(config => {
                                      const label = t(`reactions.${config.type}`, { defaultValue: config.label });
                                      return (
                                        <Tooltip key={config.type} title={label} mouseEnterDelay={0.4}>
                                          <button
                                            type="button"
                                            aria-label={label}
                                            aria-pressed={hasUserReacted(item, config.type)}
                                            className={hasUserReacted(item, config.type) ? 'is-reacted' : undefined}
                                            onClick={() => handleReactionClick(item, config.type)}
                                          >
                                            {config.emoji}
                                          </button>
                                        </Tooltip>
                                      );
                                    })}
                                  </div>
                                }
                              >
                                {(() => {
                                  // Shows your reaction once you have one; a click takes it back (or likes).
                                  const mine = REACTION_CONFIGS.find(config => hasUserReacted(item, config.type));
                                  return (
                                    <button
                                      type="button"
                                      className={`comment-action${mine ? ' is-active' : ''}`}
                                      style={mine ? { color: mine.color } : undefined}
                                      aria-pressed={!!mine}
                                      onClick={() => handleReactionClick(item, mine?.type || 'like')}
                                    >
                                      {mine && <span aria-hidden>{mine.emoji}</span>}
                                      {t(`reactions.${mine?.type || 'like'}`, { defaultValue: mine?.label || 'Like' })}
                                    </button>
                                  );
                                })()}
                              </Popover>
                              <button type="button" className="comment-action" onClick={() => handleReply(item)}>
                                {t('taskInfoTab.comments.reply', { defaultValue: 'Reply' })}
                              </button>
                            </div>
                          )}

                          {/* ── Existing reaction badges ─────────────────── */}
                          {existingReactions.length > 0 && !isEditing && !isDeleted && (
                            <div className="reaction-badges-row">
                              {existingReactions.map(reaction => (
                                <Tooltip
                                  key={reaction.type}
                                  title={
                                    reaction.members.length > 0 ? (
                                      <div>
                                        {reaction.members.map((member, i) => (
                                          <div key={i}>{member}</div>
                                        ))}
                                      </div>
                                    ) : null
                                  }
                                >
                                  <span
                                    className={`reaction ${reaction.isUserReacted ? 'reacted' : ''} theme-${themeMode}`}
                                    onClick={() => handleReactionClick(item, reaction.type)}
                                  >
                                    {reaction.emoji} {reaction.count}
                                  </span>
                                </Tooltip>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    }
                    className={`${isUserComment ? 'current-user-comment' : ''} ${isEditing ? 'is-editing-comment' : ''} theme-${themeMode}`}
                  />
                </div>
              );
            })}
          </>
        ) : (
          <div className="empty-comments">
            <p
              style={{
                textAlign: 'center',
                color: themeWiseColor(colors.lightGray, colors.deepLightGray, themeMode),
                padding: '16px 0',
              }}
            >
              {t('taskInfoTab.comments.noComments')}
            </p>
          </div>
        )}
      </Skeleton>
    </div>
  );
};

export default TaskComments;
