import React from 'react';
import { useTranslation } from 'react-i18next';
import { CloseOutlined, CopyOutlined, ScissorOutlined, SnippetsOutlined } from '@ant-design/icons';
import { Button, Tooltip, theme } from '@/shared/antd-imports';
import { withShortcutHint } from '@/features/shortcuts/shortcuts-registry';
import type { ClipboardEntry } from './clipboard.slice';

interface ClipboardChipProps {
  entry: ClipboardEntry | null;
  /** The user may paste this entry here. Without it only the summary and Clear are shown. */
  canPaste: boolean;
  isPasting?: boolean;
  onPaste: () => void;
  onClear: () => void;
}

/** What the clipboard holds, in words. */
export const useClipboardSummary = (entry: ClipboardEntry | null): string => {
  const { t } = useTranslation('clipboard');
  if (!entry) return '';
  if (entry.kind === 'tasks') {
    const count = entry.tasks.length;
    return entry.mode === 'cut'
      ? t('chip.tasksCut', { count, defaultValue_one: '{{count}} task cut', defaultValue_other: '{{count}} tasks cut' })
      : t('chip.tasksCopied', { count, defaultValue_one: '{{count}} task copied', defaultValue_other: '{{count}} tasks copied' });
  }
  if (entry.kind === 'phase') {
    return entry.mode === 'cut'
      ? t('chip.phaseCut', { name: entry.phaseName, defaultValue: 'Phase "{{name}}" cut' })
      : t('chip.phaseCopied', { name: entry.phaseName, defaultValue: 'Phase "{{name}}" copied' });
  }
  return t('chip.projectCut', { name: entry.projectName || '', defaultValue: 'Project "{{name}}" cut' });
};

/** "3 tasks copied · Paste · Clear" — shown while the Worklenz clipboard is not empty. */
export const ClipboardChip: React.FC<ClipboardChipProps> = ({ entry, canPaste, isPasting = false, onPaste, onClear }) => {
  const { t } = useTranslation('clipboard');
  const { token } = theme.useToken();
  const summary = useClipboardSummary(entry);
  if (!entry) return null;

  const pasteLabel =
    entry.kind === 'phase'
      ? t('actions.pastePhase', { defaultValue: 'Paste phase' })
      : entry.kind === 'project'
        ? t('actions.pasteProject', { defaultValue: 'Paste project here' })
        : t('actions.pasteHere', { defaultValue: 'Paste here' });

  return (
    <div
      role="status"
      data-testid="clipboard-chip"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        height: 28,
        padding: '0 4px 0 10px',
        borderRadius: 14,
        border: `1px dashed ${token.colorPrimaryBorder}`,
        background: token.colorPrimaryBg,
        color: token.colorText,
        fontSize: 13,
        maxWidth: '100%',
      }}
    >
      {entry.mode === 'cut' ? <ScissorOutlined /> : <CopyOutlined />}
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 260 }}>{summary}</span>
      {canPaste && (
        <Tooltip title={entry.kind === 'project' ? pasteLabel : withShortcutHint(pasteLabel, 'paste')}>
          <Button
            type="link"
            size="small"
            icon={<SnippetsOutlined />}
            loading={isPasting}
            onClick={onPaste}
            data-testid="clipboard-paste"
          >
            {pasteLabel}
          </Button>
        </Tooltip>
      )}
      <Tooltip title={withShortcutHint(t('actions.clear', { defaultValue: 'Clear' }), 'escape')}>
        <Button
          type="text"
          size="small"
          icon={<CloseOutlined />}
          aria-label={t('actions.clear', { defaultValue: 'Clear' })}
          onClick={onClear}
          data-testid="clipboard-clear"
        />
      </Tooltip>
    </div>
  );
};

export default ClipboardChip;
