import { useFileDropPaste } from '@/hooks/useFileDropPaste';
import { Button, Flex, Form, Typography, message, Tooltip, Space } from '@/shared/antd-imports';
import { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { PaperClipOutlined, DeleteOutlined, PlusOutlined } from '@/shared/antd-imports';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { colors } from '@/styles/colors';
import { themeWiseColor } from '@/utils/themeWiseColor';
import { IMentionMemberSelectOption } from '@/types/project/projectComments.types';
import { ITaskCommentsCreateRequest } from '@/types/tasks/task-comments.types';
import { ITaskAttachment } from '@/types/tasks/task-attachment-view-model';
import logger from '@/utils/errorLogger';
import taskCommentsApiService from '@/api/tasks/task-comments.api.service';
import { teamMembersApiService } from '@/api/team-members/teamMembers.api.service';
import { ITeamMember } from '@/types/teamMembers/teamMember.types';
import { fromNow, formatDate } from '@/utils/dateUtils';
import { toggleUpgradeModal } from '@/features/admin-center/admin-center.slice';
import { useAuthService } from '@/hooks/useAuth';
import { hasBusinessFeatureAccess } from '@/utils/subscription-utils';
import { RichCommentEditor, RichCommentChange, MentionMemberOption } from '@/components/common/rich-comment-editor';
import ChatEmojiPicker from '@/components/common/chat-emoji-picker/ChatEmojiPicker';
import { useAppSumoTracking } from '@/hooks/useAppSumoTracking';
import { AppSumoUpsellEvents } from '@/types/mixpanel-events.types';
import './info-tab-footer.css';
import { ImageUp, Loader2, Mic, Paperclip, SendHorizontal, Trash2, X } from 'lucide-react';
import { METER_BARS, useVoiceRecorder } from './comments/voice/useVoiceRecorder';
import { formatClock } from './comments/voice/voice-note';
import './comments/voice/voice-note.css';

/**
 * Converts a browser File object to a base64 Data URL string.
 *
 * @param file - The file to read
 * @returns Promise resolving to base64 data string
 */
const getBase64 = (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = error => reject(error);
  });
};

/**
 * Formats a raw byte count into a human-readable file size string (Bytes, KB, MB, GB).
 *
 * @param bytes - Size in bytes
 * @returns Formatted size string
 */
/** Escapes text for use inside an HTML attribute or text node. */
const escapeAttr = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const formatFileSize = (bytes: number): string => {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
};

const COMMENT_ATTACHMENT_SIZE_LIMIT_BYTES = 25 * 1024 * 1024;
const MAX_COMMENT_LENGTH = 5000;

/**
 * Footer component for the task drawer's info tab, hosting the rich comment composer,
 * mentions, file attachment handling, and quick submit actions.
 *
 * @returns The rendered footer element
 */
/**
 * Comment box under the task. compact: one rounded box with attach and send inside (the task view);
 * otherwise the older box with Cancel/Comment buttons and the created/updated line.
 */
const InfoTabFooter = ({ compact = false }: { compact?: boolean }) => {
  const { t, i18n } = useTranslation('task-drawer/task-drawer');
  const MAXIMUM_FILE_COUNT = 5;

  const [characterLength, setCharacterLength] = useState<number>(0);
  const [isCommentBoxExpand, setIsCommentBoxExpand] = useState<boolean>(false);
  const [attachmentComment, setAttachmentComment] = useState<boolean>(false);
  // An emoji from the picker goes in at the cursor (RichCommentEditor's insertRequest).
  const [insertRequest, setInsertRequest] = useState<{ text: string; id: number }>();
  const insertEmoji = (emoji: string) => {
    setIsCommentBoxExpand(true);
    setInsertRequest(previous => ({ text: emoji, id: (previous?.id ?? 0) + 1 }));
  };
  const [selectedFiles, setSelectedFiles] = useState<ITaskAttachment[]>([]);

  const { taskFormViewModel, selectedTaskId } = useAppSelector(state => state.taskDrawerReducer);
  const { projectId } = useAppSelector(state => state.projectReducer);
  const dispatch = useAppDispatch();
  const currentSession = useAuthService().getCurrentSession();
  const hasBusinessAccess = hasBusinessFeatureAccess(currentSession);
  const { trackAppSumoEvent } = useAppSumoTracking();
  const isAppSumoUser = String(currentSession?.subscription_type || '').toLowerCase().includes('appsumo');

  const [members, setMembers] = useState<ITeamMember[]>([]);
  const [membersLoading, setMembersLoading] = useState<boolean>(false);

  const [selectedMembers, setSelectedMembers] = useState<
    { team_member_id: string; name: string }[]
  >([]);
  const [commentValue, setCommentValue] = useState<string>('');
  const [uploading, setUploading] = useState<boolean>(false);
  // The comment being answered, picked with "Reply" in the list above.
  const [replyTo, setReplyTo] = useState<{ id: string; name: string } | null>(null);
  // Bumped by "Reply" to put the cursor in the box.
  const [focusRequest, setFocusRequest] = useState(0);
  // Synchronous guard: state updates are async, so rapid Enter presses could otherwise submit twice.
  const isSubmittingComment = useRef(false);

  const [form] = Form.useForm();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const projectMembersList = useAppSelector(state => state.projectMemberReducer.membersList);

  const createdFromNow = useMemo(() => {
    const createdAt = taskFormViewModel?.task?.created_at;
    if (!createdAt) return '';
    try {
      return fromNow(createdAt, i18n.language);
    } catch (error) {
      console.error('Error formatting created_at:', error, createdAt);
      return '';
    }
  }, [taskFormViewModel?.task?.created_at, i18n.language]);

  const updatedFromNow = useMemo(() => {
    const updatedAt = taskFormViewModel?.task?.updated_at;
    if (!updatedAt) return '';
    try {
      return fromNow(updatedAt, i18n.language);
    } catch (error) {
      console.error('Error formatting updated_at:', error, updatedAt);
      return '';
    }
  }, [taskFormViewModel?.task?.updated_at, i18n.language]);

  const createdTooltip = useMemo(() => {
    const createdAt = taskFormViewModel?.task?.created_at;
    if (!createdAt) return undefined;
    try {
      return formatDate(createdAt, 'LLL', i18n.language);
    } catch {
      return undefined;
    }
  }, [taskFormViewModel?.task?.created_at, i18n.language]);

  const updatedTooltip = useMemo(() => {
    const updatedAt = taskFormViewModel?.task?.updated_at;
    if (!updatedAt) return undefined;
    try {
      return formatDate(updatedAt, 'LLL', i18n.language);
    } catch {
      return undefined;
    }
  }, [taskFormViewModel?.task?.updated_at, i18n.language]);

  const handleCancel = () => {
    form.resetFields(['comment']);
    setCharacterLength(0);
    setIsCommentBoxExpand(false);
    setSelectedFiles([]);
    setAttachmentComment(false);
    setCommentValue('');
    setSelectedMembers([]);
    setReplyTo(null);
  };

  const isCommentValid = useCallback(() => {
    return characterLength > 0 || selectedFiles.length > 0;
  }, [characterLength, selectedFiles.length]);

  const getMembers = useCallback(async () => {
    if (!projectId) return;
    try {
      setMembersLoading(true);
      const res = await teamMembersApiService.get(1, 10, null, null, null, true);

      if (res.done) {
        setMembers(res.body.data?.filter(t => !t.pending_invitation) as ITeamMember[]);
      }
    } catch (error) {
      console.error('Failed to fetch members:', error);
    } finally {
      setMembersLoading(false);
    }
  }, [projectId]);

  const mentionMemberOptions: MentionMemberOption[] = useMemo(
    () =>
      members?.map(member => ({
        id: member.id || '',
        name: member.name || '',
        avatar_url: (member as { avatar_url?: string }).avatar_url,
      })) ?? [],
    [members]
  );

  const memberSelectHandler = useCallback(
    (member: IMentionMemberSelectOption) => {
      if (!member?.value || !member?.label) return;

      const selectedMember = members.find(m => m.name === member.value);
      if (!selectedMember) return;

      setSelectedMembers(prev =>
        prev.some(mention => mention.team_member_id === selectedMember.id)
          ? prev
          : [
              ...prev,
              {
                team_member_id: selectedMember.id!,
                name: selectedMember.name!,
              },
            ]
      );
    },
    [members]
  );

  /** Stores comment HTML and mentions, using plain-text length to enable submission. */
  const handleCommentChange = useCallback(({ html, text, mentions }: RichCommentChange) => {
    setCommentValue(html);
    setCharacterLength(text.trim().length);
    setSelectedMembers(
      mentions.map(m => ({ team_member_id: m.id, name: m.name }))
    );
  }, []);

  // extraFiles: files sent along without going through the box first (a just-finished voice note).
  const handleSubmit = useCallback(async (extraFiles?: unknown) => {
    const files = [...selectedFiles, ...(Array.isArray(extraFiles) ? (extraFiles as ITaskAttachment[]) : [])];
    if (isSubmittingComment.current) return;
    if (!selectedTaskId || !projectId) return;

    if (!isCommentValid() && !files.length) {
      message.error(
        t('taskInfoTab.comments.addCommentError', {
          defaultValue: 'Please add a comment or attachment',
        })
      );
      return;
    }

    if (commentValue.length > MAX_COMMENT_LENGTH) {
      message.error(
        t('taskInfoTab.comments.commentTooLong', {
          max: MAX_COMMENT_LENGTH,
          defaultValue: `Comment is too long. Please shorten it below ${MAX_COMMENT_LENGTH} characters.`,
        })
      );
      return;
    }

    isSubmittingComment.current = true;
    try {
      const hasOversizedAttachment = files.some(
        file => Number(file.size || 0) > COMMENT_ATTACHMENT_SIZE_LIMIT_BYTES
      );

      if (!hasBusinessAccess && hasOversizedAttachment) {
        message.warning(
          t('taskInfoTab.comments.fileTooLargeToSend', {
            defaultValue:
              'Files over 25MB in comments require the Business plan. Remove this file or upgrade to continue.',
          })
        );
        if (isAppSumoUser) {
          trackAppSumoEvent(AppSumoUpsellEvents.COMMENT_ATTACHMENT_REPLACED, { feature: 'comment_attachments' });
          trackAppSumoEvent(AppSumoUpsellEvents.UPGRADE_PROMPT_SHOWN, { feature: 'comment_attachments' });
        }
        dispatch(toggleUpgradeModal());
        return;
      }

      setUploading(true);
      const body: ITaskCommentsCreateRequest = {
        task_id: selectedTaskId,
        content: commentValue || '',
        mentions: Array.from(new Set(selectedMembers.map(member => JSON.stringify(member)))).map(
          str => JSON.parse(str)
        ),
        attachments: files,
        reply_to_id: replyTo?.id,
      };

      const res = await taskCommentsApiService.create(body);
      if (res.done) {
        form.resetFields(['comment']);
        setCharacterLength(0);
        setSelectedFiles([]);
        setAttachmentComment(false);
        setIsCommentBoxExpand(false);
        setCommentValue('');
        setSelectedMembers([]);
        setReplyTo(null);

        document.dispatchEvent(
          new CustomEvent('task-comment-create', {
            detail: { taskId: selectedTaskId },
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
    } catch (error) {
      logger.error('Failed to create comment:', error);
      message.error(
        t('taskInfoTab.comments.saveCommentError', {
          defaultValue: 'Failed to save comment. Please try again.',
        })
      );
    } finally {
      isSubmittingComment.current = false;
      setUploading(false);
    }
  }, [
    commentValue,
    selectedMembers,
    selectedFiles,
    selectedTaskId,
    projectId,
    form,
    isCommentValid,
    replyTo,
    dispatch,
    t,
    hasBusinessAccess,
  ]);

  // Voice notes: recorded here, sent at once as an attachment (with any text and reply target).
  const voice = useVoiceRecorder(async recording => {
    if (!selectedTaskId || !projectId) return;
    try {
      const file = new File([recording.blob], recording.fileName, { type: recording.blob.type });
      const attachment: ITaskAttachment = {
        file: await getBase64(file),
        file_name: recording.fileName,
        project_id: projectId,
        task_id: selectedTaskId,
        size: file.size,
      };
      await handleSubmit([attachment]);
    } catch (error) {
      logger.error('Failed to send voice note:', error);
      message.error(t('taskInfoTab.comments.voiceNoteFailed', { defaultValue: 'Could not send the voice note.' }));
    }
  });

  useEffect(() => {
    if (!voice.error) return;
    const text = {
      unsupported: t('taskInfoTab.comments.voiceUnsupported', {
        defaultValue: 'This browser cannot record voice notes.',
      }),
      denied: t('taskInfoTab.comments.voiceDenied', {
        defaultValue: 'Allow microphone access in your browser to record a voice note.',
      }),
      failed: t('taskInfoTab.comments.voiceFailed', { defaultValue: 'Could not start recording.' }),
    }[voice.error];
    message.error(text);
  }, [voice.error, t]);

  /** Adds files to the comment being written: chosen, pasted or dropped. */
  const addFiles = async (files: File[]) => {
    if (!files.length || !selectedTaskId || !projectId) return;

    if (selectedFiles.length + files.length > MAXIMUM_FILE_COUNT) {
      message.error(
        t('taskInfoTab.comments.maxFilesError', {
          count: MAXIMUM_FILE_COUNT,
          defaultValue: 'You can only upload a maximum of {{count}} files',
        })
      );
      return;
    }

    try {
      setUploading(true);
      setAttachmentComment(true);

      const newFiles: ITaskAttachment[] = [];

      for (const file of files) {
        const base64Data = await getBase64(file);
        const attachment: ITaskAttachment = {
          file: base64Data,
          file_name: file.name,
          project_id: projectId,
          task_id: selectedTaskId,
          size: file.size,
        };
        newFiles.push(attachment);
      }

      setSelectedFiles(prev => [...prev, ...newFiles]);

      if (!isCommentBoxExpand) {
        setIsCommentBoxExpand(true);
      }
    } catch (error) {
      console.error('Failed to process files:', error);
      message.error(
        t('taskInfoTab.comments.processFilesError', {
          defaultValue: 'Failed to process files',
        })
      );
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const { areaRef, isDragOver, dropProps } = useFileDropPaste({
    onFiles: files => void addFiles(files),
    disabled: uploading || voice.isRecording || !selectedTaskId || !projectId,
  });
  const dropHint = isDragOver && (
    <div className="comment-drop-overlay">
      <ImageUp size={18} aria-hidden />
      <span>{t('taskInfoTab.comments.dropFiles', { defaultValue: 'Drop files to add them to your comment' })}</span>
    </div>
  );

  const removeFile = (index: number) => {
    setSelectedFiles(prev => {
      const newFiles = [...prev];
      newFiles.splice(index, 1);
      if (newFiles.length === 0) setAttachmentComment(false);
      return newFiles;
    });
  };

  useEffect(() => {
    void getMembers();
  }, [getMembers]);

  // "Reply" on a comment opens the box ready to answer it; another task clears it.
  useEffect(() => {
    setReplyTo(null);
    const onReply = (event: Event) => {
      const detail = (
        event as CustomEvent<{ taskId?: string; commentId?: string; memberName?: string; teamMemberId?: string }>
      ).detail;
      if (!detail?.commentId || detail.taskId !== selectedTaskId) return;
      const name = detail.memberName || '';
      setReplyTo({ id: detail.commentId, name });
      setIsCommentBoxExpand(true);
      setFocusRequest(count => count + 1);

      // Start the reply by mentioning the person answered (not yourself), unless they are already mentioned.
      const memberId = detail.teamMemberId;
      if (!memberId || !name || memberId === currentSession?.team_member_id) return;
      const mention = `<span data-type="mention" data-id="${escapeAttr(memberId)}" data-label="${escapeAttr(name)}">@${escapeAttr(name)}</span>&nbsp;`;
      setCommentValue(prev => {
        if (prev.includes(`data-id="${memberId}"`)) return prev;
        if (!prev) return `<p>${mention}</p>`;
        return prev.startsWith('<p>') ? `<p>${mention}${prev.slice(3)}` : `<p>${mention}</p>${prev}`;
      });
      setSelectedMembers(prev =>
        prev.some(member => member.team_member_id === memberId)
          ? prev
          : [...prev, { team_member_id: memberId, name }]
      );
      setCharacterLength(prev => Math.max(prev, name.length + 1));
    };
    document.addEventListener('task-comment-reply', onReply);
    return () => document.removeEventListener('task-comment-reply', onReply);
  }, [selectedTaskId, currentSession?.team_member_id]);

  const replyStrip = replyTo && (
    <div className="comment-reply-target">
      <span>
        {t('taskInfoTab.comments.replyingTo', { defaultValue: 'Replying to' })} <b>{replyTo.name}</b>
      </span>
      <button
        type="button"
        aria-label={t('taskInfoTab.comments.cancelReply', { defaultValue: 'Cancel reply' })}
        onClick={() => setReplyTo(null)}
      >
        ×
      </button>
    </div>
  );

  if (compact) {
    const canAttach = !uploading && selectedFiles.length < MAXIMUM_FILE_COUNT;
    const attachLabel = canAttach
      ? t('taskInfoTab.comments.attachFiles', { defaultValue: 'Attach Files' })
      : t('taskInfoTab.comments.maxFilesError', {
          count: MAXIMUM_FILE_COUNT,
          defaultValue: 'You can only upload a maximum of {{count}} files',
        });
    const sendLabel = t('taskInfoTab.comments.commentButton', { defaultValue: 'Comment' });
    return (
      <div className="comment-composer" ref={areaRef} {...dropProps}>
        {dropHint}
        {replyStrip}
        <div
          className={`comment-composer__box${isCommentBoxExpand ? ' is-open' : ''}${voice.isRecording ? ' is-recording' : ''}`}
          onKeyDown={event => {
            if (event.key === 'Escape' && !characterLength && !selectedFiles.length) handleCancel();
          }}
        >
          {selectedFiles.length > 0 && (
            <div className="comment-composer__files">
              {selectedFiles.map((file, index) => (
                <span key={index} className="comment-composer__file">
                  {String(file.file).startsWith('data:image/') ? (
                    <img src={String(file.file)} alt="" />
                  ) : (
                    <Paperclip size={12} aria-hidden />
                  )}
                  <span>{file.file_name}</span>
                  <em>{formatFileSize(file.size)}</em>
                  <button
                    type="button"
                    aria-label={t('taskInfoTab.comments.removeFile', { defaultValue: 'Remove file' })}
                    onClick={() => removeFile(index)}
                  >
                    <X size={12} aria-hidden />
                  </button>
                </span>
              ))}
            </div>
          )}
          {voice.isRecording && (
            <div className="voice-recorder" role="status" aria-live="polite">
              <span className="voice-recorder__dot" aria-hidden />
              <span className="voice-recorder__time">{formatClock(voice.seconds)}</span>
              <span className="voice-recorder__meter" aria-hidden>
                {/* Always METER_BARS bars across the line: quiet ones on the left until there is sound to show. */}
                {[...Array(Math.max(0, METER_BARS - voice.levels.length)).fill(0), ...voice.levels].map((level, index) => (
                  <i key={index} style={{ height: `${Math.max(14, Math.round(level * 100))}%` }} />
                ))}
              </span>
              <span className="sr-only">
                {t('taskInfoTab.comments.recording', { defaultValue: 'Recording…' })}
              </span>
            </div>
          )}
          <RichCommentEditor
            placeholder={t('taskInfoTab.comments.writeCommentPlaceholder', {
              defaultValue: 'Write a comment… type @ to mention',
            })}
            mentionOptions={mentionMemberOptions}
            value={commentValue}
            controlled
            onChange={handleCommentChange}
            onSubmit={handleSubmit}
            submitOnEnter
            focusRequest={focusRequest}
            insertRequest={insertRequest}
            onFocus={() => setIsCommentBoxExpand(true)}
            themeMode={themeMode}
            minHeight={22}
            maxHeight={200}
          />
          <div className="comment-composer__actions">
            {voice.isRecording ? (
              <>
                <Tooltip title={t('taskInfoTab.comments.discardVoiceNote', { defaultValue: 'Discard recording' })}>
                  <button
                    type="button"
                    className="comment-composer__icon"
                    aria-label={t('taskInfoTab.comments.discardVoiceNote', { defaultValue: 'Discard recording' })}
                    onClick={voice.cancel}
                  >
                    <Trash2 size={16} aria-hidden />
                  </button>
                </Tooltip>
                <Tooltip title={t('taskInfoTab.comments.sendVoiceNote', { defaultValue: 'Send voice note' })}>
                  <button
                    type="button"
                    className="comment-composer__send"
                    aria-label={t('taskInfoTab.comments.sendVoiceNote', { defaultValue: 'Send voice note' })}
                    onClick={voice.finish}
                  >
                    <SendHorizontal size={16} aria-hidden />
                  </button>
                </Tooltip>
              </>
            ) : (
              <>
            <input
              type="file"
              ref={fileInputRef}
              style={{ display: 'none' }}
              onChange={event => void addFiles(Array.from(event.target.files ?? []))}
              disabled={!canAttach}
              multiple
            />
            <ChatEmojiPicker
              onSelect={insertEmoji}
              disabled={uploading}
              buttonClassName="comment-composer__icon"
              iconSize={16}
            />
            <Tooltip title={attachLabel}>
              <button
                type="button"
                className="comment-composer__icon"
                aria-label={attachLabel}
                disabled={!canAttach}
                onClick={() => fileInputRef.current?.click()}
              >
                <Paperclip size={16} aria-hidden />
              </button>
            </Tooltip>
            <Tooltip title={t('taskInfoTab.comments.recordVoiceNote', { defaultValue: 'Record a voice note' })}>
              <button
                type="button"
                className="comment-composer__icon"
                aria-label={t('taskInfoTab.comments.recordVoiceNote', { defaultValue: 'Record a voice note' })}
                disabled={uploading || !selectedTaskId || !projectId}
                onClick={() => void voice.start()}
              >
                <Mic size={16} aria-hidden />
              </button>
            </Tooltip>
            <Tooltip
              title={t('taskInfoTab.comments.enterToSend', {
                defaultValue: 'Enter to send · Ctrl+Enter for a new line',
              })}
            >
              <button
                type="button"
                className="comment-composer__send"
                aria-label={sendLabel}
                disabled={!isCommentValid() || uploading}
                onClick={handleSubmit}
              >
                {uploading ? <Loader2 size={15} className="comment-composer__spin" aria-hidden /> : <SendHorizontal size={16} aria-hidden />}
              </button>
            </Tooltip>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <Flex
      vertical
      ref={areaRef}
      {...dropProps}
      style={{
        width: '100%',
        position: 'relative',
        overflow: 'hidden',
        minHeight: 80,
      }}
    >
      {dropHint}
      {replyTo && (
        <div className="comment-reply-target">
          <span>
            {t('taskInfoTab.comments.replyingTo', { defaultValue: 'Replying to' })} <b>{replyTo.name}</b>
          </span>
          <button
            type="button"
            aria-label={t('taskInfoTab.comments.cancelReply', { defaultValue: 'Cancel reply' })}
            onClick={() => setReplyTo(null)}
          >
            ×
          </button>
        </div>
      )}
      <div
        style={{
          marginBlockEnd: 0,
          height: 1,
          position: 'absolute',
          top: 0,
          width: '100%',
          backgroundColor: themeWiseColor('#ebebeb', '#3a3a3a', themeMode),
        }}
      />

      {!isCommentBoxExpand ? (
        <Flex
          vertical
          style={{
            width: '100%',
            padding: '12px 0',
            transition: 'all 0.3s ease-in-out',
          }}
        >
          <div onClick={() => setIsCommentBoxExpand(true)} style={{ cursor: 'text' }}>
            <RichCommentEditor
              placeholder={t('taskInfoTab.comments.addCommentPlaceholder', {
                defaultValue: 'Add a comment...',
              })}
              mentionOptions={mentionMemberOptions}
              value={commentValue}
              controlled
              onChange={handleCommentChange}
              onFocus={() => setIsCommentBoxExpand(true)}
              themeMode={themeMode}
              minHeight={40}
              maxHeight={80}
            />
          </div>
        </Flex>
      ) : (
        <Form
          form={form}
          style={{
            width: '100%',
            transition: 'all 0.3s ease-in-out',
            animation: 'expandAnimation 0.3s ease-in-out',
          }}
        >
          {selectedFiles.length > 0 && (
            <Flex vertical gap={8} style={{ marginTop: 12 }}>
              <Typography.Title level={5} style={{ margin: 0 }}>
                {t('taskInfoTab.comments.selectedFiles', {
                  count: MAXIMUM_FILE_COUNT,
                  defaultValue: 'Selected Files (Maximum of {{count}})',
                })}
              </Typography.Title>
              <Flex
                vertical
                style={{
                  border: `1px solid ${themeWiseColor('#d9d9d9', '#434343', themeMode)}`,
                  borderRadius: 4,
                  padding: '8px 16px',
                  backgroundColor: themeWiseColor('#fff', '#141414', themeMode),
                }}
              >
                {selectedFiles.map((file, index) => (
                  <Flex
                    key={index}
                    justify="space-between"
                    align="center"
                    style={{
                      padding: '8px 0',
                      borderBottom:
                        index < selectedFiles.length - 1
                          ? `1px solid ${themeWiseColor('#f0f0f0', '#303030', themeMode)}`
                          : 'none',
                    }}
                  >
                    <Typography.Text
                      style={{
                        color: themeWiseColor('#000000d9', '#ffffffd9', themeMode),
                      }}
                    >
                      {file.file_name} ({formatFileSize(file.size)})
                    </Typography.Text>
                    <Button
                      type="text"
                      icon={<DeleteOutlined />}
                      onClick={() => removeFile(index)}
                      style={{ color: '#f5222d' }}
                    />
                  </Flex>
                ))}
                <Flex
                  justify="center"
                  align="center"
                  style={{
                    marginTop: 8,
                    cursor: selectedFiles.length >= MAXIMUM_FILE_COUNT ? 'not-allowed' : 'pointer',
                    opacity: selectedFiles.length >= MAXIMUM_FILE_COUNT ? 0.5 : 1,
                  }}
                  onClick={() => {
                    if (selectedFiles.length < MAXIMUM_FILE_COUNT && !uploading) {
                      fileInputRef.current?.click();
                    }
                  }}
                >
                  <Button
                    type="link"
                    icon={<PlusOutlined />}
                    disabled={selectedFiles.length >= MAXIMUM_FILE_COUNT || uploading}
                  >
                    {t('taskInfoTab.comments.addMoreFiles', {
                      defaultValue: 'Add More Files',
                    })}
                  </Button>
                </Flex>
              </Flex>
            </Flex>
          )}

          <Form.Item name={'comment'} style={{ marginBlock: 12 }}>
            <RichCommentEditor
              placeholder={t('taskInfoTab.comments.addCommentPlaceholder', {
                defaultValue: 'Add a comment...',
              })}
              mentionOptions={mentionMemberOptions}
              autoFocus
              focusRequest={focusRequest}
              insertRequest={insertRequest}
              value={commentValue}
              controlled
              onChange={handleCommentChange}
              onSubmit={handleSubmit}
              themeMode={themeMode}
              maxLength={MAX_COMMENT_LENGTH}
              minHeight={100}
              maxHeight={220}
            />
            <Typography.Text
              type="secondary"
              style={{ fontSize: 11, marginTop: 4, display: 'block' }}
            >
              {t('taskInfoTab.comments.pressCmdEnterToSubmit', {
                defaultValue: 'Press Ctrl+Enter (or Cmd+Enter) to submit',
              })}
            </Typography.Text>
          </Form.Item>

          <Form.Item style={{ marginBottom: 0 }}>
            <Flex gap={8} justify="space-between">
              <input
                type="file"
                ref={fileInputRef}
                style={{ display: 'none' }}
                onChange={event => void addFiles(Array.from(event.target.files ?? []))}
                disabled={uploading || selectedFiles.length >= MAXIMUM_FILE_COUNT}
                multiple
              />
              <Space size={4}>
              <Tooltip
                title={
                  selectedFiles.length >= MAXIMUM_FILE_COUNT
                    ? t('taskInfoTab.comments.maxFilesError', {
                        count: MAXIMUM_FILE_COUNT,
                        defaultValue: 'You can only upload a maximum of {{count}} files',
                      })
                    : t('taskInfoTab.comments.attachFiles', {
                        defaultValue: 'Attach Files',
                      })
                }
              >
                <Button
                  icon={<PaperClipOutlined />}
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading || selectedFiles.length >= MAXIMUM_FILE_COUNT}
                />
              </Tooltip>
              <ChatEmojiPicker
                onSelect={insertEmoji}
                disabled={uploading}
                buttonClassName="comment-composer__icon"
                iconSize={16}
              />
              </Space>

              <Space>
                <Button onClick={handleCancel}>
                  {t('taskInfoTab.comments.cancel', {
                    defaultValue: 'Cancel',
                  })}
                </Button>
                <Button
                  type="primary"
                  disabled={!isCommentValid()}
                  onClick={handleSubmit}
                  loading={uploading}
                >
                  {t('taskInfoTab.comments.commentButton', {
                    defaultValue: 'Comment',
                  })}
                </Button>
              </Space>
            </Flex>
          </Form.Item>
        </Form>
      )}

      <Flex align="center" justify="space-between" style={{ width: '100%', marginTop: 8 }}>
        {taskFormViewModel?.task?.created_at && (
          <Tooltip title={createdTooltip}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {taskFormViewModel.task.reporter
                ? t('taskInfoTab.comments.createdBy', {
                    defaultValue: 'Created {{time}} by {{user}}',
                    time: createdFromNow,
                    user: taskFormViewModel.task.reporter,
                  })
                : t('taskInfoTab.comments.createdTime', {
                    defaultValue: 'Created {{time}}',
                    time: createdFromNow,
                  })}
            </Typography.Text>
          </Tooltip>
        )}
        {taskFormViewModel?.task?.updated_at && (
          <Tooltip title={updatedTooltip}>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {t('taskInfoTab.comments.updatedTime', {
                defaultValue: 'Updated {{time}}',
                time: updatedFromNow,
              })}
            </Typography.Text>
          </Tooltip>
        )}
      </Flex>
    </Flex>
  );
};

export default InfoTabFooter;
