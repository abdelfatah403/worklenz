import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  Avatar,
  Button,
  CheckCircleOutlined,
  DeleteOutlined,
  Flex,
  Input,
  Popconfirm,
  Tooltip,
  Typography,
  theme,
} from '@/shared/antd-imports';
import { IBoardView, IReferenceComment } from '@/types/project/reference-board.types';

export interface ICommentThread {
  root: IReferenceComment;
  replies: IReferenceComment[];
}

export const buildThreads = (comments: IReferenceComment[]): ICommentThread[] => {
  const byParent = new Map<string, IReferenceComment[]>();
  comments.forEach(c => {
    if (!c.parent_id) return;
    byParent.set(c.parent_id, [...(byParent.get(c.parent_id) ?? []), c]);
  });
  return comments
    .filter(c => !c.parent_id)
    .map(root => ({ root, replies: byParent.get(root.id) ?? [] }));
};

interface BoardCommentsLayerProps {
  threads: ICommentThread[];
  view: IBoardView;
  activeId: string | null;
  draft: { x: number; y: number } | null;
  currentUserId?: string;
  canModerate: boolean;
  onOpen: (id: string | null) => void;
  onCancelDraft: () => void;
  onCreate: (body: string, position: { x: number; y: number } | null, parentId: string | null) => Promise<void>;
  onResolve: (id: string, isResolved: boolean) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

/** Comment pins and the open thread, drawn in screen space so they don't scale with the board. */
export const BoardCommentsLayer = ({
  threads,
  view,
  activeId,
  draft,
  currentUserId,
  canModerate,
  onOpen,
  onCancelDraft,
  onCreate,
  onResolve,
  onDelete,
}: BoardCommentsLayerProps) => {
  const { t } = useTranslation('project-view');
  const { token } = theme.useToken();
  const toScreen = (x: number, y: number) => ({
    left: x * view.scale + view.x,
    top: y * view.scale + view.y,
  });

  return (
    <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 3 }}>
      {threads.map(thread => {
        const { root, replies } = thread;
        const isActive = root.id === activeId;
        return (
          <div
            key={root.id}
            style={{ position: 'absolute', ...toScreen(root.x, root.y), zIndex: isActive ? 2 : 1 }}
          >
            <Tooltip title={isActive ? undefined : `${root.author_name}: ${root.body.slice(0, 80)}`}>
              <button
                type="button"
                data-comment-pin
                aria-label={t('referenceCommentOpen', {
                  defaultValue: 'Open comment by {{name}}',
                  name: root.author_name,
                })}
                onPointerDown={e => e.stopPropagation()}
                onClick={() => onOpen(isActive ? null : root.id)}
                style={{
                  pointerEvents: 'auto',
                  position: 'absolute',
                  transform: 'translate(-4px, -100%)',
                  minWidth: 30,
                  whiteSpace: 'nowrap',
                  height: 30,
                  padding: '0 8px',
                  borderRadius: '15px 15px 15px 2px',
                  border: `2px solid ${token.colorBgContainer}`,
                  background: root.is_resolved ? token.colorTextQuaternary : token.colorPrimary,
                  color: token.colorWhite,
                  fontWeight: 600,
                  fontSize: 12,
                  cursor: 'pointer',
                  boxShadow: token.boxShadowSecondary,
                }}
              >
                {(root.author_name || '?').charAt(0).toUpperCase()}
                {replies.length > 0 && ` ${replies.length + 1}`}
              </button>
            </Tooltip>
            {isActive && (
              <ThreadCard
                thread={thread}
                currentUserId={currentUserId}
                canModerate={canModerate}
                onClose={() => onOpen(null)}
                onReply={body => onCreate(body, null, root.id)}
                onResolve={onResolve}
                onDelete={onDelete}
              />
            )}
          </div>
        );
      })}

      {draft && (
        <div style={{ position: 'absolute', ...toScreen(draft.x, draft.y), zIndex: 3 }}>
          <div style={cardStyle(token)} onPointerDown={e => e.stopPropagation()}>
            <CommentInput
              autoFocus
              placeholder={t('referenceCommentPlaceholder', { defaultValue: 'Write a comment…' })}
              submitLabel={t('referenceCommentSend', { defaultValue: 'Comment' })}
              onSubmit={body => onCreate(body, draft, null)}
              onCancel={onCancelDraft}
            />
          </div>
        </div>
      )}
    </div>
  );
};

const cardStyle = (token: ReturnType<typeof theme.useToken>['token']) =>
  ({
    pointerEvents: 'auto',
    position: 'absolute',
    left: 12,
    top: 4,
    width: 300,
    maxWidth: '80vw',
    padding: 12,
    borderRadius: 8,
    background: token.colorBgElevated,
    border: `1px solid ${token.colorBorderSecondary}`,
    boxShadow: token.boxShadowSecondary,
  }) as const;

const ThreadCard = ({
  thread,
  currentUserId,
  canModerate,
  onClose,
  onReply,
  onResolve,
  onDelete,
}: ThreadCardProps) => {
  const { t } = useTranslation('project-view');
  const { token } = theme.useToken();
  const { root, replies } = thread;

  return (
    <div style={cardStyle(token)} onPointerDown={e => e.stopPropagation()} onWheel={e => e.stopPropagation()}>
      <Flex justify="space-between" align="center" style={{ marginBottom: 8 }}>
        <Button
          size="small"
          type={root.is_resolved ? 'primary' : 'default'}
          icon={<CheckCircleOutlined />}
          onClick={() => void onResolve(root.id, !root.is_resolved)}
        >
          {root.is_resolved
            ? t('referenceCommentReopen', { defaultValue: 'Reopen' })
            : t('referenceCommentResolve', { defaultValue: 'Resolve' })}
        </Button>
        <Button size="small" type="text" onClick={onClose}>
          {t('referenceClose', { defaultValue: 'Close' })}
        </Button>
      </Flex>

      <Flex vertical gap={10} style={{ maxHeight: 260, overflowY: 'auto', marginBottom: 10 }}>
        {[root, ...replies].map(comment => (
          <Flex key={comment.id} gap={8} align="flex-start">
            <Avatar size={24} src={comment.author_avatar || undefined}>
              {(comment.author_name || '?').charAt(0).toUpperCase()}
            </Avatar>
            <div style={{ flex: 1, minWidth: 0 }}>
              <Flex justify="space-between" align="center" gap={8}>
                <Typography.Text strong ellipsis style={{ fontSize: 13 }}>
                  {comment.author_name}
                </Typography.Text>
                {(comment.created_by === currentUserId || canModerate) && (
                  <Popconfirm
                    title={t('referenceCommentDeleteConfirm', { defaultValue: 'Delete this comment?' })}
                    okText={t('referenceDelete', { defaultValue: 'Delete' })}
                    cancelText={t('referenceCancel', { defaultValue: 'Cancel' })}
                    onConfirm={() => void onDelete(comment.id)}
                  >
                    <Button
                      size="small"
                      type="text"
                      danger
                      icon={<DeleteOutlined />}
                      aria-label={t('referenceDelete', { defaultValue: 'Delete' })}
                    />
                  </Popconfirm>
                )}
              </Flex>
              <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block' }}>
                {new Date(comment.created_at).toLocaleString()}
              </Typography.Text>
              <Typography.Paragraph
                style={{ margin: '2px 0 0', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
              >
                {comment.body}
              </Typography.Paragraph>
            </div>
          </Flex>
        ))}
      </Flex>

      <CommentInput
        placeholder={t('referenceCommentReplyPlaceholder', { defaultValue: 'Reply…' })}
        submitLabel={t('referenceCommentReply', { defaultValue: 'Reply' })}
        onSubmit={onReply}
      />
    </div>
  );
};

const CommentInput = ({ autoFocus, placeholder, submitLabel, onSubmit, onCancel }: CommentInputProps) => {
  const { t } = useTranslation('project-view');
  const [value, setValue] = useState('');
  const [isSending, setIsSending] = useState(false);

  const submit = async () => {
    const body = value.trim();
    if (!body || isSending) return;
    setIsSending(true);
    try {
      await onSubmit(body);
      setValue('');
    } finally {
      setIsSending(false);
    }
  };

  return (
    <Flex vertical gap={8}>
      <Input.TextArea
        autoFocus={autoFocus}
        value={value}
        maxLength={5000}
        autoSize={{ minRows: 2, maxRows: 5 }}
        placeholder={placeholder}
        onChange={e => setValue(e.target.value)}
        onKeyDown={e => {
          e.stopPropagation();
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void submit();
          if (e.key === 'Escape') onCancel?.();
        }}
      />
      <Flex justify="flex-end" gap={8}>
        {onCancel && (
          <Button size="small" onClick={onCancel}>
            {t('referenceCancel', { defaultValue: 'Cancel' })}
          </Button>
        )}
        <Button size="small" type="primary" loading={isSending} disabled={!value.trim()} onClick={() => void submit()}>
          {submitLabel}
        </Button>
      </Flex>
    </Flex>
  );
};

interface ThreadCardProps {
  thread: ICommentThread;
  currentUserId?: string;
  canModerate: boolean;
  onClose: () => void;
  onReply: (body: string) => Promise<void>;
  onResolve: (id: string, isResolved: boolean) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

interface CommentInputProps {
  autoFocus?: boolean;
  placeholder: string;
  submitLabel: string;
  onSubmit: (body: string) => Promise<void>;
  onCancel?: () => void;
}
